import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { canonicalJson, ledgerEventPath, receiptHash } from "../../../../scripts/validate-package-format-2.mjs";
import {
  B5BarrierError, b5ContractBlob, b5ContractPath, b5FounderClockStart,
  verifyB5Consumption, verifyB5Snapshot, type B5FounderDelta, type B5Snapshot,
} from "./b5-consumption-barrier";

const base = "1fdc54f160f9d1b8bf3acb443fba9ba7f2ba56bb";
const repository = fileURLToPath(new URL("../../../../../", import.meta.url));
const dependencies = ["B2", "B3", "B4"];
const options = { parentContractPath: b5ContractPath, expectedParentContractBlob: b5ContractBlob };
const git = (...args: string[]) => execFileSync("git", args, {
  cwd: repository, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
}).trim();

function ledgerInventory(path = join(repository, ".nexus", "ledger")): string[] {
  return readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1).flatMap(entry => {
    const file = join(path, entry.name);
    if (entry.isDirectory()) return ledgerInventory(file);
    const stat = statSync(file, { bigint: true });
    const digest = createHash("sha256").update(readFileSync(file)).digest("hex");
    return [file + ":" + stat.mtimeNs + ":" + digest];
  });
}

test("pinned main verifies all 23 receipts without changing ledger files, refs or index state", () => {
  const before = ledgerInventory();
  const state = () => [git("status", "--porcelain", "--untracked-files=all", "--", ".nexus/ledger"),
    git("ls-files", "--stage", "--", ".nexus/ledger"), git("for-each-ref", "--format=%(refname) %(objectname)")];
  const beforeState = state();
  try {
    const result = verifyB5Consumption(repository, base, options);
    assert.equal(result.parent_contract_blob, b5ContractBlob);
    assert.deepEqual(result.depends_on, dependencies);
    assert.equal(result.ledger_receipt_count, 23);
    assert.equal(result.ledger_stream_count, 9);
    assert.equal(result.parent_receipt_count, 0);
    assert.equal(result.ready_for_parent_receipts, true);
    assert.equal(result.parent_consumption_valid, false);
    assert.deepEqual(result.children.map(child => [child.lane_coordinate, child.lane_status,
      child.delivery.event.event_id, child.verification.event.event_id, child.acceptance.event.event_id]), [
      ["B2", "ACCEPTED", "01M7ZW69QGMYM4K1RDTR3WFVRH", "01M804XBVJWF0QTAHWSGJRF682", "01M805N458KZR7Q6EQ3A1HMHDK"],
      ["B3", "ACCEPTED", "01M8074SHR5WP5PKSEJNDDZNWC", "01M807GZMART0MB9HVBM1WYK3T", "01M807QD8817Q8MW3XRC8J14B0"],
      ["B4", "ACCEPTED", "01M80DV9T0WV6JDSAFMZXQP4Q0", "01M80E4PPDHGZ16MACRYR2N3RQ", "01M80EFZXGHFP8PE2EZ092MRAN"],
    ]);
    assert.equal(result.founder_clock.historical_child_clock_status, "HISTORICAL_UNMEASURED_CRED1");
    assert.equal(result.founder_clock.aggregate_45m_target_status, "UNEVALUABLE_HISTORICAL_UNMEASURED");
    assert.deepEqual(result.founder_clock.child_clocks.map(child => child.observed_founder_minutes), [null, null, null]);
    assert.equal(result.founder_clock.parent_receipt_observed_founder_minutes, null);
    assert.equal(result.founder_clock.parent_measured_delta, null);

    // After the test is pinned, replay the committed candidate too so a later
    // ledger PR is subject to the temporal barrier.
    const head = git("rev-parse", "HEAD");
    if (head !== base) {
      const candidate = verifyB5Consumption(repository, head, options);
      assert.ok(candidate.ready_for_parent_receipts || candidate.parent_consumption_valid);
    }
  } finally {
    assert.deepEqual(ledgerInventory(), before);
    assert.deepEqual(state(), beforeState);
  }
});

const slug = "jai-five-slot-compounded-reasoning-shadow-kernel-v0";
const identity = { corpus_id: "corpus-v1", motion_id: "motion-0248", program_code: "Q4M11Y26-P2",
  program_id: slug, program_slug: slug, package_format: 2 };
const principals = { builder: "ChatGPT / Codex", verifier: "Claude", "control-thread": "Jerry Ingram" };
const actors = { builder: "JAI::DEV::BUILDER::GPT-6.2-ASTRA::MEDIUM::2026-11-30",
  verifier: "JAI::DEV::VERIFIER::CLAUDE-OPUS::MEDIUM::2026-11-30", "control-thread": "Jerry Ingram" };
const classes = { builder: "B9-CLASS-004 / DELIVERY_RECEIPT", verifier: "B9-CLASS-006 / INDEPENDENT_VERIFICATION_RECEIPT",
  "control-thread": "B9-CLASS-007 / CONTROL_ACCEPTANCE_RECEIPT" };
const statuses = { builder: "DELIVERED", verifier: "VERIFIED", "control-thread": "ACCEPTED" };
type Role = keyof typeof principals;

function ulid(time: number, tail: string) {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let prefix = "";
  for (let i = 0; i < 10; i++) {
    prefix = alphabet[time % 32] + prefix;
    time = Math.floor(time / 32);
  }
  return prefix + tail.padStart(16, "0");
}

function fixture({ selfGrading = false }: { selfGrading?: boolean } = {}) {
  type Entry = ReturnType<B5Snapshot["list"]>[number];
  const files = new Map<string, Entry>();
  const blobs = new Map<string, Buffer>();
  function put(path: string, text: string) {
    const bytes = Buffer.from(text);
    const blob = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
    const entry = { path, mode: "100644", blob };
    files.set(path, entry);
    blobs.set(blob, bytes);
    return entry;
  }
  const contracts = new Map([...dependencies, "B5"].map(lane => {
    const path = b5ContractPath.replace("/B5/", "/" + lane + "/");
    return [lane, put(path, stringify({
      ...identity, document_kind: "lane_contract", lane_coordinate: lane,
      depends_on: lane === "B5" ? dependencies : [],
      writers: lane === "B2" && selfGrading ? { ...principals, verifier: principals.builder } : principals,
    }))];
  }));

  function receipt(lane: string, role: Role, time: number, tail = "0") {
    const contract = contracts.get(lane)!;
    const source = { path: contract.path, source_commit: base, source_blob: contract.blob };
    return { ...identity, document_kind: "ledger_event", lane_coordinate: lane, writer_role: role,
      actor_id: actors[role], principal_id: selfGrading && lane === "B2" && role === "verifier" ? principals.builder : principals[role],
      event_id: ulid(time, tail), timestamp: new Date(time).toISOString(), receipt_class: classes[role],
      lane_status: statuses[role], authority_granted: false, contract_source: source,
      evidence: [source], prev_ledger_entry_hash: null as string | null, observed_founder_minutes: 0, rework_count_delta: 0 };
  }
  const write = (event: ReturnType<typeof receipt>) => put(ledgerEventPath(event), canonicalJson(event) + "\n");
  dependencies.forEach((lane, i) => {
    write(receipt(lane, "builder", 10 * i + 1));
    write(receipt(lane, "verifier", 10 * i + 2));
    write(receipt(lane, "control-thread", 10 * i + 3));
  });
  const snapshot: B5Snapshot = {
    list: path => [...files.values()].filter(entry => entry.path === path || entry.path.startsWith(path + "/")).reverse(),
    readBlob: blob => blobs.get(blob)!,
    bindsSource: source => source.source_commit === base && files.get(source.path)?.blob === source.source_blob,
  };
  return { files, blobs, receipt, put, write, remove: (event: ReturnType<typeof receipt>) => files.delete(ledgerEventPath(event)),
    verify: (founderDelta?: B5FounderDelta) => verifyB5Snapshot(snapshot, {
      ...options, expectedParentContractBlob: contracts.get("B5")!.blob, founderDelta,
    }) };
}

function fails(run: () => unknown, code: string, subject?: string) {
  assert.throws(run, (error: unknown) => error instanceof B5BarrierError && error.code === code &&
    (subject === undefined || error.subject === subject));
}

for (const [role, time, code] of [
  ["builder", 1, "B5_MISSING_CHILD_DELIVERY"],
  ["verifier", 2, "B5_MISSING_CHILD_VERIFICATION"],
  ["control-thread", 3, "B5_MISSING_CHILD_ACCEPTANCE"],
] as const) {
  test("B2 fails closed without its " + role + " prerequisite", () => {
    const f = fixture();
    f.remove(f.receipt("B2", role, time));
    fails(f.verify, code, "B2");
  });
}

test("same-principal verification fails even with different model families", () => {
  fails(fixture({ selfGrading: true }).verify, "B5_CHILD_SOD_VIOLATION", "B2");
});

test("same-family or unrecognized model fails even with different principals", () => {
  for (const model of ["OPENAI-GPT", "UNDECLARED"]) {
    const f = fixture();
    f.write({ ...f.receipt("B2", "verifier", 2), actor_id: "JAI::DEV::VERIFIER::" + model + "::MEDIUM::2026-11-30" });
    fails(f.verify, "B5_CHILD_SOD_VIOLATION", "B2");
  }
});

test("007 requires the human principal in the frozen contract", () => {
  const f = fixture();
  f.write({ ...f.receipt("B2", "control-thread", 3), actor_id: "Other Human", principal_id: "Other Human" });
  fails(f.verify, "B5_INVALID_WRITER");
});

test("a missing child directory and a relocated stream both fail closed", () => {
  const f = fixture();
  for (const path of f.files.keys()) {
    if (path.startsWith(".nexus/ledger/") && path.includes("/B4/")) f.files.delete(path);
  }
  fails(f.verify, "B5_MISSING_CHILD_STREAM", "B4");
  const event = f.receipt("B4", "builder", 21);
  f.put(ledgerEventPath(event).replace("/B4/", "/B9/"), canonicalJson(event) + "\n");
  fails(f.verify, "B5_INVALID_STREAM");
});

test("tampered bytes fail their Git blob check", () => {
  const f = fixture();
  const event = f.receipt("B2", "builder", 1);
  const entry = f.files.get(ledgerEventPath(event))!;
  f.blobs.set(entry.blob, Buffer.from(canonicalJson({ ...event, observed_founder_minutes: 1 }) + "\n"));
  fails(f.verify, "B5_INVALID_BLOB", entry.path);
});

test("broken predecessor and tampered chained receipt hashes fail closed", () => {
  const f = fixture();
  const initial = f.receipt("B2", "control-thread", 3);
  const successor = { ...f.receipt("B2", "control-thread", 4), prev_ledger_entry_hash: "a".repeat(64) };
  f.write(successor);
  fails(f.verify, "B5_INVALID_CHAIN");
  f.write({ ...successor, prev_ledger_entry_hash: receiptHash(initial) });
  assert.equal(f.verify().ready_for_parent_receipts, true);
  f.write({ ...initial, observed_founder_minutes: 1 });
  fails(f.verify, "B5_INVALID_CHAIN");
});

test("nonmonotonic ULID and schema-invalid receipt fail closed", () => {
  const f = fixture();
  const event = f.receipt("B2", "verifier", 2);
  f.remove(event);
  const bad = { ...event, event_id: ulid(0, "0") };
  const path = ledgerEventPath(bad);
  f.put(path, canonicalJson(bad) + "\n");
  fails(f.verify, "B5_INVALID_ULID", path);
  f.put(path, canonicalJson({ ...bad, authority_granted: true }) + "\n");
  fails(f.verify, "B5_INVALID_RECEIPT", path);
});

test("latest 007 or terminal posture can prevent child acceptance", () => {
  const f = fixture();
  const initial = f.receipt("B2", "control-thread", 3);
  const followup = { ...f.receipt("B2", "control-thread", 4), lane_status: "HOLD",
    prev_ledger_entry_hash: receiptHash(initial) };
  f.write(followup);
  fails(f.verify, "B5_CHILD_NOT_ACCEPTED", "B2");
  f.write({ ...followup, receipt_class: "B9-CLASS-005 / DECISION_RECEIPT" });
  fails(f.verify, "B5_CHILD_NOT_ACCEPTED", "B2");
});

test("a terminal status observation cannot rescue a 007 recorded before delivery or verification", () => {
  const f = fixture();
  f.remove(f.receipt("B2", "control-thread", 3));
  const early = { ...f.receipt("B2", "control-thread", 0) };
  f.write(early);
  f.write({ ...f.receipt("B2", "control-thread", 4), receipt_class: "B9-CLASS-008 / REPOSITORY_INTEGRATION_RECEIPT",
    prev_ledger_entry_hash: receiptHash(early) });
  fails(f.verify, "B5_CHILD_ACCEPTANCE_ORDER", "B2");
});

test("any parent receipt before or at the time of the final child 007 fails the barrier", () => {
  for (const time of [22, 23]) {
    const f = fixture();
    f.write(f.receipt("B5", "verifier", time, "1"));
    f.write(f.receipt("B5", "control-thread", 25));
    fails(f.verify, "B5_PREMATURE_PARENT_CONSUMPTION", "B4 / " + ulid(time, "1"));
  }
});

test("a later parent receipt still fails when even one child lacks acceptance", () => {
  const f = fixture();
  f.remove(f.receipt("B4", "control-thread", 23));
  f.write(f.receipt("B5", "verifier", 24));
  fails(f.verify, "B5_PREMATURE_PARENT_CONSUMPTION", "B4");
});

test("a later parent receipt fails when a child's acceptance chain is invalid", () => {
  const f = fixture();
  f.write({ ...f.receipt("B4", "control-thread", 23), prev_ledger_entry_hash: "a".repeat(64) });
  f.write(f.receipt("B5", "verifier", 24));
  assert.throws(f.verify, (error: unknown) => error instanceof B5BarrierError &&
    error.code === "B5_PREMATURE_PARENT_CONSUMPTION" && error.subject === "B4" &&
    error.cause instanceof B5BarrierError && error.cause.code === "B5_INVALID_CHAIN");
});

test("parent 006 and 007 strictly after every child acceptance are valid", () => {
  const f = fixture();
  f.write(f.receipt("B5", "verifier", 24));
  f.write({ ...f.receipt("B5", "control-thread", 25), observed_founder_minutes: 10 });
  const result = f.verify();
  assert.equal(result.parent_consumption_valid, true);
  assert.equal(result.ready_for_parent_receipts, false);
  assert.equal(result.parent_receipt_count, 2);
  assert.equal(result.founder_clock.parent_receipt_observed_founder_minutes, 10);
});

const declaredWindow = { started_at: b5FounderClockStart, completed_at: "2026-11-30T07:18:00Z",
  excluded_idle_minutes: 3, observed_active_founder_minutes: 17 };

test("a measured B5 delta does not replace historical CRED-1 placeholders", () => {
  const { founder_clock: clock } = fixture().verify(declaredWindow);
  assert.deepEqual(clock.parent_measured_delta, { ...declaredWindow, elapsed_minutes: 20 });
  assert.equal(clock.aggregate_45m_target_status, "UNEVALUABLE_HISTORICAL_UNMEASURED");
});

test("clock deltas with negative, non-finite, reversed or inconsistent values fail closed", () => {
  const f = fixture();
  for (const changes of [{ excluded_idle_minutes: -1 }, { excluded_idle_minutes: NaN },
    { completed_at: "2026-11-30T06:57:00Z" }, { completed_at: "2026-11-31T07:18:00Z" },
    { observed_active_founder_minutes: -1 }, { observed_active_founder_minutes: Infinity },
    { observed_active_founder_minutes: 18 }]) {
    fails(() => f.verify({ ...declaredWindow, ...changes }), "B5_INVALID_CLOCK_DELTA");
  }
});
