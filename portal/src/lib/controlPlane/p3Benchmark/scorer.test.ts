import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, fstatSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { ZodError } from "zod";
import { readWriterRegistryAt, receiptHash } from "../../../../scripts/validate-package-format-2.mjs";
import { auditLedger, evidenceBlob, receiptClasses, validWriter } from "./ledger";
import { b3, base, caseIds, identity, w1Ends } from "./protocol";
import { scoreC2 } from "./scorer";
import { activeMilliseconds, checkPreRunOpening, clockSchema } from "./window";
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
  const extraFields = signed(f.makeEvent("005", "control-thread", openTime, {}));
  const extended = f.add({ ...extraFields, human_attestation: { ...extraFields.human_attestation, extra: 1 } });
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
    "C2_ATTESTATION:" + extended.event_id,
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
  assert.ok(shared.cases.every(row => row.reconstructable === false));
  assert.deepEqual(shared.integrity_failures, ["SOD-001:window", "C2_CAPABILITY:window"]);

  for (const defect of ["family", "capability"] as const) {
    const f = scoreFixture();
    const changed = defect === "family" ? { ...f.scope, verifier: { ...f.scope.verifier, family: "OpenAI" } } :
      { ...f.scope, capabilities: [...f.scope.capabilities, "SYN-CAP-004"] };
    const report = scoreC2(f.buildInput(undefined, f.window(changed)), f.trusted);
    assert.equal(report.T2, "INTEGRITY_FAIL");
    assert.equal(report.disposition, "REFER_CLOSED_NO_GO");
    assert.equal(report.reconstructable_count, 0);
  }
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
    { ...originalRow, bindings: { ...originalRow.bindings, extra: originalRow.bindings["002"] } },
    { ...originalRow, bindings: { ...originalRow.bindings, "002": { ...originalRow.bindings["002"], extra: 1 } } },
    ...["002", "009", "004", "006", "007", "014"].map(key => ({
      ...originalRow, bindings: { ...originalRow.bindings, [key]: { ...originalRow.bindings[key], receipt_hash: wrongHash } },
    })),
    { ...originalRow, bindings: { ...originalRow.bindings, "012": { ...originalRow.bindings["012"],
      close: { ...originalRow.bindings["012"].close, receipt_hash: wrongHash } } } },
  ]) {
    const seven = scoreC2({ ...input, packets: new Map(input.packets).set(caseIds[0], bytes(variant)) }, fixture.trusted);
    assert.equal(seven.reconstructable_count, 7);
    assert.equal(seven.cases[0].reconstructable, false);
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
  const oneMillisecond = {
    founder_clock: { ...original.founder_clock, stop: new Date(window.openedAt + 1).toISOString(), excluded_idle_seconds: 0 },
    founder_minutes_status: original.founder_minutes_status, observed_founder_minutes: 1 / 60000,
  };
  assert.equal(activeMilliseconds(clockSchema.parse(oneMillisecond), window), 1);
  const changed = (edit: Partial<typeof original.founder_clock>) => ({ ...original, founder_clock: { ...original.founder_clock, ...edit } });
  const fractional = { ...clockSchema.parse(original), observed_founder_minutes: 299999.5 / 60000 };
  fractional.founder_clock.excluded_idle_seconds = 0.0005;
  assert.throws(() => activeMilliseconds(fractional, window), /C2_CLOCK_DURATION/u);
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
    { excluded_idle_seconds: Number.MAX_SAFE_INTEGER + 1 },
    { source: "SPOOL_INSTRUMENTED" }]) assert.throws(() => clockSchema.parse(changed(edit)));
});

test("scoring refuses over- and understated founder minutes outside the tolerance in both arms", () => {
  const f = scoreFixture();
  const runs = makeRuns();
  const input = f.buildInput(runs);
  assert.equal(scoreC2(input, f.trusted).outcome, "SUPPORTED");
  for (const index of [0, 4]) {
    const run = runs[index];
    for (const offset of [0.000001001, 0.000002, 5, -0.000002]) {
      const minutes = run.clock.observed_founder_minutes + offset;
      const results = bytes({
        runs: runs.with(index, {
          ...run,
          clock: { ...run.clock, observed_founder_minutes: minutes },
          cost: { ...run.cost, layer_4_founder_minutes_non_cash: minutes },
        }),
        aggregate_layer_2_metered_api_cash_usd: 0,
      });
      assert.throws(() => scoreC2({ ...input, results }, f.trusted), { message: "C2_CLOCK_MINUTES" },
        run.arm + " with a " + offset + " minute discrepancy");
    }
  }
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
  f.trusted.registry.set("Other Verifier", { ...f.trusted.registry.get(separate.principal_id) });
  assert.equal(replace("006", { ...f.makeEvent("006", "verifier", closeTime, record), principal_id: "Other Verifier" }), 7);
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

test("SSH tooling failures abort the audit, opening check and scorer", () => {
  const f = scoreFixture();
  const input = f.buildInput();
  const path = process.env.PATH;
  const folder = mkdtempSync("/tmp/jai-c2-ssh-tool-test-");
  const unsigned = makeLedger();
  const missing = unsigned.add(unsigned.makeEvent("011", "control-thread", closeTime, {}));
  const check = () => {
    assert.throws(() => auditLedger(f.trusted), /^Error: C2_SSH_KEYGEN_UNAVAILABLE$/u);
    assert.throws(() => scoreC2(input, f.trusted), /^Error: C2_SSH_KEYGEN_UNAVAILABLE$/u);
    assert.throws(() => checkPreRunOpening(input.seal, input.markdown, input.reveal, input.window.open, f.trusted),
      /^Error: C2_SSH_KEYGEN_UNAVAILABLE$/u);
  };
  try {
    process.env.PATH = folder;
    assert.deepEqual(auditLedger(unsigned.trusted).failures, ["C2_ATTESTATION:" + missing.event_id]);
    check();
    const fake = join(folder, "ssh-keygen");
    writeFileSync(fake, '#!/bin/sh\necho "unknown option -- Y" >&2\nexit 1\n', { mode: 0o700 });
    check();
    const capabilities = '#!/bin/sh\ncase "$1:$2" in\n  -[?]:) echo "-Y sign -Y verify" >&2; exit 1;;\n' +
      '  -Y:jai-capability-probe) echo "Unsupported operation for -Y" >&2; exit 1;;\n';
    writeFileSync(fake, capabilities + '  -Y:verify) IFS= read -r payload || :; exit 2;;\nesac\nexit 2\n');
    assert.equal(auditLedger(f.trusted).failures.length, 8);
    for (const changed of [
      capabilities.replace("-Y sign -Y verify", "-Y sign"),
      capabilities.replace("-Y sign -Y verify", "-Y verify"),
      capabilities.replace("Unsupported operation for -Y", "unknown option -- Y"),
      capabilities + '  -Y:verify) IFS= read -r payload || :; kill -TERM "$$";;\n',
    ]) {
      writeFileSync(fake, changed + 'esac\nexit 2\n');
      check();
    }
  } finally {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
    rmSync(folder, { recursive: true, force: true });
  }
});

test("allowed signers accept Format 2.1 whitespace and comments", () => {
  const f = makeLedger();
  const accepted = f.add(signed(f.makeEvent("007", "control-thread", openTime, {})));
  const audit = auditLedger({ ...f.trusted, allowedSigners: "  # comment  \r\n \t \r\n\t " +
    f.trusted.allowedSigners.trim() + " # enrollment note \t\r\n" });
  assert.deepEqual(audit.failures, []);
  assert.equal(audit.usable(accepted.event_id), true);
  const canonical = f.trusted.allowedSigners;
  // The extra row decodes to the same key, but the padded spelling is noncanonical.
  const mixed = auditLedger({ ...f.trusted, allowedSigners: "malformed\n" + canonical + canonical.trimEnd() + "=\n" });
  assert.deepEqual(mixed.failures, []);
});

test("the 23 pinned P3 receipts authenticate voluntary W1 signatures and disclose only unsigned W1", () => {
  const root = fileURLToPath(new URL("../../../../../", import.meta.url));
  const prefix = ".nexus/ledger/corpus-v1/motion-0248/" + identity.program_slug + "/";
  const git = (...args: string[]) => execFileSync("git", ["--no-replace-objects", ...args], { cwd: root });
  const paths = git("ls-tree", "-r", "--name-only", "-z", base, "--", prefix).toString().split("\0").filter(Boolean);
  const receipts = paths.map(file => {
    const raw = git("show", base + ":" + file);
    return { bytes: raw, receipt_hash: receiptHash(JSON.parse(raw.toString())) };
  });
  assert.equal(receipts.length, 23);
  const trusted = { receipts, registry: readWriterRegistryAt(root, base),
    allowedSigners: git("show", base + ":config/identity/allowed_signers").toString() };
  const signedW1 = "01M8Z9VPZDMA4BV04GRTRFAYJ8";
  const audit = auditLedger(trusted);
  assert.deepEqual(audit.failures, []);
  assert.deepEqual(audit.historicalW1, ["01M8Y0DWWG5KP2WG54S7FHV4MQ", "01M8Y0DWX14TNZGSSZA91CD4E9"]);
  assert.equal(audit.usable(signedW1), true);
  const index = paths.findIndex(file => file.includes(signedW1));
  const changed = JSON.parse(receipts[index].bytes.toString());
  const armor = changed.human_attestation.signature;
  changed.human_attestation.signature = armor.replace(/\n([A-Za-z])/u, (_: string, base64: string) =>
    "\n" + (base64 === "A" ? "B" : "A"));
  receipts[index] = { bytes: bytes(changed), receipt_hash: receiptHash(changed) };
  const tampered = auditLedger(trusted);
  assert.deepEqual(tampered.failures, ["C2_ATTESTATION:" + signedW1]);
  assert.deepEqual(tampered.historicalW1, audit.historicalW1);
  assert.equal(tampered.usable(signedW1), false);
});

for (const key of ["005", "007", "011"] as const) {
  test("one governed " + key + " attestation failure overrides a supported study", () => {
    for (const style of ["unsigned", "wrong-signature"] as const) {
      const f = scoreFixture();
      const input = f.buildInput();
      const event = f.makeEvent(key, "control-thread", openTime, {});
      const invalid = style === "unsigned" ? event : {
        ...signed(event), human_attestation: { ...signed(event).human_attestation,
          signature: signed(f.makeEvent(key, "control-thread", closeTime, {})).human_attestation.signature },
      };
      f.add(invalid);
      const historical = f.add(f.makeEvent("005", "control-thread", "2026-12-04T01:14:44.385Z", {}));
      const result = scoreC2(input, f.trusted);
      assert.deepEqual(result.historical_w1, [historical.event_id]);
      assert.deepEqual(result.integrity_failures, ["C2_ATTESTATION:" + event.event_id]);
      assert.equal(result.T1, "SUPPORTED");
      assert.equal(result.T2, "INTEGRITY_FAIL");
      assert.equal(result.outcome, "INTEGRITY_FAIL");
      assert.equal(result.disposition, "REFER_CLOSED_NO_GO");
    }
  });
}

test("non-control-thread 011 requires a registered writer without requiring a human signature", () => {
  const f = scoreFixture();
  const input = f.buildInput();
  for (const role of ["builder", "verifier"] as const) {
    const event = f.makeEvent("011", role, closeTime, {});
    assert.equal(validWriter(f.trusted.registry, role, event.principal_id, event.actor_id), true);
    assert.equal(validWriter(f.trusted.registry, role, event.principal_id, "JAI::AGENT::ATLAS"), false);
    f.add(event);
  }
  assert.equal(scoreC2(input, f.trusted).T2, "PASS");
  const writer = f.add({ ...f.makeEvent("011", "verifier", closeTime, {}), actor_id: "JAI::AGENT::ATLAS" });
  assert.deepEqual(scoreC2(input, f.trusted).integrity_failures, ["SOD-001:" + writer.event_id]);
});

test("T1 x T3 preserves all thresholds and only caps supported practical value", () => {
  for (const [ms, expected] of [[5000, "SUPPORTED"], [7000, "PARTIAL"], [9000, "NOT_SUPPORTED"]] as const) {
    for (const quality of ["PASS", "QUALITY_GUARD"] as const) {
      const runs = makeRuns(undefined, Array(4).fill(ms));
      if (quality === "QUALITY_GUARD") runs[4].disposition = "APPROVE";
      const result = score(runs);
      assert.deepEqual([result.T1, result.T2, result.T3, result.T4, result.T5],
        [expected, "PASS", quality, "PASS", "PASS"]);
      assert.equal(result.outcome, quality === "QUALITY_GUARD" && expected === "SUPPORTED" ? "PARTIAL" : expected);
      assert.equal(result.disposition, expected === "NOT_SUPPORTED" ? "ELIGIBLE_FOR_HUMAN_CLOSED_ACCEPTED" : null);
      assert.deepEqual(result.cases, caseIds.map((case_id, index) => ({
        case_id, arm: index < 4 ? "M" : "S", active_ms: index < 4 ? 10000 : ms,
        critical_miss_ids: index === 4 && quality === "QUALITY_GUARD" ? ["DEFECT-4"] : [],
        reconstructable: true,
      })));
    }
  }
});

test("scoring rejects short, long, duplicate and balanced arm-swapped studies", () => {
  const f = scoreFixture();
  const input = f.buildInput();
  const runs = makeRuns();
  const duplicates = runs.with(7, { ...runs[7], case_id: runs[6].case_id });
  const swapped = [...runs];
  swapped[0] = { ...runs[0], arm: "S", relay: "B1+B2+B3/T0" };
  swapped[4] = { ...runs[4], arm: "M", relay: "CLIPBOARD" };
  const results = (rows: typeof runs) => bytes({ runs: rows, aggregate_layer_2_metered_api_cash_usd: 0 });
  for (const bad of [runs.slice(1), runs.slice(0, -1), [...runs, runs[0]], duplicates, swapped]) {
    assert.throws(() => scoreC2({ ...input, results: results(bad) }, f.trusted));
  }
});

test("all packet receipt classes can cite the case blob after earlier evidence", () => {
  const f = scoreFixture();
  const runs = makeRuns();
  const input = f.buildInput(runs);
  const record = runs[0], row = JSON.parse(input.packets.get(record.case_id)!.toString());
  const keyedClasses = [["002", "builder"], ["009", "builder"], ["004", "builder"], ["006", "verifier"],
    ["007", "control-thread"], ["014", "builder"]] as const;
  for (const [index, [key, role]] of keyedClasses.entries()) {
    const event = f.makeEvent(key, role, closeTime, record);
    event.evidence = [
      ...Array.from({ length: index % 4 + 1 }, (_, source) =>
        ({ ...event.evidence[0], path: "unrelated-" + source, source_blob: evidenceBlob(source) })),
      ...event.evidence,
    ];
    row.bindings[key] = f.add(key === "007" ? signed(event) : { ...event, ...(key === "009" ? record.clock : {}) });
  }
  const outcome = scoreC2({ ...input, packets: new Map(input.packets).set(record.case_id, bytes(row)) }, f.trusted);
  assert.equal(outcome.reconstructable_count, 8);
  assert.equal(outcome.T4, "PASS");
  assert.equal(outcome.outcome, "SUPPORTED");
});

test("opening and closing scopes and their exact evidence bindings fail per field", () => {
  const f = scoreFixture();
  const input = f.buildInput();
  const scope = f.scope;
  const changes = [
    { seal_id: "0".repeat(64) }, { window_id: "other-window" }, { topology: "three-seat" }, { device: "other" },
    { grant: "D-4" }, { capabilities: scope.capabilities.slice(1) },
    { builder: { ...scope.builder, model: "OTHER" } }, { verifier: { ...scope.verifier, model: "OTHER" } },
    { gate: { ...scope.gate, seat: "JAI::AGENT::ATLAS" } }, { gate: { ...scope.gate, principal_id: "Other" } },
  ];
  for (const [index, change] of changes.entries()) {
    const drift = { ...scope, ...change };
    const mismatched = f.window(scope, drift);
    assert.throws(() => scoreC2({ ...input, window: mismatched }, f.trusted));
    if (index === 1) {
      assert.throws(() => checkPreRunOpening(input.seal, input.markdown, input.reveal,
        { ...input.window.open, scope: drift }, f.trusted), /C2_WINDOW_RECEIPT/);
    } else if (index === 6 || index === 7) {
      const result = scoreC2({ ...input, window: f.window(drift) }, f.trusted);
      assert.deepEqual(result.integrity_failures, ["SOD-001:window"]);
    } else {
      assert.throws(() => scoreC2({ ...input, window: f.window(drift) }, f.trusted));
    }
  }
  for (const side of ["open", "close"] as const) {
    const timestamp = side === "open" ? openTime : closeTime;
    const expectedPayload = { action: side, scope };
    for (const changes of [
      { writer_role: "builder" },
      { principal_id: "Someone else" },
      { actor_id: "JAI::AGENT::ATLAS" },
      { evidence: f.makeEvent("012", "control-thread", timestamp, { action: "mismatch", scope }).evidence },
    ]) {
      const wrong = f.add({ ...f.makeEvent("012", "control-thread", timestamp, expectedPayload), ...changes });
      const window = { ...input.window, [side]: { ...input.window[side], receipt: wrong } };
      assert.throws(() => scoreC2({ ...input, window }, f.trusted), /C2_WINDOW_RECEIPT/);
    }
  }
});

test("window and clock schemas reject each unknown field against canonical 012 receipts", () => {
  const f = scoreFixture();
  const runs = makeRuns();
  const input = f.buildInput(runs);
  assert.equal(scoreC2(input, f.trusted).reconstructable_count, 8);
  const extra = { unexpected_extra: true };
  const rejectUnknown = (evaluate: () => unknown, path: readonly (string | number)[]) => {
    assert.throws(evaluate, (error: unknown) => {
      assert.ok(error instanceof ZodError);
      assert.equal(error.issues.length, 1);
      const [issue] = error.issues;
      assert.ok(issue.code === "unrecognized_keys");
      assert.deepEqual(issue.path, path);
      assert.deepEqual(issue.keys, ["unexpected_extra"]);
      return true;
    }, "Unknown field at " + (path.join(".") || "window pair"));
  };

  // Keep the original receipt references and their canonical evidence for every variant.
  rejectUnknown(() => scoreC2({ ...input, window: { ...input.window, ...extra } }, f.trusted), []);
  for (const side of ["open", "close"] as const) {
    const endpoint = input.window[side];
    const { scope } = endpoint;
    const evaluate = (changed: unknown) => scoreC2({
      ...input, window: { ...input.window, [side]: changed },
    }, f.trusted);
    rejectUnknown(() => evaluate({ ...endpoint, ...extra }), [side]);
    rejectUnknown(() => evaluate({ ...endpoint, receipt: { ...endpoint.receipt, ...extra } }), [side, "receipt"]);
    rejectUnknown(() => evaluate({ ...endpoint, scope: { ...scope, ...extra } }), [side, "scope"]);
    for (const seat of ["builder", "verifier", "gate"] as const) {
      const changedScope = { ...scope, [seat]: { ...scope[seat], ...extra } };
      rejectUnknown(() => evaluate({ ...endpoint, scope: changedScope }), [side, "scope", seat]);
    }
  }

  const clock = runs[0].clock;
  for (const [changed, path] of [
    [{ ...clock, ...extra }, ["runs", 0, "clock"]],
    [{ ...clock, founder_clock: { ...clock.founder_clock, ...extra } }, ["runs", 0, "clock", "founder_clock"]],
  ] as const) {
    const results = bytes({
      runs: runs.with(0, { ...runs[0], clock: changed }),
      aggregate_layer_2_metered_api_cash_usd: 0,
    });
    rejectUnknown(() => scoreC2({ ...input, results }, f.trusted), path);
  }
});

test("strict score records retain their fields, supported outcomes and separate cost layers", () => {
  const f = scoreFixture();
  const window = f.window();
  const input = { ...f.frozen, window, packets: new Map() };
  const runs = makeRuns();
  const change = (record: unknown) => scoreC2({ ...input,
    results: bytes({ runs: [record, ...runs.slice(1)], aggregate_layer_2_metered_api_cash_usd: 0 }) }, f.trusted);
  const original = runs[0];
  const cost = original.cost;
  const clock = original.clock;
  for (const record of [
    { ...original, extra: null },
    { ...original, cost: { ...cost, layer_1_subscription_allocation: { ...cost.layer_1_subscription_allocation, extra: 0 } } },
    { ...original, cost: { ...cost, layer_1_subscription_allocation: { ...cost.layer_1_subscription_allocation, monthly_subscription_usd: -1 } } },
    { ...original, cost: { ...cost, layer_1_subscription_allocation: { ...cost.layer_1_subscription_allocation, allocation_basis: "" } } },
    { ...original, cost: { ...cost, layer_3_token_equivalent_non_cash: { ...cost.layer_3_token_equivalent_non_cash, extra: 0 } } },
    { ...original, cost: { ...cost, layer_3_token_equivalent_non_cash: {
      ...cost.layer_3_token_equivalent_non_cash, observed_output_tokens: 0 } } },
    { ...original, cost: { ...cost, layer_3_token_equivalent_non_cash: {
      telemetry_status: "OBSERVED", observed_input_tokens: Number.MAX_SAFE_INTEGER + 1, observed_output_tokens: 0 } } },
    { ...original, cost: { ...cost, layer_3_token_equivalent_non_cash: {
      telemetry_status: "OBSERVED", observed_input_tokens: 1.5, observed_output_tokens: 0 } } },
    { ...original, cost: { ...cost, layer_3_token_equivalent_non_cash: {
      telemetry_status: "OBSERVED", observed_input_tokens: 1, observed_output_tokens: 0, extra: 0 } } },
    { ...original, cost: { ...cost, layer_4_founder_minutes_non_cash: 0 } },
    { ...original, clock: { ...clock, extra: 0 } },
    { ...original, clock: { ...clock, founder_clock: { ...clock.founder_clock, extra: 0 } } },
    { ...original, findings: [{ ...original.findings[0], extra: 0 }] },
    { ...original, findings: [{ ...original.findings[0], disposition: "HOLD" }] },
    { ...original, disposition: "REMEDIATE" },
  ]) assert.throws(() => change(record));
  for (const disposition of ["APPROVE", "HOLD", "REWORK", "REJECT"]) {
    assert.equal(change({ ...original, disposition }).T1, "SUPPORTED");
  }
  assert.doesNotThrow(() => change({
    ...original, findings: [{ ...original.findings[0], disposition: "DISMISS", remediation_code: null }],
  }));
});

test("a pinned receipt must retain canonical scope, event coordinates and evidence shape", () => {
  const f = makeLedger();
  const event = f.makeEvent("002", "builder", openTime, {});
  const ref = f.add(event);
  const audit = auditLedger(f.trusted);
  assert.equal(audit.read(ref, "002").event_id, ref.event_id);
  const submit = (input: unknown) => auditLedger({
    ...f.trusted, receipts: [{ bytes: bytes(input), receipt_hash: receiptHash(input) }],
  });
  for (const variant of [
    { document_kind: "contract" }, { package_format: 1 }, { corpus_id: "corpus-v2" },
    { motion_id: "motion-0000" }, { program_id: "other" }, { program_code: "OTHER" }, { program_slug: "other" },
    { lane_coordinate: " " }, { event_id: "BAD" }, { timestamp: "2026-12-10" },
    { actor_id: "" }, { principal_id: "" }, { writer_role: "" },
    { receipt_class: "B9-CLASS-015 / INVALID" }, { authority_granted: true }, { evidence: [] },
    { contract_source: { ...event.contract_source, extra: 1 } },
    { evidence: [{ ...event.evidence[0], extra: 1 }] },
    { contract_source: { ...event.contract_source, source_commit: "0".repeat(39) } },
  ]) assert.throws(() => submit({ ...event, ...variant }));
});

test("receipt classes and case blob IDs use the canonical wire encodings", () => {
  assert.deepEqual(receiptClasses, {
    "002": "B9-CLASS-002 / OBSERVATION_RECEIPT",
    "004": "B9-CLASS-004 / DELIVERY_RECEIPT",
    "005": "B9-CLASS-005 / DECISION_RECEIPT",
    "006": "B9-CLASS-006 / INDEPENDENT_VERIFICATION_RECEIPT",
    "007": "B9-CLASS-007 / CONTROL_ACCEPTANCE_RECEIPT",
    "009": "B9-CLASS-009 / EXECUTION_RECEIPT",
    "011": "B9-CLASS-011 / LIFECYCLE_TRANSITION_RECEIPT",
    "012": "B9-CLASS-012 / RUNTIME_ACTIVATION_RECEIPT",
    "014": "B9-CLASS-014 / DEMONSTRATION_RECEIPT",
  });
  const raw = '{"a":"µ","z":0}\n';
  const expected = createHash("sha1").update("blob " + Buffer.byteLength(raw) + "\0").update(raw).digest("hex");
  assert.equal(evidenceBlob({ z: 0, a: "µ" }), expected);
});

test("verification requires a clean integer process status, bounded options and cleanup", () => {
  const f = makeLedger();
  const receipt = f.add(signed(f.makeEvent("007", "control-thread", openTime, {})));
  f.add(signed(f.makeEvent("005", "control-thread", closeTime, {})));
  const original = childProcess.spawnSync;
  const faults = [
    { error: Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }), signal: null, status: 0 },
    { signal: "SIGTERM", status: 0 },
    { signal: null, status: undefined },
    { signal: null, status: 0.5 },
    null,
  ];
  for (const fault of faults) {
    const temporary: string[] = [];
    const calls: string[][] = [];
    const descriptors: number[] = [];
    childProcess.spawnSync = ((file: string, args: string[], options: childProcess.SpawnSyncOptions) => {
      if (file !== "ssh-keygen") return original(file, args, options);
      calls.push(args.slice(0, 2));
      if (args[1] !== "verify") return original(file, args, options);
      temporary.push(args[args.indexOf("-f") + 1], args[args.indexOf("-s") + 1]);
      assert.equal(options.timeout, 10_000);
      assert.equal(options.maxBuffer, 1024 * 1024);
      assert.equal(options.windowsHide, true);
      assert.ok(Array.isArray(options.stdio) && typeof options.stdio[0] === "number");
      const fd = options.stdio[0];
      descriptors.push(fd);
      assert.equal(fstatSync(fd).mode & 0o777, 0o600);
      for (const file of temporary.slice(-2)) assert.equal(statSync(file).mode & 0o777, 0o600);
      return fault ? { ...fault, stdout: "", stderr: "" } : original(file, args, options);
    }) as typeof childProcess.spawnSync;
    syncBuiltinESMExports();
    const previousMask = process.umask(0o022);
    try {
      const expected = [["-?"], ["-Y", "jai-capability-probe"], ["-Y", "verify"]];
      if (fault) {
        assert.throws(() => auditLedger(f.trusted), /C2_SSH_KEYGEN_UNAVAILABLE/u);
      } else {
        assert.deepEqual(auditLedger(f.trusted).failures, []);
        expected.push(["-Y", "verify"]);
      }
      assert.deepEqual(calls, expected);
      assert.equal(temporary.length, (expected.length - 2) * 2);
      assert.ok(temporary.every(file => !existsSync(file)));
      for (const fd of descriptors) assert.throws(() => fstatSync(fd), { code: "EBADF" });
      if (!fault) {
        calls.length = 0;
        assert.equal(auditLedger({ ...f.trusted, allowedSigners: "" }).failures.length, 2);
        assert.deepEqual(calls, [["-?"], ["-Y", "jai-capability-probe"]]);
      }
    } finally {
      process.umask(previousMask);
      childProcess.spawnSync = original;
      syncBuiltinESMExports();
    }
  }
  assert.equal(auditLedger(f.trusted).usable(receipt.event_id), true);
});
