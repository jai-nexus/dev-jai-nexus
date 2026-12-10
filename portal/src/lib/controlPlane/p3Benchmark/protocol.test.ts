import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { canonicalJson } from "../../../../scripts/validate-package-format-2.mjs";
import { bytes, configBytes, fixtureAnswers, fixtureAssignment, fixtureCorpus, frozenFixture, markdown, scoreFixture } from "./benchmark.testSupport";
import { b3, c1, c2Json, computeCommitment, computeSpecHash, instant, verifyPreregistration, verifyReveal } from "./protocol";
import { checkPreRunOpening } from "./window";

test("repository seal, frozen Markdown, acceptance pins and line endings", () => {
  const seal = verifyPreregistration(configBytes, markdown);
  assert.equal(seal.completed_cells, 0);
  assert.deepEqual(seal.b3_acceptance, b3);
  assert.deepEqual(seal.c1_acceptance, c1);
  assert.equal(seal.spec_hash, computeSpecHash(markdown.replaceAll("\n", "\r\n")));
  assert.equal(seal.spec_hash, computeSpecHash(markdown.replaceAll("\n", "\r")));
  assert.equal(seal.spec_hash, computeSpecHash(markdown.slice(markdown.indexOf("## Frozen specification"))));
  assert.equal(seal.spec_hash, computeSpecHash(markdown + "\nNon-frozen text."));
  assert.notEqual(seal.spec_hash, computeSpecHash(markdown.replace("four cases", "five cases")));
  assert.throws(() => computeSpecHash(markdown.replace("## Frozen specification", "## Changed specification")), /C2_SPEC_SECTION/);
  assert.throws(() => computeSpecHash("## Frozen specification\n" + markdown), /C2_SPEC_SECTION/);
  assert.throws(() => computeSpecHash(markdown + "\n<!-- END C2 FROZEN SPECIFICATION -->"), /C2_SPEC_SECTION/);
  assert.throws(() => computeSpecHash("## Frozen specification\n\n<!-- END C2 FROZEN SPECIFICATION -->"), /C2_SPEC_SECTION/);
  assert.throws(() => computeSpecHash("<!-- END C2 FROZEN SPECIFICATION -->\n## Frozen specification\n"), /C2_SPEC_SECTION/);
  assert.throws(() => verifyPreregistration(configBytes, markdown.replace("four cases", "five cases")), /C2_SPEC_HASH/);
  if (seal.commitments === null) {
    assert.throws(() => verifyReveal(configBytes, markdown, frozenFixture().reveal), /C2_COMMITMENTS_PENDING/);
  }
});

test("seal rejects changed scope, commit, receipt, clock, threshold, W1 anchor and completed cells", () => {
  const fixture = frozenFixture();
  for (const key of ["schema", "corpus_id", "motion_id", "program_code", "program_slug", "lane_coordinate",
    "base_sha", "c2_contract_blob", "c1_branch_table_sha256", "w1_attestation_effective_from_utc", "spec_hash",
    "b3_acceptance", "c1_acceptance", "thresholds", "founder_clock", "completed_cells"]) {
    assert.throws(() => verifyPreregistration(bytes({ ...fixture.config, [key]: "tampered" }), markdown), key);
  }
  assert.throws(() => verifyPreregistration(Buffer.from('{"completed_cells":1,' + fixture.seal.toString().slice(1)),
    markdown), /DUPLICATE_KEY/);
  assert.throws(() => verifyPreregistration(bytes({ ...fixture.config, completed_cells: 1 }), markdown));
  assert.throws(() => verifyPreregistration(bytes({ ...fixture.config, significance: true }), markdown));
});

test("canonical commitment uses the exact UTF-8 domain and rejects dupes, invalid JSON and salts", () => {
  const salt = "aa".repeat(32);
  const sample = Buffer.from('{"z":0,"a":"µ"}');
  const expected = createHash("sha256").update("JAI-P3-C2-CORPUS-SEAL-v1\0")
    .update(canonicalJson({ corpus: { a: "µ", z: 0 }, salt_hex: salt })).digest("hex");
  assert.equal(computeCommitment("corpus", sample, salt), expected);
  assert.equal(computeCommitment("corpus", Buffer.from('{"a":"µ", "z":0}'), salt), expected);
  assert.equal(new Set((["corpus", "answer_key", "assignment"] as const)
    .map(kind => computeCommitment(kind, sample, salt))).size, 3);
  assert.throws(() => computeCommitment("corpus", sample, "x".repeat(64)));
  assert.throws(() => computeCommitment("corpus", sample, salt + "\n"));
  assert.throws(() => c2Json(Buffer.from('{"nested":[{"a":1,"\\u0061":2}]}')), /DUPLICATE_KEY/);
  assert.throws(() => c2Json(Buffer.from([0xef, 0xbb, 0xbf, 0x30])), /BOM/);
  assert.throws(() => c2Json(Buffer.from([0xff])));
  assert.throws(() => c2Json(Buffer.from("1e999")));
  assert.throws(() => c2Json(Buffer.from('"\\ud800"')));
  assert.deepEqual(c2Json(Buffer.from('[{"a":1},{"a":2}]')), [{ a: 1 }, { a: 2 }]);
});

test("reveal matches each independent seal, rejects early sealing and requires the eight ordered case IDs", () => {
  const fixture = frozenFixture();
  assert.deepEqual(verifyReveal(fixture.seal, markdown, fixture.reveal).cases, fixtureCorpus());
  for (const key of ["corpus", "answer_key", "assignment"] as const) {
    const tampered = { ...fixture.reveal, [key]: { ...fixture.reveal[key], salt_hex: "ef".repeat(32) } };
    assert.throws(() => verifyReveal(fixture.seal, markdown, tampered), new RegExp("C2_COMMITMENT_" + key.toUpperCase()));
  }
  for (const value of ["invalid", "2026-invalid", "+010000-12-10T13:00:06.000Z", "2026-12-10T13:00:06Z", "2026-02-30T13:00:06.000Z"]) {
    assert.equal(instant.safeParse(value).success, false);
  }
  const beforeC1 = { ...fixture.config, commitments: { ...fixture.config.commitments, sealed_at: "2026-12-10T13:00:06.832Z" } };
  assert.throws(() => verifyReveal(bytes(beforeC1), markdown, fixture.reveal), /C2_COMMITMENTS_BEFORE_C1/);
  const atC1 = { ...beforeC1, commitments: { ...beforeC1.commitments, sealed_at: c1.timestamp } };
  assert.doesNotThrow(() => verifyReveal(bytes(atC1), markdown, fixture.reveal));
  const verify = (f: ReturnType<typeof frozenFixture>) => verifyReveal(f.seal, markdown, f.reveal);
  assert.throws(() => verify(frozenFixture(fixtureCorpus().slice(1))));
  assert.throws(() => verify(frozenFixture(fixtureCorpus().reverse())), /C2_CASE_ORDER/);
  const duplicates = fixtureCorpus();
  duplicates[1].case_input = duplicates[0].case_input;
  assert.throws(() => verify(frozenFixture(duplicates)), /C2_DUPLICATE_INPUT/);
  duplicates[1].case_input = "  ";
  assert.throws(() => verify(frozenFixture(duplicates)));
  const space = fixtureAnswers();
  space[0].defects[0].defect_id = " untrimmed ";
  assert.throws(() => verify(frozenFixture(fixtureCorpus(), space)));
});

test("stratification accepts the odd boundary and rejects invalid arm counts, seed skew and answer collisions", () => {
  const verify = (f: ReturnType<typeof frozenFixture>) => verifyReveal(f.seal, markdown, f.reveal);
  assert.doesNotThrow(() => verify(frozenFixture(fixtureCorpus(), fixtureAnswers([0, 1, 2, 4, 5]))));
  assert.throws(() => verify(frozenFixture(fixtureCorpus(), fixtureAnswers([0, 1, 4]))), /C2_SEEDED_CASE_COUNT/);
  assert.throws(() => verify(frozenFixture(fixtureCorpus(), fixtureAnswers([0, 1, 2, 4]))), /C2_STRATIFICATION/);
  assert.throws(() => verify(frozenFixture(fixtureCorpus(), fixtureAnswers([0, 1, 2, 3, 4]))), /C2_STRATIFICATION/);
  const answers = fixtureAnswers();
  answers[1].defects[0].defect_id = answers[0].defects[0].defect_id;
  assert.throws(() => verify(frozenFixture(fixtureCorpus(), answers)), /C2_DUPLICATE_DEFECT_ID/);
  answers[1].defects[0].defect_id = "tmp";
  answers[1].defects.push({ ...answers[1].defects[0], defect_id: "tmp2" });
  assert.throws(() => verify(frozenFixture(fixtureCorpus(), answers)), /C2_DUPLICATE_DEFECT_TARGET/);
  for (const arm of ["M", "B4", "JAI::AGENT::ATLAS", "five-slot", "three-seat", "T1"]) {
    const assignment = fixtureAssignment();
    assignment[7].arm = arm;
    assert.throws(() => verify(frozenFixture(fixtureCorpus(), fixtureAnswers(), assignment)), arm);
  }
});

test("pre-run check requires a verified zero-case reveal before the opening and refuses invalid grants", () => {
  const fixture = scoreFixture();
  const { seal, reveal } = fixture.frozen;
  const check = (open: unknown, currentSeal = seal) => checkPreRunOpening(currentSeal, markdown, reveal, open, fixture.trusted);
  assert.ok(check(fixture.window().open).sod);
  const early = fixture.window(fixture.scope, fixture.scope, fixture.frozen.config.commitments.sealed_at);
  assert.throws(() => check(early.open), /C2_WINDOW_PRE_RUN/);
  for (const scope of [
    { ...fixture.scope, seal_id: "0".repeat(64) },
    { ...fixture.scope, device: "other" },
    { ...fixture.scope, grant: "D-4" },
    { ...fixture.scope, topology: "three-seat" },
    { ...fixture.scope, capabilities: ["SYN-CAP-001", "SYN-CAP-002"] },
    { ...fixture.scope, capabilities: [...fixture.scope.capabilities, "SYN-CAP-001"] },
    { ...fixture.scope, capabilities: [...fixture.scope.capabilities, "SYN-CAP-008"] },
  ]) {
    assert.throws(() => check(fixture.window(scope).open));
  }
  assert.throws(() => check(fixture.window().open, bytes({ ...fixture.frozen.config, commitments: null })), /C2_COMMITMENTS_PENDING/);
});

test("window separation independently rejects station seat, principal, family, actor and model drift", () => {
  const fixture = scoreFixture();
  const { seal, reveal } = fixture.frozen;
  for (const role of ["builder", "verifier"] as const) {
    for (const invalid of [
      { seat: "JAI::AGENT::ATLAS" }, { principal_id: "unknown" }, { family: "Other" },
      { actor_id: "JAI::COUNCIL::BUILDER" }, { model: "unknown" },
    ]) {
      const scope = { ...fixture.scope, [role]: { ...fixture.scope[role], ...invalid } };
      assert.throws(() => checkPreRunOpening(seal, markdown, reveal, fixture.window(scope).open, fixture.trusted),
        /C2_OPENING_INTEGRITY/);
    }
  }
  fixture.add(fixture.makeEvent("011", "control-thread", "2026-12-10T14:00:30.000Z", {}));
  assert.throws(() => checkPreRunOpening(seal, markdown, reveal, fixture.window().open, fixture.trusted), /C2_OPENING_INTEGRITY/);
});
