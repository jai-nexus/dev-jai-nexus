import assert from "node:assert/strict";
import { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { LocalSpool } from "../spool/spool";
import { gitFixture } from "./testFixture";
import { gitEnvironment, inspectSpool, launchIde, prepareRegistration, resolveWorktree } from "./terminal";
import { branch } from "./worktree";

test("B4 registers only a linked worktree on the exact B4 proposal branch", context => {
  const { area, source, target, git } = gitFixture(context);
  assert.equal(resolveWorktree(source, target).root, target);
  assert.throws(() => resolveWorktree(source, source), /separate linked worktree/);
  assert.throws(() => resolveWorktree(source, join(source, "folder")), /separate linked worktree/);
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
  assert.equal(prepareRegistration(source, target, ["notes.txt"]).head, head);
  for (const paths of [[], ["notes.txt", "notes.txt"], Array.from({ length: 33 }, (_, i) => String(i))]) {
    assert.throws(() => prepareRegistration(source, target, paths), /distinct branch files/);
  }
  for (const path of ["link.txt", "folder", "missing.txt"]) {
    assert.throws(() => prepareRegistration(source, target, [path]), /regular blobs/);
  }
  assert.throws(() => prepareRegistration(source, target, ["oversize.txt"]), /Git blob exceeds/);
  assert.throws(() => prepareRegistration(source, target, ["binary.txt"]), /UTF-8/);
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
  writeFileSync(file, Buffer.alloc(1024 * 1024 + 1));
  assert.throws(() => inspectSpool(spool, "control-thread"), /size limit/);
});

test("B4 terminal launch uses an installed JAI-IDE and passes exactly the registered worktree", async context => {
  const { area, source, target, git } = gitFixture(context);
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
  chmodSync(ide, 0o700);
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
