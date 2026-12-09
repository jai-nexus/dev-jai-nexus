import assert from "node:assert/strict";
import subprocess from "node:child_process";
import fs, { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { canonicalJson } from "../../../../scripts/validate-package-format-2.mjs";
import { LocalSpool } from "../spool/spool";
import { gitFixture } from "./testFixture";
import { gitEnvironment, inspectSpool, launchIde, prepareRegistration, resolveWorktree } from "./terminal";
import { branch, sha256 } from "./worktree";

test("B4 registers only a linked worktree on the exact B4 proposal branch", context => {
  const { area, source, target, git } = gitFixture(context);
  assert.equal(resolveWorktree(source, target).root, target);
  assert.throws(() => resolveWorktree(source, source), /separate linked worktree/);
  assert.throws(() => resolveWorktree(source, join(source, "folder")), /separate linked worktree/);
  assert.throws(() => resolveWorktree(source, area), /separate linked worktree/);
  assert.throws(() => resolveWorktree(target, source), /ENOTDIR|Unsafe worktree directory/);
  assert.throws(() => resolveWorktree(source, "relative"), /absolute local path/);
  const alias = join(area, "alias");
  symlinkSync(target, alias);
  assert.throws(() => resolveWorktree(source, alias), /Unsafe worktree directory/);
  const unrelated = join(area, "unrelated");
  git(source, "clone", "-q", "--", source, unrelated);
  assert.throws(() => resolveWorktree(source, unrelated), /regular file/);
  git(target, "switch", "-q", "-c", "release");
  assert.throws(() => resolveWorktree(source, target), /registered build branch/);
  git(target, "switch", "-q", branch);
  const { metadata } = resolveWorktree(source, target);
  writeFileSync(join(metadata, "commondir"), "/other/repo/.git\n");
  assert.throws(() => resolveWorktree(source, target), /registered build branch/);
  writeFileSync(join(metadata, "commondir"), "../..\n");
  writeFileSync(join(metadata, "gitdir"), "/other/worktree/.git\n");
  assert.throws(() => resolveWorktree(source, target), /registered build branch/);
  const gitfile = join(target, ".git");
  for (const text of [
    "bad prefix\n", `gitdir: ${join(source, ".git")}\n`, `gitdir: ${join(source, ".git/worktrees/.bad")}\n`,
    `gitdir: ${join(area, "foreign/worktree")}\n`,
  ]) {
    writeFileSync(gitfile, text);
    assert.throws(() => resolveWorktree(source, target), { status: 400, message: "Expected a linked worktree in this repository." });
  }
  writeFileSync(gitfile, "x".repeat(4096));
  assert.throws(() => resolveWorktree(source, target), { status: 400 });
  writeFileSync(gitfile, "x".repeat(4097));
  assert.throws(() => resolveWorktree(source, target), { status: 413 });
});

test("B4 pins tracked regular UTF-8 Git blobs and scrubs inherited Git variables", context => {
  const { area, source, target, head } = gitFixture(context);
  const poison = {
    GIT_DIR: join(area, "other"), GIT_COMMON_DIR: join(area, "other"), GIT_WORK_TREE: source,
    GIT_INDEX_FILE: join(area, "other"), GIT_ALTERNATE_OBJECT_DIRECTORIES: join(area, "other"),
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.bare", GIT_CONFIG_VALUE_0: "true",
    GIT_FUTURE_OVERRIDE: "inherited", git_dir: join(area, "other"),
  };
  for (const [key, value] of Object.entries(poison)) {
    const previous = process.env[key];
    process.env[key] = value;
    context.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  for (const key of Object.keys(poison)) assert.equal(Object.hasOwn(gitEnvironment(), key), false);
  assert.deepEqual(gitEnvironment(), {
    PATH: "/usr/bin:/bin",
    NODE_ENV: "development",
    LC_ALL: "C",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ALLOW_PROTOCOL: "",
    GIT_NO_LAZY_FETCH: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
  });
  assert.equal(prepareRegistration(source, target, ["notes.txt"]).head, head);
  for (const paths of [[], ["notes.txt", "notes.txt"], Array.from({ length: 33 }, (_, i) => String(i))]) {
    assert.throws(() => prepareRegistration(source, target, paths), /distinct branch files/);
  }
  for (const path of ["link.txt", "folder", "missing.txt"]) {
    assert.throws(() => prepareRegistration(source, target, [path]), /regular blobs/);
  }
  assert.throws(() => prepareRegistration(source, target, ["oversize.txt"]), /Git blob exceeds/);
  assert.throws(() => prepareRegistration(source, target, ["binary.txt"]), /UTF-8/);
  const tracked = join(target, "notes.txt");
  linkSync(tracked, join(area, "hard-linked-notes.txt"));
  assert.equal(statSync(tracked).nlink, 2);
  assert.throws(() => prepareRegistration(source, target, ["notes.txt"]), { status: 400, message: "A regular file with one link is required." });
});

test("B4 reads literal Git paths, ignores replacement refs and enforces the exact Git limits", context => {
  const literal = "folder $usd (draft)/a $value (copy).txt";
  const extras = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`extra/${i}.txt`, "fixture\n"]));
  const { source, target, head, git } = gitFixture(context, "parent $marker (local)/target", { [literal]: "literal\n", ...extras });
  const original = git(source, "rev-parse", "HEAD:notes.txt");
  const replacement = git(source, "rev-parse", "HEAD:run.txt");
  git(source, "replace", original, replacement);
  assert.equal(git(source, "cat-file", "blob", original), "line");
  const run = subprocess.execFileSync;
  const calls: string[][] = [];
  context.mock.method(subprocess, "execFileSync", ((command: string, args: string[], options: Record<string, unknown>) => {
    assert.equal(command, "/usr/bin/git");
    assert.equal(options.shell, false);
    assert.equal(options.timeout, 10000);
    assert.equal(options.maxBuffer, 65537);
    assert.equal(options.stdio, "pipe");
    assert.ok(args.includes("--literal-pathspecs"));
    assert.ok(args.includes("core.fsmonitor=false"));
    assert.ok(args.includes("core.hooksPath=/dev/null"));
    calls.push(args);
    return Reflect.apply(run, subprocess, [command, args, options]);
  }) as typeof subprocess.execFileSync);
  syncBuiltinESMExports();
  try {
    const config = prepareRegistration(source, target, [literal, "exactly-64k.txt", ...Object.keys(extras)]);
    assert.equal(config.head, head);
    assert.equal(config.worktree.root, target);
    assert.deepEqual(config.files[0], { path: literal, base: "literal\n" });
    assert.equal(config.files.length, 32);
    assert.equal(config.files[1].base.length, 65536);
    assert.equal(prepareRegistration(source, target, ["notes.txt"]).files[0].base, "one\ntwo\nthree\n");
    assert.throws(() => prepareRegistration(source, target, ["oversize.txt"]), { status: 413, message: "Git blob exceeds the size limit." });
    assert.throws(() => prepareRegistration(source, target, [literal, "notes.txt", "exactly-64k.txt", ...Object.keys(extras)]), { status: 400 });
    assert.ok(calls.some(args => args.includes("ls-tree") && args.at(-1) === literal));
  } finally {
    context.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("B4 uses the B1 reader for an optional read-only journal snapshot", async context => {
  const { source } = gitFixture(context);
  const spool = join(source, ".jai-spool");
  writeFileSync(join(source, ".git", "info", "exclude"), "/.jai-spool/\n");
  await new LocalSpool(spool).init("control-thread");
  const file = join(spool, "control-thread", "mailbox.jsonl");
  const original = readFileSync(file);
  assert.deepEqual(inspectSpool(spool, "control-thread"), { count: 0, head: null, entries: [] });
  assert.deepEqual(readFileSync(file), original);
  assert.throws(() => inspectSpool(spool, "../outside"), /Invalid spool mailbox/);
  const mailbox = "a".repeat(64);
  await new LocalSpool(spool).init(mailbox);
  assert.equal(inspectSpool(spool, mailbox).count, 0);
  assert.throws(() => inspectSpool(spool, mailbox + "a"), /Invalid spool mailbox/);
  let head: string | null = null;
  const journal = Array.from({ length: 51 }, (_, i) => {
    const event = { kind: "enqueued", at: "2026-12-04T02:00:00.001Z", packet: { packet_id: `fixture-${i}` } };
    const prev: string | null = head;
    head = sha256(canonicalJson({ event, prev }));
    return canonicalJson({ event, prev, hash: head });
  });
  const snapshot = [...journal, canonicalJson({ count: 51, head, kind: "checkpoint" }), ""].join("\n");
  writeFileSync(file, snapshot);
  assert.deepEqual(inspectSpool(spool, "control-thread"), {
    count: 51, head, entries: Array.from({ length: 50 }, (_, i) => ({ packetId: `fixture-${i}`, disposition: "queued" })),
  });
  writeFileSync(file, Buffer.alloc(1048576, 65));
  assert.throws(() => inspectSpool(spool, "control-thread"), /Incomplete journal/);
  writeFileSync(file, Buffer.alloc(1048577));
  assert.throws(() => inspectSpool(spool, "control-thread"), /size limit/);
});

test("B4 rejects inconsistent Git subprocess output at each registration checkpoint", context => {
  const { source, target } = gitFixture(context);
  const real = subprocess.execFileSync;
  const cases = [
    ["--show-toplevel", "other root\n", /Source must be a repository root/],
    ["--git-common-dir", "other worktree\n", /Git did not resolve the registered worktree/],
    ["HEAD^{commit}", "invalid SHA\n", /Expected a SHA-1 Git commit/],
    ["ls-tree", `100644 blob ${"a".repeat(40)}\tother.txt\0`, /regular blobs tracked at branch HEAD/],
    ["-s", "not a size\n", /Git blob exceeds the size limit/],
    ["second HEAD", "b".repeat(40) + "\n", /Branch HEAD changed during registration/],
  ] as const;
  for (const [checkpoint, stdout, error] of cases) {
    let headReads = 0;
    context.mock.method(subprocess, "execFileSync", ((file: string, args: string[], options: Record<string, unknown>) => {
      if (args.includes(checkpoint) || (checkpoint === "second HEAD" && args.includes("HEAD^{commit}") && ++headReads === 2)) {
        return Buffer.from(stdout);
      }
      return Reflect.apply(real, subprocess, [file, args, options]);
    }) as typeof subprocess.execFileSync);
    syncBuiltinESMExports();
    try {
      assert.throws(() => prepareRegistration(source, target, ["notes.txt"]), error);
    } finally {
      context.mock.restoreAll();
      syncBuiltinESMExports();
    }
  }
});

test("B4 terminal launch uses an installed JAI-IDE and passes exactly the registered worktree", async context => {
  const { area, source, target, git } = gitFixture(context, "parent $marker (ide)/target");
  const bin = join(area, "bin");
  mkdirSync(bin);
  const ide = join(bin, "jai-ide");
  const proof = join(area, "proof.json");
  writeFileSync(ide, `#!${process.execPath}
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(proof + ".tmp")}, JSON.stringify({
  args: process.argv.slice(2), cwd: process.cwd(), token: process.env.NEXTAUTH_SECRET, git: process.env.GIT_DIR,
}));
fs.renameSync(${JSON.stringify(proof + ".tmp")}, ${JSON.stringify(proof)});
`, { mode: 0o700 });
  const env = {
    NODE_ENV: "development", JAI_LOCAL_DEV_ONLY: "1", JAI_GRID_IDE: ide,
    PATH: "/usr/bin:/bin", GIT_DIR: "/outside", NEXTAUTH_SECRET: "fixture",
  };
  await assert.rejects(() => launchIde(source, target, env, false), /requires a local terminal/);
  await assert.rejects(() => launchIde(source, target, { ...env, NODE_ENV: "production" }, true), /requires a local terminal/);
  await assert.rejects(() => launchIde(source, target, { ...env, VERCEL: "1" }, true), /requires a local terminal/);
  await assert.rejects(() => launchIde(source, target, { ...env, JAI_GRID_IDE: undefined }, true), /requires a local terminal/);
  await assert.rejects(() => launchIde(source, target, { ...env, JAI_GRID_IDE: "/usr/bin/node" }, true), /installed jai-ide/);
  for (const root of [source, target]) {
    const inside = join(root, "jai-ide");
    writeFileSync(inside, readFileSync(ide), { mode: 0o700 });
    await assert.rejects(() => launchIde(source, target, { ...env, JAI_GRID_IDE: inside }, true), /outside the checkout/);
  }
  chmodSync(ide, 0o600);
  await assert.rejects(() => launchIde(source, target, env, true), /installed jai-ide/);
  chmodSync(ide, 0o611);
  await assert.rejects(() => launchIde(source, target, env, true), /installed jai-ide/);
  chmodSync(ide, 0o700);
  const sshDir = join(area, ".ssh");
  mkdirSync(sshDir);
  const sshIde = join(sshDir, "jai-ide");
  writeFileSync(sshIde, readFileSync(ide), { mode: 0o700 });
  await assert.rejects(() => launchIde(source, target, { ...env, JAI_GRID_IDE: sshIde }, true), {
    status: 400, message: "Use a contained worktree-relative file path.",
  });
  const alternate = join(area, "alternate");
  mkdirSync(alternate);
  const replacement = join(alternate, "jai-ide");
  symlinkSync(ide, replacement);
  await assert.rejects(() => launchIde(source, target, { ...env, JAI_GRID_IDE: replacement }, true), /regular file/);
  unlinkSync(replacement);
  linkSync(ide, replacement);
  await assert.rejects(() => launchIde(source, target, env, true), /one link/);
  unlinkSync(replacement);
  assert.throws(() => readFileSync(proof), /ENOENT/);
  await launchIde(source, target, env, true);
  for (let attempt = 0; attempt < 100 && !existsSync(proof); attempt++) await delay(10);
  assert.deepEqual(JSON.parse(readFileSync(proof, "utf8")), { args: ["--", target], cwd: target });
  git(target, "switch", "-q", "--detach", "main");
  await assert.rejects(() => launchIde(source, target, env, true), /registered build branch/);
});

test("B4 rechecks branch identity after inspecting jai-ide and before spawn", async context => {
  const { area, source, target, git } = gitFixture(context, "parent $marker (ide)/target");
  const bin = join(area, "bin");
  mkdirSync(bin);
  const ide = join(bin, "jai-ide");
  writeFileSync(ide, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  const config = resolveWorktree(source, target);
  const open = fs.openSync;
  let switched = false;
  context.mock.method(fs, "openSync", ((path: string, flags: number, mode?: number) => {
    if (path.endsWith("/jai-ide")) {
      writeFileSync(join(config.metadata, "HEAD"), "ref: refs/heads/main\n");
      switched = true;
    }
    return open(path, flags, mode);
  }) as typeof fs.openSync);
  context.mock.method(subprocess, "spawn", () => assert.fail("Spawned after the branch changed"));
  syncBuiltinESMExports();
  try {
    const env = { NODE_ENV: "development", JAI_LOCAL_DEV_ONLY: "1", JAI_GRID_IDE: ide };
    await assert.rejects(() => launchIde(source, target, env, true), { status: 409 });
    assert.equal(switched, true);
  } finally {
    context.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.equal(git(target, "symbolic-ref", "HEAD"), "refs/heads/main");
});
