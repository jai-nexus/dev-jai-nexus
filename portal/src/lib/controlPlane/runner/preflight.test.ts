import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { evaluatePreflight, gateIds, pinPreflightEvidence, type PreflightContext } from "./preflight";
import { mockSeatEnvironment, readMockSeatOutput } from "./seatPolicy";

const base = "a".repeat(40), sha = "b".repeat(64), now = "2026-12-04T14:00:00.000Z";
const routeId = "b2-mock", operator = "fixture-operator";
const context = { nowUtc: now, routeId, repository: "fixture", program: "p3", lane: "B2", base,
  operator, confirmationId: "confirm-1", usedConfirmations: new Set<string>() };
const env = { JAI_MANUAL_INFERENCE_KILL_SWITCH: "OFF" };
function fixture() {
  return {
    presence: { operator, observedAt: now, presenceProof: sha },
    scope: { routeId, repository: context.repository, program: context.program, lane: context.lane, base, action: "MOCK_TWO_SEAT" },
    doctrine: { baseline: sha, reviewed: true, compatible: true },
    validation: { artifact: sha, reviewer: "fixture-reviewer", result: "PASS" },
    decision: { routeId, principal: "CONTROL_THREAD", action: "MOCK_TWO_SEAT", decisionProof: sha },
    capability: { mode: "mock", capabilities: [] as string[], spend: 0 },
    bounds: { repository: context.repository, base, network: "LOCAL_ONLY", timeoutMs: 5000, rollback: "DISPOSABLE_FIXTURE" },
    confirmation: { id: context.confirmationId, routeId, operator, confirmedAt: now, expiresAt: "2026-12-04T14:05:00.000Z" },
    recovery: { owner: operator, restorePoint: base, procedure: "REMOVE_FIXTURE" },
    audit: { routeId, sink: "LOCAL_FIXTURE", expectReceipts: true, recordAuthority: false },
  };
}
function pinned(input: ReturnType<typeof fixture>): PreflightContext {
  return { ...context, pinnedEvidence: Object.fromEntries(
    Object.entries(input).map(([name, value]) => [name, pinPreflightEvidence(value)])) };
}

test("mock admission leaves all live capabilities closed and grants zero authority", () => {
  const input = fixture();
  assert.deepEqual(evaluatePreflight(input, pinned(input), env), { allowed: true,
    gates: gateIds.map(id => ({ id, passed: true })), liveCapabilities: "CLOSED", authorityGranted: false });
});

const variations = [
  ["presence", [{ operator: "other" }, { observedAt: "2026-12-04T14:00:00.001Z" },
    { observedAt: "2026-12-04T13:54:59.999Z" }, { presenceProof: "invalid" }]],
  ["scope", [{ routeId: "other" }, { repository: "other" }, { program: "other" }, { lane: "B3" },
    { base: "b".repeat(40) }, { action: "LIVE" }]],
  ["doctrine", [{ baseline: "invalid" }, { reviewed: false }, { compatible: false }]],
  ["validation", [{ artifact: "invalid" }, { reviewer: "" }, { result: "FAIL" }]],
  ["decision", [{ routeId: "other" }, { principal: "builder" }, { action: "LIVE" }, { decisionProof: "invalid" }]],
  ["capability", [{ mode: "live" }, { capabilities: ["dispatch"] }, { capabilities: "" }, { spend: 1 }]],
  ["bounds", [{ repository: "other" }, { base: "b".repeat(40) }, { network: "HTTPS" }, { timeoutMs: 0 },
    { timeoutMs: 30_001 }, { timeoutMs: 1.5 }, { timeoutMs: "100" }, { rollback: "NONE" }]],
  ["confirmation", [{ id: "other" }, { routeId: "other" }, { operator: "other" },
    { confirmedAt: "2026-12-04T14:00:00.001Z" }, { expiresAt: now }, { expiresAt: "2026-12-04T14:05:00.001Z" }]],
  ["recovery", [{ owner: "other" }, { restorePoint: "b".repeat(40) }, { procedure: "RESET" }]],
  ["audit", [{ routeId: "other" }, { sink: "REMOTE" }, { expectReceipts: false }, { recordAuthority: true }]],
] as const;

variations.forEach(([name, changes], index) => {
  test(gateIds[index] + " independently blocks malformed, unpinned and rejected evidence", () => {
    const input = fixture();
    const trust = pinned(input);
    const stale = { ...trust, pinnedEvidence: { ...trust.pinnedEvidence, [name]: sha } };
    assert.deepEqual(evaluatePreflight(input, stale, env).gates.filter(gate => !gate.passed).map(gate => gate.id),
      [gateIds[index]]);
    for (const change of [...changes, { unknown: true }]) {
      const invalid = { ...input, [name]: { ...input[name], ...change } };
      const result = evaluatePreflight(invalid, pinned(invalid), env);
      assert.equal(result.allowed, false, JSON.stringify(change));
      assert.deepEqual(result.gates.filter(gate => !gate.passed).map(gate => gate.id), [gateIds[index]]);
    }
  });
});

test("preflight blocks malformed envelopes, reused confirmations and the default kill switch", () => {
  const input = fixture(), trust = pinned(input);
  for (const value of [null, [], { ...input, unknown: true }])
    assert.equal(evaluatePreflight(value, trust, env).gates.every(gate => !gate.passed), true);
  assert.equal(evaluatePreflight(input, { ...trust, usedConfirmations: new Set([context.confirmationId]) }, env).gates[7].passed, false);
  assert.equal(evaluatePreflight(input, trust, {}).gates[5].passed, false);
});

test("mock seat environment starts from an allowlist and fails on metered credentials", () => {
  const home = join(tmpdir(), "b2-fixture-home");
  const parent = { HOME: "host-home", PATH: "untrusted", GH_TOKEN: "fixture", GH_CONFIG_DIR: "fixture",
    GITHUB_TOKEN: "fixture", SSH_AUTH_SOCK: "fixture", NODE_OPTIONS: "fixture", GIT_CONFIG_COUNT: "fixture" };
  const child = mockSeatEnvironment(parent, home);
  for (const name of Object.keys(parent).filter(name => name !== "HOME")) assert.equal(child[name], undefined);
  for (const name of ["HOME", "USERPROFILE", "XDG_CONFIG_HOME"]) assert.equal(child[name], home);
  assert.equal(child.GIT_ALLOW_PROTOCOL, "file");
  assert.equal(child.GIT_CONFIG_NOSYSTEM, "1");
  assert.throws(() => mockSeatEnvironment({}, "relative"), /absolute/);
  for (const name of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "AWS_SECRET_ACCESS_KEY", "COHERE_TOKEN"])
    assert.throws(() => mockSeatEnvironment({ [name]: "synthetic" }, home), /credentials/);
});

test("mock seat output is closed and bound to verdict, seat, head and evidence", () => {
  const output = { seat: "verifier", verdict: "VERIFIED", head: base, evidenceSha256: sha };
  assert.deepEqual(readMockSeatOutput(output, "verifier", base), output);
  for (const bad of [null, [], ...[
    { seat: "builder" }, { verdict: "ACCEPTED" }, { head: "b".repeat(40) }, { head: 1 },
    { evidenceSha256: "bad" }, { evidenceSha256: 1 }, { authorityGranted: true }, { merge: true }, { approval: true },
  ].map(change => ({ ...output, ...change }))])
    assert.throws(() => readMockSeatOutput(bad, "verifier", base));
});

import fs, { linkSync, mkdirSync, mkdtempSync, readdirSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import cp, { execFileSync, spawnSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { receiptHash } from "../../../../scripts/validate-package-format-2.mjs";
import { fileURLToPath } from "node:url";
import { haltRunner, runMockPair, runPinnedPlan } from "./runner";

const realBase = "ee9654359c4efe9e4137ac56e4f7cd9ac8841ae9";
const realSource = fileURLToPath(new URL("../../../../../", import.meta.url));

function makeMockReceipts() {
  const slug = "jai-founder-developer-workflow-pilot-v0";
  const repo = "corpus-v1/motion-0248/" + slug;
  const bind = (path: string) => ({
    path, source_commit: realBase,
    source_blob: execFileSync("git", ["rev-parse", realBase + ":" + path], { cwd: realSource, encoding: "utf8" }).trim(),
  });
  const contract_source = bind(".nexus/programs/" + repo + "/lanes/B2/contract.yaml");
  const evidence = [bind("docs/reference/q4m12y26-p3-program-scoping-decision-v0.md")];
  const stamp = Date.parse("2026-12-04T14:15:00.000Z");
  function event(builder: boolean) {
    let time = stamp + (builder ? 0 : 1);
    const timestamp = new Date(time).toISOString();
    const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    let ulid = "";
    for (let i = 0; i < 10; i++) {
      ulid = alphabet[time % 32] + ulid;
      time = Math.floor(time / 32);
    }
    return {
      document_kind: "ledger_event", package_format: 2, format_revision: "2.1", corpus_id: "corpus-v1",
      motion_id: "motion-0248", program_code: "Q4M12Y26-P3", program_id: slug, program_slug: slug, lane_coordinate: "B2",
      actor_id: builder ? "JAI::DEV::BUILDER::GPT-6::UNDECLARED::2026-12-04" : "JAI::DEV::VERIFIER::CLAUDE::UNDECLARED::2026-12-04",
      authority_granted: false, contract_source, event_id: ulid + "0".repeat(16), evidence,
      founder_minutes_status: "NOT_APPLICABLE", observed_founder_minutes: null,
      lane_status: builder ? "DELIVERED" : "VERIFIED", prev_ledger_entry_hash: null,
      principal_id: builder ? "ChatGPT / Codex" : "Claude",
      receipt_class: builder ? "B9-CLASS-004 / DELIVERY_RECEIPT" : "B9-CLASS-006 / INDEPENDENT_VERIFICATION_RECEIPT",
      rework_count_delta: 0, timestamp, writer_role: builder ? "builder" : "verifier",
    };
  }
  return { builder: event(true), verifier: event(false) };
}

test("mock worktrees give Builder delivery priority and delegate both agent receipts in a disposable bare store",
  { timeout: 280_000 }, t => {
    const stateRoot = mkdtempSync(join(tmpdir(), "jai-b2-pair-"));
    t.after(() => rmSync(stateRoot, { recursive: true, force: true, maxRetries: 3 }));
    const input = fixture();
    input.scope.base = input.bounds.base = input.recovery.restorePoint = realBase;
    const trusted = { ...pinned(input), base: realBase };
    const receipts = makeMockReceipts();
    const request = { stateRoot, localSource: realSource, evidence: input, receipts };
    const localEnv = { ...env, PATH: process.env.PATH, Path: process.env.Path, SystemRoot: process.env.SystemRoot, ProgramData: process.env.ProgramData };
    assert.throws(() => runMockPair({ ...request, receipts: { ...receipts,
      verifier: { ...receipts.verifier, writer_role: "control-thread" } } }, trusted, localEnv), /role-bound/);
    const result = runMockPair(request, trusted, localEnv);
    assert.equal(result.buildOutput.head, realBase);
    assert.equal(result.verifyOutput.head, realBase);
    assert.equal(result.buildOutput.verdict, "DELIVERED");
    assert.equal(result.verifyOutput.verdict, "VERIFIED");
    assert.match(result.delivery.path, /\/B2\/builder\//);
    assert.match(result.verification.path, /\/B2\/verifier\//);
    assert.notEqual(result.delivery.head, result.verification.head);
    assert.equal(result.authorityGranted, false);
    assert.equal(readdirSync(stateRoot).length, 1);
    assert.throws(() => runMockPair(request, trusted, localEnv), /EEXIST/);
    haltRunner(stateRoot);
    haltRunner(stateRoot);
    assert.throws(() => runMockPair(request, trusted, localEnv), /halted/);
    assert.throws(() => runPinnedPlan(stateRoot, "bad"), /supplied plan SHA-256/);
  });


test("runner seams exercise shallow history, two-seat ordering and every receipt output guard", t => {
  const root = mkdtempSync(join(tmpdir(), "jai-b2-seams-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const registry = execFileSync("git", ["show", realBase + ":config/identity/writer-identity-registry-v0.json"],
    { cwd: realSource, encoding: "utf8" });
  const receipts = makeMockReceipts();
  const input = fixture();
  input.scope.base = input.bounds.base = input.recovery.restorePoint = realBase;
  const trust = { ...pinned(input), base: realBase };
  const delivery = "1".repeat(40), verification = "2".repeat(40);
  const activity: string[] = [];
  let behavior = "", shallowCalls = 0, receiptHead = realBase, lastRole = "", stateRoot = "";
  const child = t.mock.method(cp, "execFileSync", (command: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
    if (command === process.execPath && args.includes("--eval")) {
      assert.equal(options.env.PATH, root);
      assert.match(args.at(-2)!, /motionKernel\/mock-inference\.ts$/);
      const { routeId: observedRoute, ...result } = JSON.parse(args.at(-1)!);
      assert.equal(observedRoute, routeId);
      result.evidenceSha256 = sha;
      activity.push("seat:" + result.seat);
      if (behavior === "halt-after-builder" && result.seat === "builder") haltRunner(stateRoot);
      if (behavior === "output-authority") result.approval = true;
      return JSON.stringify(result);
    }
    if (command === process.execPath && args[1] === "append") {
      lastRole = args[6];
      activity.push("append:" + lastRole);
      const expected = lastRole === "builder" ? receipts.builder : receipts.verifier;
      receiptHead = lastRole === "builder" ? delivery : verification;
      const result = { head: receiptHead, path: ".nexus/ledger/" + lastRole + "/fixture.json",
        hash: receiptHash(expected), appended: true };
      if (behavior === "halt-after-004" && lastRole === "builder") haltRunner(stateRoot);
      if (behavior === "append-null") return "null";
      if (behavior === "append-false") result.appended = false;
      if (behavior === "append-head") result.head = "bad";
      if (behavior === "append-path") result.path = ".git/config";
      if (behavior === "append-path-type") Object.assign(result, { path: [result.path] });
      if (behavior === "append-hash") result.hash = "3".repeat(64);
      if (behavior === "bad-hash-type") result.hash = "not-hash";
      return JSON.stringify(result);
    }
    if (command !== "git") throw new Error("Unexpected executable: " + command);
    if (args.includes("init")) {
      mkdirSync(args.at(-1)!);
      return "";
    }
    if (args.includes("fetch")) {
      if (args.includes("--unshallow")) {
        activity.push("deepen");
        if (behavior === "refused") throw new Error("Deepening denied");
      }
      return "";
    }
    if (args.includes("--is-shallow-repository")) {
      shallowCalls++;
      if (behavior === "stays-shallow" || (["deepens", "refused"].includes(behavior) && shallowCalls === 1)) return "true";
      return "false";
    }
    if (args.includes("merge-base")) {
      if (behavior === "baseline-missing") throw new Error("No baseline");
      return "";
    }
    if (args.includes("rev-parse")) {
      const ref = args.at(-1);
      if (ref === "refs/heads/main") return behavior === "main-changed" ? delivery : realBase;
      if (ref === "refs/heads/fixture-receipts") return behavior === "append-ref" ? realBase : receiptHead;
      if (ref === delivery + "^") return behavior === "append-parent" ? verification : realBase;
      if (ref === verification + "^") return delivery;
      if (ref === "refs/heads/jai/p3/B2/build") return realBase;
    }
    if (args.includes("show")) {
      if (args.at(-1)?.endsWith("writer-identity-registry-v0.json")) {
        if (behavior !== "same-family") return registry;
        return registry.replace(/("model_family"\s*:\s*)"Anthropic"/, '$1"OpenAI"');
      }
      return JSON.stringify(behavior === "append-bytes" ? {} : lastRole === "builder" ? receipts.builder : receipts.verifier);
    }
    if (args.includes("branch")) return "";
    if (args.includes("worktree")) {
      activity.push(args.includes("--detach") ? "detached" : "build-tree");
      assert.ok(args.includes("--detach") || args.includes("jai/p3/B2/build"));
      assert.ok(!args.includes("fixture-receipts"));
      return "";
    }
    throw new Error("Unexpected Git command: " + args.join(" "));
  });
  syncBuiltinESMExports();
  function run(mode: string, change: Partial<Parameters<typeof runMockPair>[0]> = {}, expected = trust) {

    behavior = mode; shallowCalls = 0; receiptHead = realBase; lastRole = ""; activity.length = 0;
    stateRoot = mkdtempSync(join(root, "case-"));
    return runMockPair({ stateRoot, localSource: root, evidence: input, receipts, ...change }, expected,
      { ...env, PATH: [root, "relative", join(root, ".ssh")].join(delimiter) });
  }
  try {
    const originalExists = fs.existsSync;
    let examined = 0;
    const bounded = t.mock.method(fs, "existsSync", (...args: Parameters<typeof originalExists>) => {
      if (++examined > 400) throw new Error("Fixture root scan failed to terminate");
      return originalExists(...args);
    });
    syncBuiltinESMExports();
    try { assert.equal(run("deepens").verification.head, verification); }
    finally { bounded.mock.restore(); syncBuiltinESMExports(); }
    assert.deepEqual(activity, ["deepen", "build-tree", "seat:builder", "append:builder", "detached", "seat:verifier", "append:verifier"]);
    for (const [fault, expected] of [
      ["refused", /Deepening denied/], ["stays-shallow", /Full fixture history/],
      ["baseline-missing", /No baseline/], ["main-changed", /Fixture main/],
      ["output-authority", /output fields/], ["halt-after-builder", /halted/], ["halt-after-004", /halted/],
      ["append-null", /Unverified receipt/], ["append-false", /Unverified receipt/], ["append-head", /Unverified receipt/],
      ["append-path", /Unverified receipt/], ["append-path-type", /Unverified receipt/],
      ["append-hash", /Unverified receipt/], ["bad-hash-type", /Unverified receipt/],
      ["append-ref", /does not match/], ["append-parent", /does not match/], ["append-bytes", /does not match/],
    ] as const) {
      assert.throws(() => run(fault), expected, fault);
      assert.ok(!activity.includes("seat:verifier"), fault);
    }
    assert.throws(() => run("", {}, { ...trust, program: "../path" }), /worktree coordinates/);
    assert.throws(() => run("", {}, { ...trust, lane: "../path" }), /worktree coordinates/);
    assert.throws(() => run("", { evidence: {} }), /Preflight blocked/);
    assert.throws(() => run("", { localSource: "relative" }), /local absolute path/);
    const marked = mkdtempSync(join(root, "bare-marker-"));
    writeFileSync(join(marked, "HEAD"), "fixture");
    mkdirSync(join(marked, "objects"));
    assert.throws(() => haltRunner(marked), /outside Git/);
    for (const marker of ["HEAD", "objects"]) {
      const allowed = mkdtempSync(join(root, "partial-marker-"));
      writeFileSync(join(allowed, marker), "unrelated");
      haltRunner(allowed);
      haltRunner(allowed);
    }
    const denied = t.mock.method(fs, "writeFileSync", () => {
      throw Object.assign(new Error("Fixture halt write denied"), { code: "EACCES" });
    });
    syncBuiltinESMExports();
    try { assert.throws(() => haltRunner(root), /Fixture halt write denied/); }
    finally { denied.mock.restore(); syncBuiltinESMExports(); }
    const syntheticSsh = join(root, ".ssh");
    const shortcut = join(root, "shortcut");
    mkdirSync(syntheticSsh);
    mkdirSync(join(syntheticSsh, "nested"));
    symlinkSync(syntheticSsh, shortcut, process.platform === "win32" ? "junction" : "dir");
    assert.throws(() => run("", { localSource: join(shortcut, "nested") }), /real local directory/);
    fs.unlinkSync(shortcut);
    const worktreeMarker = mkdtempSync(join(root, "fake-worktree-"));
    writeFileSync(join(worktreeMarker, ".git"), "gitdir: fixture");
    const nestedWorktree = mkdtempSync(join(worktreeMarker, "nested-"));
    assert.throws(() => run("", { stateRoot: nestedWorktree }), /outside Git/);
    assert.throws(() => run("", { localSource: join(root, ".ssh") }), /SSH directory/);
    assert.throws(() => run("", { localSource: "//fixture/share" }), /local absolute path/);
    const ordinary = join(root, "file");
    writeFileSync(ordinary, "");
    assert.throws(() => run("", { localSource: ordinary }), /real local directory/);
    assert.throws(() => run("same-family", { receipts: { ...receipts, verifier: {
      ...receipts.verifier, actor_id: "JAI::DEV::VERIFIER::GPT-6::UNDECLARED::2026-12-04",
    } } }), /SOD-001/);
    assert.ok(!activity.includes("seat:verifier"));
    assert.throws(() => runPinnedPlan(root, "bad"), /supplied plan SHA-256/);
    const plan = join(root, "plan.json");
    mkdirSync(plan);
    assert.throws(() => runPinnedPlan(root, sha), /regular fixture plan/);
    rmdirSync(plan);
    writeFileSync(plan, "{}");
    assert.throws(() => runPinnedPlan(root, sha), /digest mismatch/);
    writeFileSync(plan, "x".repeat(1_000_001));
    assert.throws(() => runPinnedPlan(root, sha), /bounded/);
    const exactPlan = "{}" + " ".repeat(999_998);
    writeFileSync(plan, exactPlan);
    const exactDigest = createHash("sha256").update(exactPlan).digest("hex");
    assert.throws(() => runPinnedPlan(root, exactDigest), error =>
      error instanceof Error && !/bounded|digest mismatch/.test(error.message));
    linkSync(plan, join(root, "hard-plan"));
    assert.throws(() => runPinnedPlan(root, exactDigest), /regular fixture plan/);
    const decoratedArray = Object.assign([], receipts.verifier);
    assert.throws(() => run("", { receipts: { ...receipts, verifier: decoratedArray } }), /^Error: Expected a fixture receipt$/);
    for (const patch of [
      null, [], 1, { writer_role: "control-thread" }, { format_revision: "2.0" }, { authority_granted: true },
      { receipt_class: "B9-CLASS-005 / DECISION_RECEIPT" }, { human_attestation: null },
      { actor_id: 1 }, { principal_id: 1 },
    ]) {
      const verifier = patch === null || Array.isArray(patch) || typeof patch === "number" ? patch : { ...receipts.verifier, ...patch };
      assert.throws(() => run("", { receipts: { ...receipts, verifier } }),
        patch === null || Array.isArray(patch) || typeof patch === "number" ? /^Error: Expected a fixture receipt$/ : /unsigned, role-bound/);
    }
  } finally {
    child.mock.restore();
    syncBuiltinESMExports();
  }
});


test("runner CLI exposes only the pinned mock and halt commands", t => {
  const root = mkdtempSync(join(tmpdir(), "jai-b2-cli-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const cli = fileURLToPath(new URL("../../../../scripts/jai-runner/jai-runner.mjs", import.meta.url));
  const invoke = (...args: string[]) => spawnSync(process.execPath, [cli, ...args],
    { encoding: "utf8", stdio: "pipe", windowsHide: true, timeout: 15_000 });
  for (const [args, expected] of [
    [["dispatch", "--root", root], /Expected mock-pair or halt/],
    [["halt"], /Missing --root/],
    [["mock-pair", "--root", root], /Missing --plan-sha256/],
    [["mock-pair", "--root", root, "--plan-sha256", "bad"], /supplied plan SHA-256/],
    [["halt", "--root", root, "--plan-sha256", sha], /Unknown option/],
  ] as const) {
    const result = invoke(...args);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, expected);
    assert.equal(result.stdout, "");
  }
  const result = invoke("halt", "--root", root);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { halted: true });
  assert.deepEqual(readdirSync(root), ["HALTED"]);
});


test("preflight blocks malformed trusted context and enforces exact UTC boundaries and pin ownership", () => {
  const fresh = fixture();
  assert.equal(evaluatePreflight(Object.assign(() => null, fresh), pinned(fresh), env).allowed, false);
  assert.equal(evaluatePreflight(fresh, { ...pinned(fresh), nowUtc: Symbol() as unknown as string }, env).gates[0].passed, false);
  const invalidNow = evaluatePreflight(fresh, { ...pinned(fresh), nowUtc: "invalid" }, env);
  assert.equal(invalidNow.gates[0].passed, false);
  assert.equal(invalidNow.gates[7].passed, false);
  const boundary = fixture();
  boundary.presence.observedAt = "2026-12-04T13:55:00.000Z";
  assert.equal(evaluatePreflight(boundary, pinned(boundary), env).allowed, true);
  const upper = fixture();
  upper.bounds.timeoutMs = 30_000;
  assert.equal(evaluatePreflight(upper, pinned(upper), env).allowed, true);
  const offset = fixture();
  offset.presence.observedAt = "2026-12-04T09:00:00-05:00";
  assert.equal(evaluatePreflight(offset, pinned(offset), env).gates[0].passed, false);
  const coerced = { ...fresh, doctrine: { ...fresh.doctrine, baseline: [sha] } };
  assert.equal(evaluatePreflight(coerced, pinned(coerced as unknown as ReturnType<typeof fixture>), env).gates[2].passed, false);
  const malformedReviewer = Object.defineProperty({}, "trim", { value: () => "reviewer" });
  const reviewer = { ...fresh, validation: { ...fresh.validation, reviewer: malformedReviewer } };
  assert.equal(evaluatePreflight(reviewer, pinned(reviewer as unknown as ReturnType<typeof fixture>), env).gates[3].passed, false);

  const openArray = Object.assign([], fresh);
  assert.equal(evaluatePreflight(openArray, pinned(fresh), env).allowed, false);
  const inherited = { ...pinned(fresh), pinnedEvidence: Object.create(pinned(fresh).pinnedEvidence) };
  assert.equal(evaluatePreflight(fresh, inherited, env).gates.every(gate => !gate.passed), true);
  const brokenAudit = { ...fresh, audit: { sink: "LOCAL_FIXTURE", expectReceipts: true, recordAuthority: false, extra: "x" } };
  const auditTrust = { ...pinned(brokenAudit as unknown as ReturnType<typeof fixture>), routeId: undefined as unknown as string };
  assert.equal(evaluatePreflight(brokenAudit, auditTrust, env).gates[9].passed, false);

  for (const field of ["routeId", "repository", "program", "lane", "base"] as const) {
    const input = { ...fresh, scope: { ...fresh.scope, [field]: "" } };
    assert.equal(evaluatePreflight(input, { ...pinned(input), [field]: "" }, env).gates[1].passed, false, field);
  }
  const noPresence = { ...fresh, presence: { ...fresh.presence, operator: "" } };
  assert.equal(evaluatePreflight(noPresence, { ...pinned(noPresence), operator: "" }, env).gates[0].passed, false);
  const noConfirmation = { ...fresh, confirmation: { ...fresh.confirmation, id: "" } };
  assert.equal(evaluatePreflight(noConfirmation, { ...pinned(noConfirmation), confirmationId: "" }, env).gates[7].passed, false);
});

test("mock seat ignores empty provider environment slots", () => {
  const result = mockSeatEnvironment({ OPENAI_API_KEY: "", COHERE_TOKEN: undefined }, join(tmpdir(), "fixture-home"));
  assert.equal(result.OPENAI_API_KEY, undefined);
  assert.equal(result.COHERE_TOKEN, undefined);
});


test("mock seat validates the envelope type, required keys and non-coercible output fields", () => {
  const valid = { seat: "verifier", verdict: "VERIFIED", head: base, evidenceSha256: sha };
  for (const value of [null, 123, Object.assign([], valid)])
    assert.throws(() => readMockSeatOutput(value, "verifier", base), /Malformed mock seat output/);
  const { head: _head, ...rest } = valid;
  void _head;
  assert.throws(() => readMockSeatOutput({ ...rest, extra: "replacement" }, "verifier", base), /Unexpected mock seat output fields/);
  assert.throws(() => readMockSeatOutput({ ...valid, head: "bad" }, "verifier", "bad"), /Unbound/);
  const arrayHead = [base];
  assert.throws(() => readMockSeatOutput({ ...valid, head: arrayHead }, "verifier", arrayHead as unknown as string), /Unbound/);
  assert.throws(() => readMockSeatOutput({ ...valid, evidenceSha256: [sha] }, "verifier", base), /Unbound/);
});

test("mock seat includes SystemRoot only when supplied on Windows", () => {
  const home = join(tmpdir(), "b2-env");
  assert.equal(Object.hasOwn(mockSeatEnvironment({}, home), "SystemRoot"), false);
  const original = Object.getOwnPropertyDescriptor(process, "platform")!;
  for (const platform of ["win32", "linux"]) {
    Object.defineProperty(process, "platform", { ...original, value: platform });
    try {
      const result = mockSeatEnvironment({ SystemRoot: "fixture" }, home);
      assert.equal(result.SystemRoot, platform === "win32" ? "fixture" : undefined);
    } finally { Object.defineProperty(process, "platform", original); }
  }
});


test("B2 rework: uncanonicalizable JSON plan evidence fails SYN-GATE-007 closed", t => {
  const root = mkdtempSync(join(tmpdir(), "jai-b2-corrupt-plan-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const plan = join(root, "plan.json");
  const valid = fixture();
  const trusted = pinned(valid);
  const boundsPin = pinPreflightEvidence({ ...valid.bounds, timeoutMs: 6000 });
  assert.notEqual(boundsPin, trusted.pinnedEvidence.bounds);
  const expected = { ...trusted, pinnedEvidence: { ...trusted.pinnedEvidence, bounds: boundsPin } };

  for (const [field, jsonValue, parsed] of [
    ["timeoutMs", "1e400", Infinity],
    ["rollback", '"\\ud800"', "\ud800"],
  ] as const) {
    const raw = JSON.stringify({ request: { evidence: valid } });
    const original = JSON.stringify(valid.bounds[field]);
    const from = JSON.stringify(field) + ":" + original;
    const changed = raw.replace(from, JSON.stringify(field) + ":" + jsonValue);
    assert.notEqual(changed, raw);
    writeFileSync(plan, changed);
    const { request: { evidence } } = JSON.parse(fs.readFileSync(plan, "utf8"));
    assert.equal(evidence.bounds[field], parsed);
    assert.throws(() => pinPreflightEvidence(evidence.bounds));
    const result = evaluatePreflight(evidence, expected, env);
    assert.equal(result.allowed, false);
    assert.deepEqual(result.gates.filter(gate => !gate.passed).map(gate => gate.id), ["SYN-GATE-007"]);
  }
});

test("B2 rework: a directory plan is rejected by the exact regular-file guard", t => {
  const root = mkdtempSync(join(tmpdir(), "jai-b2-plan-dir-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "plan.json"));
  assert.throws(() => runPinnedPlan(root, sha), { message: "Expected a bounded, regular fixture plan" });
});

if (process.platform !== "win32") test("B2 rework: a POSIX FIFO plan is rejected before any read", t => {
  const root = mkdtempSync(join(tmpdir(), "jai-b2-plan-fifo-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const plan = join(root, "plan.json");
  execFileSync("mkfifo", [plan]);
  const fifo = fs.realpathSync(plan);
  const originalRead = fs.readFileSync;
  const read = t.mock.method(fs, "readFileSync", (...args: Parameters<typeof originalRead>) => {
    // Opening the FIFO would block a mutation run. Fail immediately if the guard lets it through.
    if (args[0] === fifo) throw new Error("FIFO reached readFileSync");
    return originalRead(...args);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => runPinnedPlan(root, sha), { message: "Expected a bounded, regular fixture plan" });
  } finally {
    read.mock.restore();
    syncBuiltinESMExports();
  }
});
