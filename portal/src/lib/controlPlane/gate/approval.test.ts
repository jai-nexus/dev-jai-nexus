import assert from "node:assert/strict";
import childProcess, { execFileSync, spawnSync } from "node:child_process";
import fs, { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { type TestContext } from "node:test";
import { assertWriterIdentity, canonicalJson, ledgerEventPath, receiptHash } from "../../../../scripts/validate-package-format-2.mjs";
import { attachSignature, checkDryRunPlan, decisionOf, digestBytes, evidencePath, exactBase, laneContract,
  namespace, prepareApproval, principal, programPath, signedDispatchPacket, signerFingerprint } from "./approval";
import { bindEvidence, localPath, readClockFile, readLane, readPlan, readProposal, requireConfirmation, requireTerminal } from "./repository";
import { LocalSpool } from "../spool/spool";

const base = "a".repeat(40), blob = "b".repeat(40), hash = "c".repeat(64);
const fingerprint = "SHA256:" + "a".repeat(43);
const armor = "-----BEGIN SSH SIGNATURE-----\nAAAA\n-----END SSH SIGNATURE-----\n";
const stamp = "2026-12-04T14:01:00.000Z";
const earlier = "2026-12-04T14:00:00.000Z";
const evidence = { path: "docs/reference/fixture.json", source_commit: base, source_blob: blob };
const source = { path: ".nexus/programs/" + programPath + "/lanes/B3/contract.yaml", source_commit: base, source_blob: blob };
const clock = { start: earlier, stop: stamp, source: "SPOOL_INSTRUMENTED", excluded_idle_seconds: 15 };
const input = { lane: "B3", contract: source, evidence: [evidence], contractCommittedAt: earlier, timestamp: stamp };
const root = fileURLToPath(new URL("../../../../../", import.meta.url));
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "jai-b3-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

test("B3 approval maps exactly the three dispositions and measures the B1 clock", () => {
  const expected = [
    ["APPROVE", "B9-CLASS-007 / CONTROL_ACCEPTANCE_RECEIPT", "ACCEPTED", 0],
    ["HOLD", "B9-CLASS-005 / DECISION_RECEIPT", "HOLD", 0],
    ["REWORK", "B9-CLASS-005 / DECISION_RECEIPT", "REWORK", 1],
  ] as const;
  for (const [decision, klass, status, delta] of expected) {
    const event = prepareApproval({ ...input, decision });
    assert.equal(event.receipt_class, klass);
    assert.equal(event.lane_status, status);
    assert.equal(event.rework_count_delta, delta);
    assert.equal(event.authority_granted, false);
    assert.equal(event.writer_role, "control-thread");
    assert.equal(event.actor_id, principal);
    assert.equal(event.founder_minutes_status, "UNMEASURED");
    assert.equal(event.observed_founder_minutes, null);
    assert.equal(event.prev_ledger_entry_hash, null);
  }
  const measured = prepareApproval({ ...input, decision: "APPROVE", clock });
  assert.equal(measured.founder_minutes_status, "MEASURED");
  assert.equal(measured.observed_founder_minutes, 0.75);
  assert.deepEqual(measured.founder_clock, clock);
  const atBoundary = prepareApproval({ ...input, decision: "APPROVE", contractCommittedAt: stamp, clock: { ...clock, excluded_idle_seconds: 0 } });
  assert.equal(atBoundary.observed_founder_minutes, 1);
});

test("B3 approval rejects invalid decisions, unpinned sources and non-increasing predecessors", () => {
  for (const decision of ["approve", "EXECUTE", "constructor", "toString", ""]) assert.throws(() => decisionOf(decision), /Expected APPROVE/);
  for (const lane of ["../B3", "b3", "B0", "B3\n"]) assert.throws(() => laneContract(lane), /lane coordinate/);
  for (const value of ["abc", "a".repeat(40) + "\n", "A".repeat(40)]) assert.throws(() => exactBase(value), /exact commit SHA/);
  for (const path of ["../secret", "a//b", "./x", "/a", "a\\b", "a:x", "config/quarantine/pin.json",
    "chambers/chamber-a/x", ".nexus/conjectures/x", "doc/chamber-a-7of7-seal.json",
    "docs/jai-exploration/x", "docs/reference/q4m12y26-p3-a1-chamber-a-quarantine-manifest-v0.md"])
    assert.throws(() => evidencePath(path), /admissible/);
  const current = { ...input, decision: "HOLD" as const };
  const prior = { timestamp: earlier, event_id: "01M8Z9WC928HS1DCPZ32J15F86", hash };
  assert.throws(() => prepareApproval({ ...current, previous: { ...prior, event_id: "0000" } }), /Invalid approval predecessor/);
  for (const patch of [
    { timestamp: earlier, contractCommittedAt: stamp }, { timestamp: "not a date" }, { timestamp: "2026-12-04T09:01:00.000-05:00" },
    { contract: { ...source, path: laneContract("B2") } }, { evidence: [] },
    { evidence: [{ ...evidence, source_blob: "bad" }] }, { evidence: [{ ...evidence, source_commit: "bad" }] },
    { previous: { ...prior, timestamp: stamp } }, { previous: { ...prior, hash: "bad" } },
    { previous: { ...prior, event_id: "not a ULID" } }, { previous: { ...prior, event_id: "7ZZZZZZZZZZZZZZZZZZZZZZZZZ" } },
  ]) assert.throws(() => prepareApproval({ ...current, ...patch }));
  const first = prepareApproval({ ...current, timestamp: earlier });
  const second = prepareApproval({ ...current, previous: { timestamp: earlier, event_id: first.event_id, hash } });
  assert.equal(second.prev_ledger_entry_hash, hash);
});

test("B3 approval refuses malformed and non-positive spool clock evidence", () => {
  for (const value of [null, 1, [], Object.assign([], clock), Object.assign(() => {}, clock)])
    assert.throws(() => prepareApproval({ ...input, decision: "HOLD", clock: value }), /Expected a spool founder clock/);
  for (const value of [
    { source: "SELF_REPORTED" }, { extra: false }, { excluded_idle_seconds: -1 },
    { excluded_idle_seconds: 0.5 }, { excluded_idle_seconds: "0" }, { excluded_idle_seconds: JSON.parse("1e400") },
    { excluded_idle_seconds: 60 }, { excluded_idle_seconds: 61 }, { stop: earlier }, { start: 0 },
    { start: "2026-12-04T09:00:00.000-05:00" }, { start: "\ud800" },
  ].map(change => ({ ...clock, ...change }))) {
    assert.throws(() => prepareApproval({ ...input, decision: "HOLD", clock: value }));
  }
  assert.throws(() => prepareApproval({ ...input, decision: "HOLD", clock: { ...clock, start: 0 } }), /Expected a UTC timestamp/);
  assert.throws(() => prepareApproval({ ...input, decision: "HOLD", clock: { ...clock, start: "invalid" } }), /Expected an exact UTC timestamp/);
  const { start: removed, ...rest } = clock;
  void removed;
  assert.throws(() => prepareApproval({ ...input, decision: "HOLD", clock: { ...rest, extra: earlier } }), /Invalid spool founder clock/);
});

test("B3 signing retains an exact digest and rejects malformed keys, authority edits and replay", t => {
  assert.equal(digestBytes(hash).length, 64);
  assert.equal(digestBytes(hash).toString("ascii"), hash);
  for (const invalid of ["", hash + "\n", hash.toUpperCase()]) assert.throws(() => digestBytes(invalid), /SHA-256/);
  assert.equal(signerFingerprint(fingerprint), fingerprint);
  for (const f of ["", fingerprint + "\n", "SHA256:short"]) assert.throws(() => signerFingerprint(f), /fingerprint/);
  const dir = fixture(t), key = join(dir, "ephemeral");
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key], { stdio: "pipe" });
  const keyFingerprint = execFileSync("ssh-keygen", ["-lf", key + ".pub"], { encoding: "utf8" }).trim().split(/\s+/)[1];
  const allowed = join(dir, "allowed");
  writeFileSync(allowed, '"' + principal + '" namespaces="' + namespace + '" ' + readFileSync(key + ".pub", "utf8"));
  function verify(file: string, payload: string) {
    return spawnSync("ssh-keygen", ["-Y", "verify", "-f", allowed, "-I", principal, "-n", namespace, "-s", file],
      { input: digestBytes(payload), encoding: "utf8", windowsHide: true }).status;
  }
  let previous: Parameters<typeof prepareApproval>[0]["previous"];
  for (const [i, decision] of (["APPROVE", "HOLD", "REWORK"] as const).entries()) {
    const event = prepareApproval({ ...input, decision, timestamp: new Date(Date.parse(stamp) + i).toISOString(), previous });
    assert.throws(() => attachSignature(event, keyFingerprint, "not a signature"), /signature envelope/);
    const bytes = join(dir, decision);
    writeFileSync(bytes, digestBytes(receiptHash(event)));
    execFileSync("ssh-keygen", ["-Y", "sign", "-n", namespace, "-f", key, bytes], { stdio: "pipe" });
    const signature = readFileSync(bytes + ".sig", "ascii").replace(/\r\n/g, "\n");
    const signed = attachSignature(event, keyFingerprint, signature);
    assert.doesNotThrow(() => assertWriterIdentity(signed));
    assert.equal(verify(bytes + ".sig", signed.human_attestation.attested_payload_hash), 0);
    const altered = { ...event, rework_count_delta: event.rework_count_delta + 1 };
    assert.throws(() => assertWriterIdentity({ ...signed, ...altered }), /payload hash mismatch/i);
    assert.notEqual(verify(bytes + ".sig", receiptHash(altered)), 0);
    previous = { timestamp: event.timestamp, event_id: event.event_id, hash: receiptHash(signed) };
  }
});

test("B3 C1 handoff queues a closed read-only packet bound to the signed evidence", async t => {
  const plan = { seat_topology: "two-seat", no_execution_guarantee: true };
  assert.doesNotThrow(() => checkDryRunPlan(plan));
  for (const raw of [
    '{"seat_topology":"two-seat","no_execution_guarantee":true,"timeoutMs":1e400}',
    '{"seat_topology":"two-seat","no_execution_guarantee":true,"note":"\ud800"}',
  ]) assert.throws(() => checkDryRunPlan(JSON.parse(raw)), /Invalid JCS scalar/);
  for (const value of [null, [], "invalid", Object.assign([], plan), Object.assign(() => {}, plan)])
    assert.throws(() => checkDryRunPlan(value), /Expected a C1 dry-run plan/);
  for (const value of [{ seat_topology: "two-seat" }, { no_execution_guarantee: true },
    { ...plan, seat_topology: "five-slot" }, { ...plan, no_execution_guarantee: false }])
    assert.throws(() => checkDryRunPlan(value), /non-executing two-seat plan/);
  for (const prototype of [{ seat_topology: plan.seat_topology }, { no_execution_guarantee: true }]) {
    const own = Object.hasOwn(prototype, "seat_topology") ? { no_execution_guarantee: true } : { seat_topology: "two-seat" };
    assert.throws(() => checkDryRunPlan(Object.assign(Object.create(prototype), own)), /non-executing two-seat plan/);
  }
  const request = { ...input, lane: "C1", contract: { ...source, path: laneContract("C1") } };
  const receipt = attachSignature(prepareApproval({ ...request, decision: "APPROVE" }), fingerprint, armor);
  const packet = signedDispatchPacket(receipt, evidence, base);
  assert.equal(packet.repo_mutations_authorized, false);
  assert.equal(packet.authority_from_address, false);
  const contents = Buffer.from(packet.action_scope[1], "base64url").toString("utf8");
  const parsed = JSON.parse(contents);
  assert.equal(contents, canonicalJson(parsed));
  assert.deepEqual(parsed, { version: "jai-b3-dispatch-v1", approval: receipt, plan: evidence });
  assert.equal(packet.packet_id, "b3-dispatch-" + receiptHash(receipt));
  for (const value of [{ ...receipt, lane_coordinate: "B3" }, { ...receipt, lane_status: "HOLD" }] as typeof receipt[])
    assert.throws(() => signedDispatchPacket(value, evidence, base), /signed C1 approval/);
  assert.throws(() => signedDispatchPacket(receipt, { ...evidence, source_blob: base }, base), /signed C1 approval/);
  assert.throws(() => signedDispatchPacket(receipt, evidence, "d".repeat(40)), /signed C1 approval/);
  assert.throws(() => signedDispatchPacket({ ...receipt, human_attestation: undefined } as unknown as typeof receipt, evidence, base), /signed C1 approval/);
  assert.throws(() => signedDispatchPacket({ ...receipt, timestamp: earlier }, evidence, base), /payload hash mismatch/i);
  const spool = new LocalSpool(fixture(t), { env: { JAI_MANUAL_INFERENCE_KILL_SWITCH: "OFF" } });
  await spool.init("approval");
  assert.equal((await spool.enqueue("approval", packet, { currentBaseSha: base })).enqueued, true);
  assert.equal((await spool.enqueue("approval", packet, { currentBaseSha: base })).enqueued, false);
});

test("B3 terminal rules reject confirmation mismatches, noninteractive input and HTTP signing paths", () => {
  const tty = { isTTY: true };
  assert.doesNotThrow(() => requireTerminal([tty, tty, tty]));
  for (const streams of [[], [tty, tty], [{}, tty, tty], [tty, {}, tty], [tty, tty, { isTTY: false }]])
    assert.throws(() => requireTerminal(streams), /interactive terminal/);
  assert.doesNotThrow(() => requireConfirmation("exact", "exact"));
  assert.throws(() => requireConfirmation("EXACT", "exact"), /cancelled/);
  const cli = join(root, "portal", "scripts", "jai-gate.mjs");
  const blocked = spawnSync(process.execPath, [cli, "B3", "APPROVE"], { encoding: "utf8", stdio: "pipe" });
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /interactive terminal/);
  const app = join(root, "portal", "src", "app");
  for (const file of readdirSync(app, { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || !/\.[cm]?[jt]sx?$/.test(file.name)) continue;
    assert.doesNotMatch(readFileSync(join(file.parentPath, file.name), "utf8"), /jai-gate|controlPlane\/gate\/|jai-receipt-v1/);
  }
});

test("B3 spool clock files must be bounded regular files with a single link", t => {
  const dir = fixture(t);
  const valid = join(dir, "clock.json");
  writeFileSync(valid, JSON.stringify(clock));
  assert.deepEqual(readClockFile(valid), clock);
  for (const path of ["relative", "//fixture/share", join(dir, ".ssh", "clock")])
    assert.throws(() => localPath(path), /local absolute path/);
  assert.equal(localPath(valid), valid);
  const directory = join(dir, "directory");
  mkdirSync(directory);
  assert.throws(() => readClockFile(directory), { message: "Expected a bounded, regular spool clock file" });
  linkSync(valid, join(dir, "hard-link"));
  assert.throws(() => readClockFile(valid), /regular spool clock file/);
  const large = join(dir, "large.json");
  writeFileSync(large, " ".repeat(32769));
  assert.throws(() => readClockFile(large), /bounded/);
  const bounded = join(dir, "bounded.json");
  writeFileSync(bounded, "{}" + " ".repeat(32766));
  assert.deepEqual(readClockFile(bounded), {});
});

if (process.platform !== "win32") test("B3 POSIX FIFO guards reject before opening", t => {
  const file = join(fixture(t), "clock.json");
  execFileSync("mkfifo", [file]);
  const fifo = realpathSync(file), original = fs.readFileSync;
  const spy = t.mock.method(fs, "readFileSync", (...args: Parameters<typeof original>) => {
    if (args[0] === fifo) throw new Error("FIFO reached read");
    return original(...args);
  });
  syncBuiltinESMExports();
  try { assert.throws(() => readClockFile(file), { message: "Expected a bounded, regular spool clock file" }); }
  finally { spy.mock.restore(); syncBuiltinESMExports(); }
});

test("B3 proposal and plan bindings inspect only exact local commits and regular evidence blobs", t => {
  const dir = fixture(t), checkout = join(dir, "fixture"), bare = join(dir, "bare.git");
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trimEnd();
  git(dir, "init", "--quiet", "-b", "main", checkout);
  const contract = join(checkout, laneContract("B3"));
  mkdirSync(join(contract, ".."), { recursive: true });
  writeFileSync(contract, "fixture\n");
  writeFileSync(join(checkout, "plan.json"), JSON.stringify({ no_execution_guarantee: true, seat_topology: "two-seat" }));
  writeFileSync(join(checkout, "bounded.json"), "{}" + " ".repeat(999_998));
  writeFileSync(join(checkout, "too-big.json"), " ".repeat(1_000_001));
  git(checkout, "add", ".");
  git(checkout, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", "commit", "-qm", "fixture");
  const pinned = git(checkout, "rev-parse", "HEAD");
  git(dir, "clone", "--quiet", "--bare", checkout, bare);
  git(bare, "branch", "proposal", pinned);
  assert.deepEqual(readProposal(bare, "proposal", pinned, pinned), {
    repository: bare, branch: "proposal", expectedBaseSha: pinned, expectedHeadSha: pinned,
  });
  for (const name of ["main", "MAIN", "--bad", "proposal\n"])
    assert.throws(() => readProposal(bare, name, pinned, pinned), /proposal branch/);
  assert.throws(() => readProposal(checkout, "proposal", pinned, pinned), /isolated bare proposal/);
  assert.throws(() => readProposal(bare, "proposal", base, pinned), /Stale proposal/);
  assert.throws(() => readProposal(bare, "proposal", pinned, base), /Stale proposal/);
  const plan = bindEvidence(bare, pinned, "plan.json");
  assert.equal(plan.source_blob, git(bare, "rev-parse", pinned + ":plan.json"));
  assert.doesNotThrow(() => checkDryRunPlan(readPlan(bare, plan)));
  assert.throws(() => bindEvidence(bare, pinned, "missing.json"), /regular blob/);
  assert.throws(() => bindEvidence(bare, pinned, ".nexus"), /regular blob/);
  assert.deepEqual(readPlan(bare, bindEvidence(bare, pinned, "bounded.json")), {});
  assert.throws(() => readPlan(bare, bindEvidence(bare, pinned, "too-big.json")), /size limit/);
  const lane = readLane(bare, pinned, pinned, "B3");
  assert.equal(lane.contract.path, laneContract("B3"));
  assert.equal(lane.contract.source_commit, pinned);
  assert.equal(lane.previous, undefined);

  const record = prepareApproval({ lane: "B3", decision: "HOLD", contract: lane.contract, evidence: [plan],
    contractCommittedAt: lane.contractCommittedAt, timestamp: lane.contractCommittedAt });
  const recordPath = ledgerEventPath(record);
  const malformed = join(checkout, recordPath + ".wrong");
  mkdirSync(join(malformed, ".."), { recursive: true });
  writeFileSync(malformed, canonicalJson(record));
  git(checkout, "add", ".");
  git(checkout, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", "commit", "-qm", "bad stream");
  git(bare, "fetch", "--quiet", checkout, "HEAD:refs/heads/bad-stream");
  const badHead = git(bare, "rev-parse", "bad-stream");
  assert.throws(() => readLane(bare, pinned, badHead, "B3"), /Invalid prior control-thread record path/);
  const linkedWorktree = join(dir, "linked");
  git(bare, "worktree", "add", "--quiet", linkedWorktree, "proposal");
  assert.throws(() => readProposal(bare, "proposal", pinned, pinned), /isolated bare proposal/);

  assert.equal(process.env.B3_FIXTURE_CANARY, undefined);
  assert.equal(process.env.GIT_B3_FIXTURE_CANARY, undefined);
  process.env.B3_FIXTURE_CANARY = "retain";
  process.env.GIT_B3_FIXTURE_CANARY = "strip";
  const gitSpy = t.mock.method(childProcess, "execFileSync");
  syncBuiltinESMExports();
  try {
    assert.deepEqual(bindEvidence(bare, pinned, "plan.json"), plan);
    const options = gitSpy.mock.calls[0].arguments[2] as unknown as { env: NodeJS.ProcessEnv };
    assert.equal(options.env.B3_FIXTURE_CANARY, "retain");
    assert.equal(options.env.GIT_B3_FIXTURE_CANARY, undefined);
  } finally {
    gitSpy.mock.restore();
    syncBuiltinESMExports();
    delete process.env.B3_FIXTURE_CANARY;
    delete process.env.GIT_B3_FIXTURE_CANARY;
  }
  const wrongBlob = t.mock.method(childProcess, "execFileSync", () => `100644 blob ${blob}\tother.json\0`);
  syncBuiltinESMExports();
  try { assert.throws(() => bindEvidence(bare, pinned, "plan.json"), /regular blob/); }
  finally { wrongBlob.mock.restore(); syncBuiltinESMExports(); }
});
