import assert from "node:assert/strict";
import cp, { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs, { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { syncBuiltinESMExports } from "node:module";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { canonicalJson } from "../../../../scripts/validate-package-format-2.mjs";
import { LocalSpool, MailboxBusy } from "./spool";
import { atomicWrite, type AtomicPhase } from "./atomic";

const base = "a".repeat(40);
const context = { currentBaseSha: base };
const env = { JAI_MANUAL_INFERENCE_KILL_SWITCH: "OFF" };
const actor = "JAI::DEV::BUILDER::GPT-6::UNDECLARED::2026-12-03";
const cli = fileURLToPath(new URL("../../../../scripts/jai-spool/jai-spool.mjs", import.meta.url));
const repo = fileURLToPath(new URL("../../../../../", import.meta.url));
const packet = (packet_id: string, expected_base_sha = base) => ({
  protocol: "JAI::PING:1.1", packet_id, from: "JAI::COUNCIL::ARCHITECT", to: "JAI::DEV::BUILDER",
  in_reply_to: null, expected_base_sha, delivery_mode: "ROLE_ANYCAST", action_scope: ["prepare delivery"],
  repo_mutations_authorized: true, authority_from_address: false, layer_2_spend_usd: 0,
  verifier_authority: false, merge_authorized: false,
});

function temp(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), "jai-b1-test-"));
  t.after(() => rmSync(path, { recursive: true, force: true, maxRetries: 3 }));
  return path;
}

async function setup(t: TestContext, options: ConstructorParameters<typeof LocalSpool>[1] = { env }) {
  const root = temp(t);
  const spool = new LocalSpool(root, options);
  await spool.init("inbox");
  return { root, spool, mailbox: join(root, "inbox"), journal: join(root, "inbox", "mailbox.jsonl") };
}

function git(dir: string, ...args: string[]) {
  return execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" }).trimEnd();
}

function inputCommand(args: string[], override = env) {
  return spawnSync(process.execPath, [cli, ...args], {
    env: { ...process.env, ...override }, encoding: "utf8", windowsHide: true,
  });
}

test("gates: T0, environment defaults, and persisted halt are fail-closed", async t => {
  const { root, spool } = await setup(t);
  for (const mode of ["T1", "t0", "", "OTHER"]) assert.throws(() => new LocalSpool(root, { mode }), /Only T0/);
  for (const value of [undefined, "ON", "", "true", "disabled"]) {
    const guarded = new LocalSpool(root, { env: { JAI_MANUAL_INFERENCE_KILL_SWITCH: value } });
    await assert.rejects(guarded.enqueue("inbox", packet("gated"), context), /kill switch/);
    await assert.rejects(guarded.claim("inbox", context), /kill switch/);
    await assert.rejects(guarded.decide("inbox", "gated"), /kill switch/);
  }
  await new LocalSpool(root, { env: { JAI_MANUAL_INFERENCE_KILL_SWITCH: " off " } }).enqueue("inbox", packet("halted"), context);
  await spool.halt();
  const reopened = new LocalSpool(root, { env });
  await assert.rejects(reopened.enqueue("inbox", packet("new"), context), /halted/);
  await assert.rejects(reopened.claim("inbox", context), /halted/);
  assert.equal(reopened.inspect("inbox").count, 1);
});

test("confinement: valid ignored root, traversal, aliases, tracked files and junctions", async t => {
  const root = temp(t);
  git(root, "init", "--quiet");
  writeFileSync(join(root, ".gitignore"), "ignored/\ntracked/\n");
  assert.throws(() => new LocalSpool(root), /working tree root/);
  assert.throws(() => new LocalSpool(join(root, "visible")), /git-ignored/);
  assert.throws(() => new LocalSpool(join(root, ".nexus", "ledger")), /metadata/);
  assert.throws(() => new LocalSpool(join(root, ".git", "ignored")), /metadata/);
  const spool = new LocalSpool(join(root, "ignored"));
  for (const name of ["../outside", "a/../b", "a\\b", "CON", "con", "nul", "a\n", ".", "", "A", "a".repeat(65)]) {
    await assert.rejects(spool.init(name), /mailbox name/);
  }
  await spool.init("mailbox-01");
  await spool.init("mailbox-01");
  assert.equal(spool.inspect("mailbox-01").count, 0);
  assert.deepEqual(git(root, "status", "--short"), "?? .gitignore");
  mkdirSync(join(root, "tracked"));
  writeFileSync(join(root, "tracked", "already"), "");
  git(root, "add", "-f", "--", "tracked/already");
  assert.throws(() => new LocalSpool(join(root, "tracked")), /git-ignored/);

  const target = join(root, "ignored", "mailbox-01");
  const alias = join(root, "ignored", "alias");
  symlinkSync(target, alias, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => new LocalSpool(alias), /Unsafe spool directory/);
  assert.throws(() => spool.inspect("alias"), /Unsafe spool directory/);
  unlinkDirectoryLink(alias);
});

function unlinkDirectoryLink(path: string) {
  rmSync(path, { force: true, recursive: true });
}

test("locks: rejects second and foreign writers, reclaims only a dead same-host owner", async t => {
  const { root, spool, mailbox } = await setup(t);
  const path = join(mailbox, ".writer.lock");
  const reclaim = join(mailbox, ".writer.reclaim");
  const token = "01M8Z9WC928HS1DCPZ32J15F86";
  const dead = spawnSync(process.execPath, ["-p", "process.pid"], { encoding: "utf8" });
  assert.equal(dead.status, 0);
  const owner = { pid: Number(dead.stdout.trim()), host: hostname(), ulid: token };
  const writeOwner = (overrides: Partial<typeof owner>) => writeFileSync(path, JSON.stringify({ ...owner, ...overrides }));
  writeOwner({ pid: process.pid });
  await assert.rejects(spool.enqueue("inbox", packet("lock"), context), MailboxBusy);
  const probe = t.mock.method(process, "kill", () => {
    throw Object.assign(new Error("permission denied"), { code: "EPERM" });
  });
  try {
    writeOwner({});
    await assert.rejects(spool.enqueue("inbox", packet("lock"), context), MailboxBusy);
  } finally {
    probe.mock.restore();
  }
  writeOwner({ host: hostname() + "-foreign" });
  await assert.rejects(spool.enqueue("inbox", packet("lock"), context), MailboxBusy);
  writeOwner({ ulid: "invalid" });
  await assert.rejects(spool.enqueue("inbox", packet("lock"), context), MailboxBusy);
  writeFileSync(path, "{");
  await assert.rejects(spool.enqueue("inbox", packet("lock"), context), MailboxBusy);
  writeOwner({});
  writeFileSync(reclaim, "recovery-in-progress");
  await assert.rejects(spool.enqueue("inbox", packet("lock"), context), MailboxBusy);
  unlinkSync(reclaim);
  assert.equal((await spool.enqueue("inbox", packet("lock"), context)).enqueued, true);
  assert.equal(existsSync(path), false);

  let competing: Promise<unknown> | undefined;
  const locker = new LocalSpool(root, { env, checkpoint: phase => {
    if (phase === "file-flushed") {
      assert.deepEqual(Object.keys(JSON.parse(readFileSync(path, "utf8"))).sort(), ["host", "pid", "ulid"]);
      competing = assert.rejects(spool.enqueue("inbox", packet("overlap"), context), MailboxBusy);
    }
  } });
  await locker.enqueue("inbox", packet("owner"), context);
  assert.ok(competing);
  await competing;
  assert.deepEqual(spool.inspect("inbox").entries.map(entry => entry.packetId), ["lock", "owner"]);
});

test("atomic: every interruption exposes either the old or the complete new packet", async t => {
  const phases: AtomicPhase[] = ["temporary-written", "file-flushed", "renamed", "directory-flushed"];
  for (const injection of phases) {
    const root = temp(t);
    const seen: AtomicPhase[] = [];
    const clean = new LocalSpool(root, { env });
    await clean.init("inbox");
    await clean.enqueue("inbox", packet("baseline"), context);
    const interrupted = new LocalSpool(root, { env, checkpoint: phase => {
      seen.push(phase);
      if (phase === injection) throw new Error("injected stop");
    } });
    await assert.rejects(interrupted.enqueue("inbox", packet("next"), context), /injected stop/);
    assert.deepEqual(seen, phases.slice(0, phases.indexOf(injection) + 1));
    const beforeRename = phases.indexOf(injection) < 2;
    assert.deepEqual(clean.inspect("inbox").entries.map(entry => entry.packetId),
      beforeRename ? ["baseline"] : ["baseline", "next"]);
    assert.equal((await clean.enqueue("inbox", packet("next"), context)).enqueued, beforeRename);
    assert.deepEqual(readdirSync(join(root, "inbox")), ["mailbox.jsonl"]);
  }
});

test("atomic syscall order: exclusive temp, real file flush, then rename and flush failure", async t => {
  const root = temp(t);
  const calls: string[] = [];
  const open = fs.openSync, sync = fs.fsyncSync, rename = fs.renameSync;
  t.mock.method(fs, "openSync", (...args: Parameters<typeof open>) => {
    if (String(args[0]).endsWith(".tmp")) calls.push("open:" + args[1]);
    return open(...args);
  });
  t.mock.method(fs, "fsyncSync", (fd: number) => { calls.push("fsync"); return sync(fd); });
  t.mock.method(fs, "renameSync", (from: string, to: string) => { calls.push("rename"); return rename(from, to); });
  syncBuiltinESMExports();
  try {
    const dir = join(root, "mailbox");
    mkdirSync(dir);
    await atomicWrite(dir, "record", "new");
    assert.deepEqual(calls.slice(0, 3), ["open:wx", "fsync", "rename"]);
    await assert.rejects(atomicWrite(dir, "record", "complete", phase => {
      if (phase === "renamed") rename(dir, join(root, "moved"));
    }), /directory flush failed|ENOENT/);
    assert.equal(readFileSync(join(root, "moved", "record"), "utf8"), "complete");
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("process crash: all four publishing boundaries recover without partial or duplicate delivery", async t => {
  const source = new URL("./spool.ts", import.meta.url).href;
  const script = [
    "const { LocalSpool } = await import(process.argv[1]);",
    "const args = JSON.parse(process.argv[2]);",
    "const spool = new LocalSpool(args.root, { checkpoint: phase => { if (phase === args.at) process.exit(73); } });",
    "await spool.enqueue('inbox', args.packet, args.context);",
  ].join("\n");
  for (const at of ["temporary-written", "file-flushed", "renamed", "directory-flushed"]) {
    const { root, spool, mailbox } = await setup(t);
    const incoming = packet("abrupt");
    const child = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", script,
      source, JSON.stringify({ root, at, packet: incoming, context })],
    { cwd: join(repo, "portal"), env: { ...process.env, ...env }, encoding: "utf8", timeout: 15000 });
    assert.equal(child.status, 73, child.stderr);
    const beforeRename = at === "temporary-written" || at === "file-flushed";
    assert.equal(spool.inspect("inbox").count, beforeRename ? 0 : 1);
    assert.equal((await spool.enqueue("inbox", incoming, context)).enqueued, beforeRename);
    assert.equal(spool.inspect("inbox").count, 1);
    assert.deepEqual(readdirSync(mailbox), ["mailbox.jsonl"]);
  }
});

test("atomic: kill switch is rechecked after file flush before publish", async t => {
  const state = { ...env };
  const { spool } = await setup(t, { env: state, checkpoint: phase => {
    if (phase === "file-flushed") state.JAI_MANUAL_INFERENCE_KILL_SWITCH = "ON";
  } });
  await assert.rejects(spool.enqueue("inbox", packet("blocked"), context), /kill switch/);
  assert.equal(spool.inspect("inbox").count, 0);
});

test("packet: canonical validation, idempotency, dead-letter, and actual UTC clock events", async t => {
  const { spool } = await setup(t);
  const stale = "b".repeat(40);
  for (const invalid of [
    { ...packet("bad"), protocol: "JAI::PING/1.0" },
    { ...packet("bad"), authority_from_address: true },
    { ...packet("bad"), layer_2_spend_usd: 1 },
    { ...packet("bad"), extra: true },
    packet("bad", stale),
  ]) await assert.rejects(spool.enqueue("inbox", invalid, context));
  await assert.rejects(spool.claim("inbox", { currentBaseSha: "unknown" }), /exact current base/);
  assert.equal((await spool.claim("inbox", context)).status, "empty");
  await assert.rejects(spool.decide("inbox", "absent"), /not open/);
  assert.equal((await spool.enqueue("inbox", packet("stale", stale), { currentBaseSha: stale })).enqueued, true);
  assert.equal((await spool.enqueue("inbox", packet("valid"), context)).enqueued, true);
  await assert.rejects(spool.decide("inbox", "valid"), /not open/);
  assert.equal((await spool.enqueue("inbox", packet("valid"), context)).enqueued, false);
  await assert.rejects(spool.enqueue("inbox", { ...packet("valid"), action_scope: ["changed"] }, context), /Conflicting packet ID/);
  assert.deepEqual(await spool.claim("inbox", context), { status: "dead-letter", packetId: "stale", reason: "STALE_BASE" });
  const opened = await spool.claim("inbox", context);
  assert.equal(opened.status, "opened");
  if (opened.status !== "opened") assert.fail("expected opened packet");
  assert.deepEqual(opened.packet, packet("valid"));
  const { founder_clock } = await spool.decide("inbox", "valid");
  assert.equal(founder_clock.start, opened.opened);
  assert.ok(founder_clock.stop > founder_clock.start);
  assert.equal(new Date(founder_clock.stop).toISOString(), founder_clock.stop);
  assert.equal(founder_clock.source, "SPOOL_INSTRUMENTED");
  assert.equal(founder_clock.excluded_idle_seconds, 0);
  assert.equal((await spool.claim("inbox", context)).status, "empty");
  assert.equal((await spool.enqueue("inbox", packet("valid"), context)).enqueued, false);
  await assert.rejects(spool.decide("inbox", "valid"), /not open/);

  const reply = { ...packet("reply"), protocol: "JAI::PONG:1.1", in_reply_to: "parent" };
  await spool.enqueue("inbox", reply, { ...context, replyTo: "parent" });
  assert.deepEqual(await spool.claim("inbox", context), { status: "dead-letter", packetId: "reply", reason: "INVALID_PACKET" });
});

test("journal: edits, tail deletion, reordering, missing files and wrong external heads are detected", async t => {
  const { root, spool, journal } = await setup(t);
  await spool.enqueue("inbox", packet("a"), context);
  await spool.enqueue("inbox", packet("b"), context);
  await spool.enqueue("inbox", packet("c"), context);
  const original = readFileSync(journal, "utf8");
  const [first, middle, last, checkpoint] = original.trimEnd().split("\n");
  const damaged = [
    original.replace("prepare delivery", "changed"),
    [middle, first, last, checkpoint, ""].join("\n"),
    [first, middle, checkpoint, ""].join("\n"),
    [first, middle, last, ""].join("\n"),
    original.replace(first, " " + first),
    original.trimEnd(),
  ];
  for (const bytes of damaged) {
    writeFileSync(journal, bytes);
    assert.throws(() => spool.inspect("inbox"), /Journal|journal/);
  }
  writeFileSync(journal, original);
  const good = spool.inspect("inbox");
  assert.equal(spool.inspect("inbox", good.head).count, 3);
  assert.throws(() => spool.inspect("inbox", null), /expected head/);
  unlinkSync(journal);
  assert.throws(() => spool.inspect("inbox"), /ENOENT/);
  await assert.rejects(new LocalSpool(root).init("inbox"), /ENOENT/);
});

test("bridge guards: explicit decided, authorized, same-base seat with unsigned agent receipt", async t => {
  const { root, spool } = await setup(t);
  const filename = join(root, "receipt.json");
  const valid = { format_revision: "2.1", receipt_class: "B9-CLASS-004 / DELIVERY_RECEIPT",
    writer_role: "builder", authority_granted: false };
  writeFileSync(filename, JSON.stringify(valid));
  const request = { packetId: "authorized", repository: root, branch: "proposal", base, head: base,
    role: "builder", principal: "ChatGPT / Codex", actor, filename };
  await assert.rejects(spool.emitReceipt("inbox", request), /decided packet/);
  await spool.enqueue("inbox", { ...packet("observe"), repo_mutations_authorized: false }, context);
  await spool.enqueue("inbox", packet("authorized"), context);
  await spool.claim("inbox", context);
  await spool.decide("inbox", "observe");
  await spool.claim("inbox", context);
  await assert.rejects(spool.emitReceipt("inbox", request), /decided packet/);
  await spool.decide("inbox", "authorized");
  await assert.rejects(spool.emitReceipt("inbox", { ...request, packetId: "observe" }), /scope and base/);
  await assert.rejects(spool.emitReceipt("inbox", { ...request, role: "control-thread" }), /agent writer roles/);
  await assert.rejects(spool.emitReceipt("inbox", { ...request, role: "verifier" }), /scope and base/);
  await assert.rejects(spool.emitReceipt("inbox", { ...request, base: "c".repeat(40) }), /scope and base/);
  await assert.rejects(spool.emitReceipt("inbox", { ...request, actor: "JAI::DEV::VERIFIER" }), /writer seat/);
  for (const change of [
    { format_revision: "2.0" }, { authority_granted: true }, { human_attestation: null },
    { writer_role: "verifier" }, { receipt_class: "B9-CLASS-007 / CONTROL_ACCEPTANCE_RECEIPT" },
  ]) {
    writeFileSync(filename, JSON.stringify({ ...valid, ...change }));
    await assert.rejects(spool.emitReceipt("inbox", request), /unsigned Format 2.1/);
  }
  assert.equal(existsSync(join(root, ".nexus")), false);
});

test("bridge result: filters output and sends only an explicit local seat append", async t => {
  const { root, spool, mailbox } = await setup(t);
  const filename = join(root, "receipt.json");
  const request = { packetId: "output", repository: root, branch: "proposal", base, head: base,
    role: "builder", principal: "ChatGPT / Codex", actor, filename };
  writeFileSync(filename, JSON.stringify({ format_revision: "2.1", receipt_class: "B9-CLASS-004 / DELIVERY_RECEIPT",
    writer_role: "builder", authority_granted: false }));
  await spool.enqueue("inbox", packet("output"), context);
  await spool.claim("inbox", context);
  await spool.decide("inbox", "output");
  const valid = { head: base, path: ".nexus/ledger/example.json", hash: "a".repeat(64), appended: false };
  let reply: object | null = { ...valid, authority_granted: true };
  const invoke = cp.execFileSync;
  const calls: string[][] = [];
  t.mock.method(cp, "execFileSync", (cmd: string, args: string[], options: cp.ExecFileSyncOptionsWithStringEncoding) => {
    if (cmd !== process.execPath) return invoke(cmd, args, options);
    calls.push(args);
    assert.equal(options.env?.GIT_ALLOW_PROTOCOL, "file");
    assert.equal(options.env?.GIT_NO_LAZY_FETCH, "1");
    assert.equal(options.env?.NODE_OPTIONS, undefined);
    assert.equal(options.env?.GIT_DIR, undefined);
    return JSON.stringify(reply);
  });
  syncBuiltinESMExports();
  const oldGit = process.env.GIT_DIR, oldNode = process.env.NODE_OPTIONS;
  try {
    process.env.GIT_DIR = "must-not-reach-child";
    process.env.NODE_OPTIONS = "must-not-reach-child";
    assert.deepEqual(await spool.emitReceipt("inbox", request), valid);
    for (const change of [{ head: "main" }, { hash: "bad" }, { path: "elsewhere" }, { path: ".nexus/ledger/../elsewhere.json" }, { path: 1 }, { appended: 0 }]) {
      reply = { ...valid, ...change };
      await assert.rejects(spool.emitReceipt("inbox", request), /ledger writer result/);
    }
    reply = null;
    await assert.rejects(spool.emitReceipt("inbox", request), /ledger writer result/);
  } finally {
    if (oldGit === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = oldGit;
    if (oldNode === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = oldNode;
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.match(calls[0][0], /jai-receipt\.mjs$/);
  assert.deepEqual(calls[0].slice(1, 9), ["append", root, "proposal", base, base, "builder", "ChatGPT / Codex", actor]);
  assert.match(calls[0][9], /\.receipt$/);
  assert.deepEqual(readdirSync(mailbox), ["mailbox.jsonl"]);
});

test("bridge delegates idempotent delivery replay to the real A2 CLI in a local bare fixture", async t => {
  const { root, spool } = await setup(t);
  const pinned = "657eb2e541b93336c921a5a586ac33909af204ef";
  const bare = join(root, "proposal.git");
  git(root, "init", "--quiet", "--bare", bare);
  writeFileSync(join(bare, "objects", "info", "alternates"), git(repo, "rev-parse", "--path-format=absolute", "--git-path", "objects") + "\n");
  for (const name of ["main", "proposal"]) git(bare, "update-ref", "refs/heads/" + name, pinned);
  const file = ".nexus/ledger/corpus-v1/motion-0248/jai-founder-developer-workflow-pilot-v0/A2/builder/" +
    "20261203T170934059Z-01M8YE407BV8JNV2Q8Y0N0FSRN.json";
  const filename = join(root, "receipt.json");
  writeFileSync(filename, git(bare, "show", pinned + ":" + file));
  await spool.enqueue("inbox", packet("bridge", pinned), { currentBaseSha: pinned });
  await spool.claim("inbox", { currentBaseSha: pinned });
  await spool.decide("inbox", "bridge");
  const result = await spool.emitReceipt("inbox", { packetId: "bridge", repository: bare, branch: "proposal",
    base: pinned, head: pinned, role: "builder", principal: "ChatGPT / Codex", actor, filename });
  assert.deepEqual(result, { head: pinned, path: file, appended: false,
    hash: "5d9d16cd5b643543a6de02ae92faacb3dee8fe96193f69ce417d55c3f1ecda3d" });
  assert.equal(git(bare, "rev-parse", "refs/heads/proposal"), pinned);
  assert.deepEqual(readdirSync(join(root, "inbox")), ["mailbox.jsonl"]);
});

test("cli: local explicit commands, defaults, errors and halt", async t => {
  const root = temp(t);
  const args = ["--root", root];
  const mailboxArgs = [...args, "--mailbox", "inbox"];
  const call = (command: string, more: string[] = mailboxArgs) => inputCommand([command, ...more]);
  assert.equal(call("unknown").status, 1);
  const missing = call("init", args);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Missing --mailbox/);
  assert.equal(call("init", [...mailboxArgs, "--mode", "T1"]).status, 1);
  assert.equal(call("init").status, 0);
  assert.deepEqual(JSON.parse(call("inspect", [...mailboxArgs, "--journal-head", "none"]).stdout), { head: null, count: 0, entries: [] });
  const file = join(root, "packet.json");
  writeFileSync(file, JSON.stringify(packet("local")));
  const addressed = [...mailboxArgs, "--base", base];
  const enqueue = [...addressed, "--packet", file];
  assert.equal(inputCommand(["enqueue", ...enqueue], { JAI_MANUAL_INFERENCE_KILL_SWITCH: "" }).status, 1);
  assert.equal(JSON.parse(call("enqueue", enqueue).stdout).enqueued, true);
  assert.equal(JSON.parse(call("claim", addressed).stdout).status, "opened");
  assert.equal(JSON.parse(call("decide", [...mailboxArgs, "--id", "local"]).stdout).founder_clock.source, "SPOOL_INSTRUMENTED");
  assert.equal(call("receipt", mailboxArgs).status, 1);
  assert.deepEqual(JSON.parse(call("halt", args).stdout), { halted: true });
  assert.equal(call("claim", addressed).status, 1);
});

test("stress: 1,000 concurrent delivery iterations keep every ID once", { timeout: 180000 }, async t => {
  const { spool } = await setup(t);
  async function retry(id: string) {
    for (;;) {
      try { return await spool.enqueue("inbox", packet(id), context); }
      catch (error) {
        if (!(error instanceof MailboxBusy)) throw error;
        await delay(1);
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, (_, worker) => (async () => {
    for (let i = 0; i < 250; i++) {
      const id = "packet-" + worker + "-" + i;
      const pair = await Promise.all([retry(id), retry(id)]);
      assert.equal(pair.filter(result => result.enqueued).length, 1);
    }
  })()));
  const result = spool.inspect("inbox");
  assert.equal(result.count, 1000);
  assert.equal(new Set(result.entries.map(entry => entry.packetId)).size, 1000);
});

test("BM9: inspect rejects a hard-linked journal", async t => {
  const { root, spool, journal } = await setup(t);
  linkSync(journal, join(root, "journal-alias.jsonl"));
  assert.throws(() => spool.inspect("inbox"), /Expected a regular spool file/);
});

test("BM13: release preserves a replacement owner's lock", async t => {
  const root = temp(t);
  const lock = join(root, "inbox", ".writer.lock");
  const replacement = JSON.stringify({
    host: hostname(), pid: process.pid, ulid: "01M8Z9WC928HS1DCPZ32J15F86",
  }) + "\n";
  const spool = new LocalSpool(root, { env, checkpoint: phase => {
    if (phase !== "file-flushed") return;
    unlinkSync(lock);
    writeFileSync(lock, replacement, { flag: "wx" });
  } });
  await spool.init("inbox");
  await assert.rejects(spool.enqueue("inbox", packet("owner-change"), context), /Mailbox lock ownership changed/);
  assert.equal(readFileSync(lock, "utf8"), replacement);
});

type JournalFixtureEvent =
  | { kind: "enqueued"; at: string; packet: ReturnType<typeof packet> }
  | { kind: "opened" | "decided"; at: string; packetId: string };

function writeJournalFixture(file: string, events: readonly JournalFixtureEvent[]): string | null {
  let head: string | null = null;
  const rows = events.map(event => {
    const prev = head;
    head = createHash("sha256").update(canonicalJson({ event, prev })).digest("hex");
    return canonicalJson({ event, prev, hash: head });
  });
  rows.push(canonicalJson({ count: events.length, head, kind: "checkpoint" }));
  writeFileSync(file, rows.join("\n") + "\n");
  return head;
}

const fixturePacketId = "journal-projection";
const enqueued = { kind: "enqueued", at: "2026-12-04T02:00:00.001Z", packet: packet(fixturePacketId) } as const;
const opened = { kind: "opened", at: "2026-12-04T02:00:00.002Z", packetId: fixturePacketId } as const;
const decided = { kind: "decided", at: "2026-12-04T02:00:00.003Z", packetId: fixturePacketId } as const;

test("BM14: a valid hash chain cannot enqueue the same packet ID twice", async t => {
  const { spool, journal } = await setup(t);
  const second = {
    ...enqueued, at: opened.at, packet: { ...enqueued.packet, action_scope: ["different content"] },
  };
  const head = writeJournalFixture(journal, [enqueued, { ...second, packet: { ...second.packet, packet_id: "distinct" } }]);
  assert.equal(spool.inspect("inbox", head).count, 2);
  writeJournalFixture(journal, [enqueued, second]);
  assert.throws(() => spool.inspect("inbox"), /Repeated enqueue in journal/);
});

test("BM15: a valid hash chain cannot decide at the opened timestamp", async t => {
  const { spool, journal } = await setup(t);
  const head = writeJournalFixture(journal, [enqueued, opened, decided]);
  assert.equal(spool.inspect("inbox", head).entries[0].decided, decided.at);
  writeJournalFixture(journal, [enqueued, opened, { ...decided, at: opened.at }]);
  assert.throws(() => spool.inspect("inbox"), /Invalid journal transition/);
});

test("BM43: a valid hash chain cannot reopen a decided packet", async t => {
  const { spool, journal } = await setup(t);
  const head = writeJournalFixture(journal, [enqueued, opened, decided]);
  assert.equal(spool.inspect("inbox", head).entries[0].disposition, "decided");
  writeJournalFixture(journal, [enqueued, opened, decided, { ...opened, at: "2026-12-04T02:00:00.004Z" }]);
  assert.throws(() => spool.inspect("inbox"), /Invalid journal transition/);
});

test("BM44: bytes after the valid footer newline require a trailing LF", async t => {
  const { spool, journal } = await setup(t);
  await spool.enqueue("inbox", packet("tail"), context);
  const valid = readFileSync(journal, "utf8");
  assert.ok(valid.endsWith("\n"));
  assert.equal(spool.inspect("inbox").count, 1);
  writeFileSync(journal, valid + "unterminated trailing bytes");
  assert.throws(() => spool.inspect("inbox"), { message: "Incomplete journal" });
});

async function receiptFixture(t: TestContext, role: "builder" | "verifier") {
  const { root, spool, mailbox } = await setup(t);
  const packetId = "receipt-" + role;
  const to = "JAI::DEV::" + role.toUpperCase();
  const filename = join(root, "input-receipt.json");
  const receipt = {
    format_revision: "2.1", writer_role: role, authority_granted: false,
    receipt_class: role === "builder" ? "B9-CLASS-004 / DELIVERY_RECEIPT" : "B9-CLASS-006 / INDEPENDENT_VERIFICATION_RECEIPT",
  };
  const request = {
    packetId, repository: root, branch: "proposal", base, head: base, role, filename,
    principal: role === "builder" ? "ChatGPT / Codex" : "Claude",
    actor: role === "builder" ? actor : to + "::CLAUDE::UNDECLARED::2026-12-04",
  };
  writeFileSync(filename, JSON.stringify(receipt));
  await spool.enqueue("inbox", { ...packet(packetId), to }, context);
  await spool.claim("inbox", context);
  await spool.decide("inbox", packetId);
  return { root, spool, mailbox, receipt, request };
}

const acceptedReceipt = { head: base, path: ".nexus/ledger/fixture.json", hash: "a".repeat(64), appended: false };

test("BM28: the switch can close after locking and before seat CLI dispatch", async t => {
  const { root, mailbox, request } = await receiptFixture(t, "builder");
  let reads = 0;
  const guarded = new LocalSpool(root, { env: {
    get JAI_MANUAL_INFERENCE_KILL_SWITCH() { return ++reads <= 2 ? "OFF" : "ON"; },
  } });
  const child = t.mock.method(cp, "execFileSync", () => JSON.stringify(acceptedReceipt));
  syncBuiltinESMExports();
  try {
    await assert.rejects(guarded.emitReceipt("inbox", request), /Manual inference kill switch is active/);
    assert.equal(reads, 3);
    assert.equal(child.mock.callCount(), 0);
    assert.deepEqual(readdirSync(mailbox), ["mailbox.jsonl"]);
  } finally {
    child.mock.restore();
    syncBuiltinESMExports();
  }
});

test("BM39: the verifier seat delegates a Claude class 006 receipt to the A2 CLI", async t => {
  const { spool, mailbox, receipt, request } = await receiptFixture(t, "verifier");
  const child = t.mock.method(cp, "execFileSync", (command: string, args: string[]) => {
    assert.equal(command, process.execPath);
    assert.match(args[0], /jai-receipt\.mjs$/);
    assert.deepEqual(args.slice(1, 9), [
      "append", request.repository, "proposal", base, base, "verifier", "Claude", request.actor,
    ]);
    assert.deepEqual(JSON.parse(readFileSync(args[9], "utf8")), receipt);
    return JSON.stringify(acceptedReceipt);
  });
  syncBuiltinESMExports();
  try {
    assert.deepEqual(await spool.emitReceipt("inbox", request), acceptedReceipt);
    assert.equal(child.mock.callCount(), 1);
    assert.deepEqual(readdirSync(mailbox), ["mailbox.jsonl"]);
  } finally {
    child.mock.restore();
    syncBuiltinESMExports();
  }
});
