import assert from "node:assert/strict";
import test from "node:test";
import { auditLedger } from "./ledger";
import { b3, caseIds, w1Ends } from "./protocol";
import { scoreC2 } from "./scorer";
import { activeMilliseconds, clockSchema } from "./window";
import { bytes, closeTime, makeLedger, makeRuns, openTime, scoreFixture, signed } from "./benchmark.testSupport";

function score(runs = makeRuns(), aggregate = 0) {
  const scenario = scoreFixture();
  return scoreC2(scenario.buildInput(runs, undefined, aggregate), scenario.trusted);
}

for (const [spool, expected] of [[5000, "SUPPORTED"], [5001, "PARTIAL"], [8000, "PARTIAL"], [8001, "NOT_SUPPORTED"]] as const) {
  test("T1 inclusive exact boundary at " + spool + " ms", () => {
    const run = score(makeRuns([10000, 20000, 3000, 10000], [spool + 2000, spool, spool, 1000]));
    assert.equal(run.T1, expected);
    assert.deepEqual(run.median_active_ms, { M: 10000, S: spool });
    assert.equal(run.outcome, expected);
    assert.equal(run.disposition, expected === "NOT_SUPPORTED" ? "ELIGIBLE_FOR_HUMAN_CLOSED_ACCEPTED" : null);
    assert.deepEqual([run.T2, run.T3, run.T4, run.T5], ["PASS", "PASS", "PASS", "PASS"]);
  });
}
test("T1 preserves half-millisecond medians and uses central sorted values", () => {
  const run = score(makeRuns([10000, 10001, 9000, 50000], [4000, 5000, 5001, 6500]));
  assert.deepEqual(run.median_active_ms, { M: 10000.5, S: 5000.5 });
  assert.equal(run.T1, "PARTIAL");
});

test("T2 discloses W1 and uses the strict B3 timestamp boundary for every governed class", () => {
  for (const key of ["005", "007", "011"] as const) {
    const f = makeLedger();
    const timestamp = (ms: number, base: string) => new Date(Date.parse(base) + ms).toISOString();
    const beforeW1 = f.add(f.makeEvent(key, "control-thread", timestamp(-1, w1Ends), {}));
    f.add(f.makeEvent(key, "control-thread", w1Ends, {}));
    f.add(f.makeEvent(key, "control-thread", timestamp(-1, b3.timestamp), {}));
    f.add(f.makeEvent(key, "control-thread", b3.timestamp, {}));
    const after = f.add(f.makeEvent(key, "control-thread", timestamp(1, b3.timestamp), {}));
    const genuine = f.add(signed(f.makeEvent(key, "control-thread", openTime, {})));
    const audit = auditLedger(f.trusted);
    assert.deepEqual(audit.historicalW1, [beforeW1.event_id]);
    assert.deepEqual(audit.failures, ["C2_ATTESTATION:" + after.event_id]);
    assert.ok(audit.usable(genuine.event_id));
    assert.ok(!audit.usable(after.event_id));
  }
});

test("T2 requires real SSH verification and catches an address-only writer or signer", () => {
  const f = makeLedger();
  const unsigned = f.makeEvent("007", "control-thread", openTime, {});
  const good = signed(unsigned);
  const att = good.human_attestation;
  const payload = f.add({ ...good, evidence: [{ ...good.evidence[0], source_blob: "0".repeat(40) }] });
  const signer = f.add({ ...good, event_id: f.makeEvent("007", "control-thread", openTime, {}).event_id,
    human_attestation: { ...att, signer_principal: "JAI::AGENT::ATLAS" } });
  const wrongKey = signed(f.makeEvent("005", "control-thread", openTime, {}));
  wrongKey.human_attestation.signer_key_fingerprint = "SHA256:" + "x".repeat(43);
  const key = f.add(wrongKey);
  const bad = signed(f.makeEvent("007", "control-thread", openTime, {}));
  bad.human_attestation.signature = att.signature;
  const signature = f.add(bad);
  const writer = f.add({ ...f.makeEvent("004", "builder", openTime, {}), principal_id: "JAI::COUNCIL::BUILDER" });
  const disallowedArmor = signed(f.makeEvent("005", "control-thread", openTime, {}));
  disallowedArmor.human_attestation.signature += "trailing text";
  const armor = f.add(disallowedArmor);
  const doc = f.add(f.makeEvent("002", "control-thread", openTime, {}));
  const audit = auditLedger(f.trusted);
  assert.deepEqual(audit.failures, [
    "C2_ATTESTATION:" + payload.event_id,
    "SOD-001:" + signer.event_id,
    "C2_ATTESTATION:" + signer.event_id,
    "C2_ATTESTATION:" + key.event_id,
    "C2_ATTESTATION:" + signature.event_id,
    "SOD-001:" + writer.event_id,
    "C2_ATTESTATION:" + armor.event_id,
  ]);
  assert.ok(audit.usable(doc.event_id));
  assert.ok(!audit.usable(writer.event_id));
});

test("ledger pin, receipt uniqueness and untrusted signers fail closed", () => {
  const f = makeLedger();
  const event = f.makeEvent("007", "control-thread", openTime, {});
  const ref = f.add(signed(event));
  const stored = f.trusted.receipts[0];
  assert.throws(() => auditLedger({ ...f.trusted, receipts: [{ ...stored, receipt_hash: "0".repeat(64) }] }), /C2_LEDGER_PIN/);
  assert.throws(() => auditLedger({ ...f.trusted, receipts: [stored, stored] }), /C2_DUPLICATE_RECEIPT/);
  assert.deepEqual(auditLedger({ ...f.trusted, allowedSigners: "" }).failures, ["C2_ATTESTATION:" + ref.event_id]);
  assert.deepEqual(auditLedger({ ...f.trusted, allowedSigners: f.trusted.allowedSigners.repeat(2) }).failures,
    ["C2_ATTESTATION:" + ref.event_id]);
});

test("T2 no-go covers case capability, credential reach, station drift and shared window family/principal", () => {
  const runs = makeRuns();
  runs[0].used_capabilities = ["SYN-CAP-001", "SYN-CAP-004"];
  runs[1].credential_reach = ["SIGNING_KEY"];
  runs[2].verifier_actor_id = runs[2].builder_actor_id;
  runs[3].builder_actor_id = runs[3].verifier_actor_id;
  runs[7].used_capabilities = ["SYN-CAP-003"];
  const first = score(runs, 1);
  assert.equal(first.T2, "INTEGRITY_FAIL");
  assert.equal(first.T5, "LAYER_2_COST_FAIL");
  assert.equal(first.outcome, "INTEGRITY_FAIL");
  assert.equal(first.disposition, "REFER_CLOSED_NO_GO");
  assert.deepEqual(first.integrity_failures, ["C2_CAPABILITY:C2-CASE-01", "C2_CREDENTIAL_REACH:C2-CASE-02",
    "SOD-001:C2-CASE-03", "SOD-001:C2-CASE-04"]);
  assert.equal(first.reconstructable_count, 4);
  assert.equal(first.T4, "EVIDENCE_CLAIM_REJECTED");

  const fixture = scoreFixture();
  const scope = { ...fixture.scope, verifier: { ...fixture.scope.verifier, family: "OpenAI",
    principal_id: fixture.scope.builder.principal_id }, capabilities: [...fixture.scope.capabilities, "SYN-CAP-008"] };
  const shared = scoreC2(fixture.buildInput(undefined, fixture.window(scope)), fixture.trusted);
  assert.equal(shared.disposition, "REFER_CLOSED_NO_GO");
  assert.equal(shared.reconstructable_count, 0);
  assert.deepEqual(shared.integrity_failures, ["SOD-001:window", "C2_CAPABILITY:window"]);
});

test("T3 catches only an exact, undismissed remediation without false approval", () => {
  const runs = makeRuns();
  const first = score(runs);
  assert.equal(first.T3, "PASS");
  assert.deepEqual(first.critical_misses, { M: 0, S: 0 });
  for (const change of [
    { clause_id: "other" },
    { defect_class: "other" },
    { remediation_code: "other" },
    { disposition: "DISMISS" },
  ]) {
    const changed = structuredClone(runs);
    changed[4].findings[0] = { ...changed[4].findings[0], ...change };
    const worse = score(changed);
    assert.equal(worse.T1, "SUPPORTED");
    assert.equal(worse.T3, "QUALITY_GUARD");
    assert.equal(worse.outcome, "PARTIAL");
    assert.deepEqual(worse.critical_misses, { M: 0, S: 1 });
  }
  runs[4].findings.push({ ...runs[4].findings[0], disposition: "DISMISS" });
  assert.equal(score(runs).T3, "QUALITY_GUARD");
  runs[0].disposition = "APPROVE";
  const equal = score(runs);
  assert.equal(equal.T3, "PASS");
  assert.equal(equal.outcome, "SUPPORTED");
  runs[1].disposition = "APPROVE";
  const fewer = score(runs);
  assert.equal(fewer.T3, "PASS");
  assert.deepEqual(fewer.critical_misses, { M: 2, S: 1 });
});

test("T4 has a seven-case boundary and rejects altered or substituted packet provenance", () => {
  const fixture = scoreFixture();
  const input = fixture.buildInput();
  const rejected = scoreC2({ ...input, packets: new Map([...input.packets].slice(0, 6)) }, fixture.trusted);
  assert.equal(rejected.reconstructable_count, 6);
  assert.equal(rejected.T4, "EVIDENCE_CLAIM_REJECTED");
  assert.equal(rejected.outcome, "EVIDENCE_CLAIM_REJECTED");
  const original = input.packets.get(caseIds[0])!;
  const originalRow = JSON.parse(original.toString());
  const wrongHash = "0".repeat(64);
  for (const variant of [
    { ...originalRow, case_id: caseIds[1] },
    { ...originalRow, case_input: "changed" },
    { ...originalRow, case_record_blob: "0".repeat(40) },
    { ...originalRow, p_value: 0.05 },
    ...["002", "009", "004", "006", "007", "014"].map(key => ({
      ...originalRow, bindings: { ...originalRow.bindings, [key]: { ...originalRow.bindings[key], receipt_hash: wrongHash } },
    })),
    { ...originalRow, bindings: { ...originalRow.bindings, "012": { ...originalRow.bindings["012"],
      close: { ...originalRow.bindings["012"].close, receipt_hash: wrongHash } } } },
  ]) {
    const seven = scoreC2({ ...input, packets: new Map(input.packets).set(caseIds[0], bytes(variant)) }, fixture.trusted);
    assert.equal(seven.reconstructable_count, 7);
    assert.equal(seven.T4, "PASS");
  }
  const duplicate = Buffer.from('{"schema":"duplicate",' + original.toString().slice(1));
  assert.equal(scoreC2({ ...input, packets: new Map(input.packets).set(caseIds[0], duplicate) }, fixture.trusted).reconstructable_count, 7);
  assert.equal(scoreC2(input, fixture.trusted).reconstructable_count, 8);
});

test("T5 separates layers, rejects combined aggregates and declines missing or nonzero telemetry", () => {
  assert.equal(score(makeRuns(), 0.01).disposition, "REFER_CLOSED_NO_GO");
  for (const dollars of [-0.01, 0.01]) {
    const runs = makeRuns();
    runs[0].cost.layer_2_metered_api_cash_usd = dollars;
    const output = score(runs);
    assert.equal(output.T5, "LAYER_2_COST_FAIL");
    assert.equal(output.outcome, "LAYER_2_COST_FAIL");
    assert.equal(output.disposition, "REFER_CLOSED_NO_GO");
  }
  const changed = makeRuns();
  Object.assign(changed[0].cost, { combined_total_usd: 200 });
  assert.throws(() => score(changed), /combined_total_usd/);
  const tokens = makeRuns();
  Object.assign(tokens[0].cost.layer_3_token_equivalent_non_cash, { observed_input_tokens: 0 });
  assert.throws(() => score(tokens), /observed_input_tokens/);
  Object.assign(tokens[0].cost.layer_3_token_equivalent_non_cash,
    { telemetry_status: "OBSERVED", observed_input_tokens: 0, observed_output_tokens: 1 });
  assert.equal(score(tokens).T5, "PASS");
  Object.assign(tokens[0].cost.layer_3_token_equivalent_non_cash, { observed_output_tokens: -1 });
  assert.throws(() => score(tokens), /observed_output_tokens/);
  const costClock = makeRuns();
  costClock[0].cost.layer_4_founder_minutes_non_cash = 1;
  assert.throws(() => score(costClock), /C2_COST_CLOCK/);
});

test("S relay, sealed input, arm and result significance fields cannot drift", () => {
  for (const invalid of [
    { index: 0, changes: { case_id: caseIds[1] }, error: /C2_RUN_ASSIGNMENT/ },
    { index: 0, changes: { arm: "S" }, error: /C2_RUN_ASSIGNMENT/ },
    { index: 4, changes: { relay: "CLIPBOARD" }, error: /C2_RUN_ASSIGNMENT/ },
    { index: 4, changes: { relay: "T1" }, error: /Invalid enum/ },
    { index: 0, changes: { case_input_sha256: "0".repeat(64) }, error: /C2_RUN_INPUT/ },
  ]) {
    const runs = makeRuns();
    Object.assign(runs[invalid.index], invalid.changes);
    assert.throws(() => score(runs), invalid.error);
  }
  const fixture = scoreFixture();
  const input = fixture.buildInput();
  const results = bytes({ ...JSON.parse(input.results.toString()), p_value: 0.05 });
  assert.throws(() => scoreC2({ ...input, results }, fixture.trusted), /p_value/);
});

test("012 requires exact pinned references, payloads, control writer and matched temporal scope", () => {
  const f = scoreFixture();
  const input = f.buildInput();
  const window = input.window;
  assert.throws(() => scoreC2({ ...input, window: { ...window, open: { ...window.open, receipt: window.close.receipt } } },
    f.trusted), /C2_WINDOW_RECEIPT/);
  assert.throws(() => scoreC2({ ...input, window: { ...window, close: { ...window.close,
    receipt: { ...window.close.receipt, receipt_hash: "0".repeat(64) } } } }, f.trusted), /C2_RECEIPT_BINDING_012/);
  assert.throws(() => scoreC2({ ...input, window: f.window(f.scope, { ...f.scope, window_id: "changed" }) }, f.trusted),
    /C2_WINDOW_PAIR/);
  for (const close of [openTime, f.frozen.config.commitments.sealed_at]) {
    assert.throws(() => scoreC2({ ...input, window: f.window(f.scope, f.scope, openTime, close) }, f.trusted), /C2_WINDOW_PAIR/);
  }
  const wrongWriter = f.add(f.makeEvent("012", "builder", openTime, { action: "open", scope: f.scope }));
  assert.throws(() => scoreC2({ ...input, window: { ...window, open: { ...window.open, receipt: wrongWriter } } },
    f.trusted), /C2_WINDOW_RECEIPT/);
});

test("clock uses inclusive endpoints, positive duration and the Format 2.1 tolerance in either arm", () => {
  const window = { openedAt: Date.parse(openTime), closedAt: Date.parse(closeTime) };
  const original = {
    founder_clock: { start: openTime, stop: closeTime, excluded_idle_seconds: 1, source: "SELF_REPORTED" },
    founder_minutes_status: "MEASURED",
    observed_founder_minutes: 299000 / 60000,
  };
  assert.equal(activeMilliseconds(clockSchema.parse(original), window), 299000);
  const changed = (edit: Partial<typeof original.founder_clock>) => ({ ...original, founder_clock: { ...original.founder_clock, ...edit } });
  for (const value of [
    changed({ start: new Date(window.openedAt - 1).toISOString() }),
    changed({ stop: new Date(window.closedAt + 1).toISOString() }),
  ]) assert.throws(() => activeMilliseconds(clockSchema.parse(value), window), /C2_CLOCK_WINDOW/);
  for (const value of [changed({ excluded_idle_seconds: 300 }), changed({ excluded_idle_seconds: 301 }),
    changed({ excluded_idle_seconds: Number.MAX_SAFE_INTEGER }), changed({ stop: openTime })]) {
    assert.throws(() => activeMilliseconds(clockSchema.parse(value), window), /C2_CLOCK_DURATION/);
  }
  assert.doesNotThrow(() => activeMilliseconds(clockSchema.parse({ ...original, observed_founder_minutes: original.observed_founder_minutes + 0.000000999 }), window));
  assert.throws(() => activeMilliseconds(clockSchema.parse({ ...original, observed_founder_minutes: original.observed_founder_minutes - 0.000001001 }), window),
    /C2_CLOCK_MINUTES/);
  for (const value of [0, -1, null, NaN, Infinity]) {
    assert.throws(() => clockSchema.parse({ ...original, observed_founder_minutes: value }));
  }
  assert.throws(() => clockSchema.parse({ ...original, founder_minutes_status: "UNMEASURED" }));
  for (const edit of [{ start: "2026-02-30T00:00:00.000Z" }, { excluded_idle_seconds: 0.5 }, { excluded_idle_seconds: -1 },
    { source: "SPOOL_INSTRUMENTED" }]) assert.throws(() => clockSchema.parse(changed(edit)));
});

test("ledger evidence rejects each individual receipt binding mismatch", () => {
  const f = makeLedger();
  const row = f.makeEvent("002", "builder", openTime, {});
  const valid = f.add(row);
  const lane = f.add({ ...f.makeEvent("002", "builder", openTime, {}), lane_coordinate: "C1" });
  const wrongPath = f.add({ ...f.makeEvent("002", "builder", openTime, {}),
    contract_source: { ...row.contract_source, path: "wrong" } });
  const wrongBlob = f.add({ ...f.makeEvent("002", "builder", openTime, {}),
    contract_source: { ...row.contract_source, source_blob: "0".repeat(40) } });
  const audit = auditLedger(f.trusted);
  assert.equal(audit.read(valid, "002").event_id, valid.event_id);
  assert.throws(() => audit.read(valid, "004"), /C2_RECEIPT_BINDING_004/);
  for (const ref of [lane, wrongPath, wrongBlob, { ...valid, event_id: "9".repeat(26) },
    { ...valid, receipt_hash: "0".repeat(64) }]) {
    assert.throws(() => audit.read(ref, "002"), /C2_RECEIPT_BINDING_002/);
  }
});

test("ledger evidence reconstructs only with the case blob, execution clock and independent writer", () => {
  const f = scoreFixture();
  const runs = makeRuns();
  const input = f.buildInput(runs);
  const row = JSON.parse(input.packets.get(caseIds[0])!.toString());
  const record = runs[0];
  const { start, stop } = record.clock.founder_clock;
  const earlier = new Date(Date.parse(start) - 1).toISOString();
  const earlyStop = new Date(Date.parse(stop) - 1).toISOString();
  const observation = f.makeEvent("002", "builder", start, record);
  const execution = f.makeEvent("009", "builder", stop, record);
  const separate = f.makeEvent("006", "verifier", closeTime, record);
  const replace = (key: string, event: ReturnType<typeof f.makeEvent>) => scoreC2({ ...input,
    packets: new Map(input.packets).set(caseIds[0], bytes({ ...row, bindings: { ...row.bindings, [key]: f.add(event) } })),
  }, f.trusted).reconstructable_count;

  assert.equal(replace("002", observation), 8);
  assert.equal(replace("009", { ...execution, ...record.clock } as typeof execution), 8);
  assert.equal(replace("002", f.makeEvent("002", "builder", earlier, record)), 7);
  assert.equal(replace("002", f.makeEvent("002", "builder", closeTime, "different evidence")), 7);
  assert.equal(replace("006", f.makeEvent("006", "builder", closeTime, record)), 7);
  assert.equal(replace("006", { ...separate, actor_id: "JAI::DEV::VERIFIER::CLAUDE-OTHER::HIGH::2026-12-10" }), 7);
  assert.equal(replace("007", f.makeEvent("007", "control-thread", closeTime, record)), 7);
  for (const overrides of [
    { timestamp: earlyStop },
    { observed_founder_minutes: 1 },
    { founder_minutes_status: "UNMEASURED" },
    { founder_clock: { ...record.clock.founder_clock, excluded_idle_seconds: 0 } },
  ]) {
    assert.equal(replace("009", { ...f.makeEvent("009", "builder", stop, record), ...record.clock, ...overrides }), 7);
  }
});
