import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { canonicalJson } from "../../../../scripts/validate-package-format-2.mjs";
import { bytes, configBytes, fixtureAnswers, fixtureAssignment, fixtureCorpus, frozenFixture, markdown, scoreFixture } from "./benchmark.testSupport";
import { b3, c1, c2Json, caseIds, caseInput, computeCommitment, computeSpecHash, instant, label, verifyPreregistration, verifyReveal } from "./protocol";
import { checkPreRunOpening } from "./window";

test("repository seal, frozen Markdown, acceptance pins and line endings", () => {
  const seal = verifyPreregistration(configBytes, markdown);
  assert.equal(seal.completed_cells, 0);
  assert.deepEqual(caseIds, Array.from({ length: 8 }, (_, index) => "C2-CASE-0" + (index + 1)));
  assert.equal(label.parse("a"), "a");
  assert.equal(label.safeParse("").success, false);
  assert.equal(caseInput.parse("µ"), "µ");
  assert.throws(() => instant.parse("2026-invalid"), /Expected a canonical millisecond UTC timestamp/u);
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

test("trailing whitespace before the frozen section end marker preserves the committed spec hash", () => {
  const seal = verifyPreregistration(configBytes, markdown);
  const marker = "\n<!-- END C2 FROZEN SPECIFICATION -->";
  assert.ok(markdown.includes(marker));
  const padded = markdown.replace(marker, "  \t\n\n  \n" + marker);
  assert.equal(computeSpecHash(padded), seal.spec_hash);
  assert.equal(verifyPreregistration(configBytes, padded).spec_hash, seal.spec_hash);
});

test("seal rejects changed scope, commit, receipt, clock, threshold, W1 anchor and completed cells", () => {
  const fixture = frozenFixture();
  for (const key of ["schema", "corpus_id", "motion_id", "program_code", "program_slug", "lane_coordinate",
    "base_sha", "c2_contract_blob", "c1_branch_table_sha256", "w1_attestation_effective_from_utc", "spec_hash",
    "b3_acceptance", "c1_acceptance", "thresholds", "founder_clock", "completed_cells"]) {
    const missing = { ...fixture.config };
    delete missing[key];
    assert.throws(() => verifyPreregistration(bytes(missing), markdown), key);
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
  for (const [kind, domain] of [
    ["corpus", "CORPUS"], ["answer_key", "ANSWER"], ["assignment", "ASSIGNMENT"],
  ] as const) {
    const independentlyHashed = createHash("sha256").update("JAI-P3-C2-" + domain + "-SEAL-v1\0")
      .update(canonicalJson({ [kind]: { a: "µ", z: 0 }, salt_hex: salt })).digest("hex");
    assert.equal(computeCommitment(kind, sample, salt), independentlyHashed);
  }
  for (const kind of ["corpus", "answer_key", "assignment"] as const) {
    for (const malformed of ["x".repeat(64), "A".repeat(64), salt.slice(0, -2), salt + "00", salt + "\n"]) {
      assert.throws(() => computeCommitment(kind, sample, malformed));
    }
  }
  assert.throws(() => c2Json(Buffer.from('{"nested":[{"a":1,"\\u0061":2}]}')), /DUPLICATE_KEY/);
  assert.throws(() => c2Json(Buffer.from([0xef, 0xbb, 0xbf, 0x30])), /BOM/);
  assert.throws(() => c2Json(Buffer.from([0xff])));
  assert.throws(() => c2Json(Buffer.from("1e999")));
  assert.throws(() => c2Json(Buffer.from('"\\ud800"')));
  assert.deepEqual(c2Json(Buffer.from('[{"a":1},{"a":2}]')), [{ a: 1 }, { a: 2 }]);
});

test("commitment computation rejects 63- and 65-character lowercase hex salts", () => {
  const fixture = frozenFixture();
  for (const kind of ["corpus", "answer_key", "assignment"] as const) {
    for (const salt of ["a".repeat(63), "a".repeat(65)]) {
      assert.throws(() => computeCommitment(kind, fixture.reveal[kind].bytes, salt),
        kind + " with a " + salt.length + "-character salt");
    }
  }
});

test("reveal verification rejects 63- and 65-character salts even when their digests match", () => {
  const fixture = frozenFixture();
  for (const [kind, domain] of [
    ["corpus", "CORPUS"], ["answer_key", "ANSWER"], ["assignment", "ASSIGNMENT"],
  ] as const) {
    const { bytes: payload } = fixture.reveal[kind];
    for (const salt of ["a".repeat(63), "a".repeat(65)]) {
      const label = kind + " with a " + salt.length + "-character salt";
      // Independently hash the malformed salt so a commitment mismatch cannot mask its acceptance.
      const digest = createHash("sha256").update("JAI-P3-C2-" + domain + "-SEAL-v1\0")
        .update(canonicalJson({ [kind]: c2Json(payload), salt_hex: salt })).digest("hex");
      const seal = bytes({
        ...fixture.config,
        commitments: { ...fixture.config.commitments, [kind + "_seal"]: digest },
      });
      const reveal = { ...fixture.reveal, [kind]: { bytes: payload, salt_hex: salt } };
      assert.throws(() => verifyReveal(seal, markdown, reveal), label);
    }
  }
});

test("reveal matches each independent seal, rejects early sealing and requires the eight ordered case IDs", () => {
  const fixture = frozenFixture();
  const verified = verifyReveal(fixture.seal, markdown, fixture.reveal);
  assert.deepEqual(verified.cases, fixtureCorpus());
  assert.deepEqual(verified.answers, fixtureAnswers());
  assert.deepEqual(verified.assignments, fixtureAssignment());
  assert.equal(verified.sealedAt, Date.parse(fixture.config.commitments.sealed_at));
  assert.equal(verified.sealId, createHash("sha256").update("JAI-P3-C2-PREREGISTRATION-v1\0")
    .update(canonicalJson(fixture.config)).digest("hex"));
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
  assert.throws(() => verify(frozenFixture(fixtureCorpus(), fixtureAnswers([0, 1, 2, 3]))), /C2_STRATIFICATION/);
  assert.throws(() => verify(frozenFixture(fixtureCorpus(), fixtureAnswers([0, 4, 5, 6, 7]))), /C2_STRATIFICATION/);
  assert.throws(() => verify(frozenFixture(fixtureCorpus(), fixtureAnswers([0, 1, 2, 3, 4]))), /C2_STRATIFICATION/);
  for (const field of ["clause_id", "defect_class", "required_remediation_code"] as const) {
    const distinctTargets = fixtureAnswers();
    distinctTargets[0].defects.push({ ...distinctTargets[0].defects[0], defect_id: "OTHER", [field]: "other" });
    assert.doesNotThrow(() => verify(frozenFixture(fixtureCorpus(), distinctTargets)), field);
  }
  const answers = fixtureAnswers();
  answers[1].defects[0].defect_id = answers[0].defects[0].defect_id;
  assert.throws(() => verify(frozenFixture(fixtureCorpus(), answers)), /C2_DUPLICATE_DEFECT_ID/);
  answers[1].defects[0].defect_id = "tmp";
  answers[1].defects.push({ ...answers[1].defects[0], defect_id: "tmp2" });
  assert.throws(() => verify(frozenFixture(fixtureCorpus(), answers)), /C2_DUPLICATE_DEFECT_TARGET/);
  for (const arm of ["M", "B4", "JAI::AGENT::ATLAS", "five-slot", "three-seat", "T1"]) {
    const assignment = fixtureAssignment();
    assignment[7].arm = arm;
    const reveal = () => verify(frozenFixture(fixtureCorpus(), fixtureAnswers(), assignment));
    if (arm === "M") assert.throws(reveal, /C2_ARM_COUNT/u);
    else assert.throws(reveal, arm);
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
  assert.throws(() => check(fixture.window({ ...fixture.scope, capabilities: fixture.scope.capabilities.slice(1) }).open),
    /C2_WINDOW_GRANT/u);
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

test("each sealed reveal independently rejects permuted, duplicate and mismatched row identities", () => {
  const corpus = fixtureCorpus(), answers = fixtureAnswers(), assignment = fixtureAssignment();
  const variants = <T extends { case_id: string }>(rows: T[]) => [
    [...rows.slice(1), rows[0]],
    rows.with(7, { ...rows[7], case_id: rows[6].case_id }),
    rows.with(7, { ...rows[7], case_id: "C2-CASE-00" }),
    [...rows, rows[0]],
    rows.slice(1),
    rows.slice(0, -1),
  ];
  for (const fixture of [
    ...variants(corpus).map(value => frozenFixture(value)),
    ...variants(answers).map(value => frozenFixture(corpus, value)),
    ...variants(assignment).map(value => frozenFixture(corpus, answers, value)),
    frozenFixture(corpus.with(0, { ...corpus[0], ...{ extra: 0 } })),
    frozenFixture(corpus, answers, assignment.with(0, { ...assignment[0], ...{ extra: 0 } })),
    frozenFixture(corpus, answers.map((row, index) => index === 0 ?
      { ...row, defects: [{ ...row.defects[0], extra: 0 }] } : row)),
    frozenFixture(corpus, answers.map((row, index) => index === 0 ? { ...row, seeded: false } : row)),
    frozenFixture(corpus, answers.map((row, index) => index === 2 ? { ...row, seeded: true } : row)),
  ]) {
    assert.throws(() => verifyReveal(fixture.seal, markdown, fixture.reveal));
  }
});

test("pinned seal objects, keys and digest encodings cannot be changed field by field", () => {
  const fixture = frozenFixture();
  for (const key of ["b3_acceptance", "c1_acceptance", "thresholds", "founder_clock", "commitments"] as const) {
    const original = fixture.config[key];
    for (const field of Object.keys(original)) {
      const missing = { ...original };
      delete missing[field];
      assert.throws(() => verifyPreregistration(bytes({ ...fixture.config, [key]: missing }), markdown), key + "." + field);
      assert.throws(() => verifyPreregistration(bytes({ ...fixture.config, [key]: { ...original, [field]: "other" } }),
        markdown), key + "." + field);
    }
    assert.throws(() => verifyPreregistration(bytes({ ...fixture.config, [key]: { ...original, extra: 1 } }), markdown), key);
  }
  for (const [key, error] of [
    ["b3_acceptance", /C2_B3_ANCHOR/u], ["c1_acceptance", /C2_C1_ANCHOR/u],
    ["thresholds", /C2_THRESHOLDS/u], ["founder_clock", /C2_CLOCK_PARAMETERS/u],
  ] as const) {
    assert.throws(() => verifyPreregistration(bytes({ ...fixture.config, [key]: {} }), markdown), error);
  }
  const seal = verifyPreregistration(configBytes, markdown);
  assert.equal(seal.spec_hash, "1eb53d63692444729686aef328f7e7d263eb2d80791cf5ee021d27901674d89e");
});

test("shared principals fail even when declared model families and distinct actors match their roles", () => {
  const f = scoreFixture();
  assert.notEqual(f.scope.builder.family, f.scope.verifier.family);
  assert.notEqual(f.scope.builder.actor_id, f.scope.verifier.actor_id);
  const scope = { ...f.scope, verifier: { ...f.scope.verifier, principal_id: f.scope.builder.principal_id } };
  const opening = f.window(scope).open;
  const check = () => checkPreRunOpening(f.frozen.seal, markdown, f.frozen.reveal, opening, f.trusted);
  assert.throws(check, /C2_OPENING_INTEGRITY/);

  // Exercise the separate principal check even if both role lookups report a compatible family.
  let lookups = 0;
  f.trusted.registry.set(scope.builder.principal_id, {
    kind: "agent", allowed_roles: ["builder", "verifier"], seats: [scope.builder.seat, scope.verifier.seat],
    get model_family() { return lookups++ === 0 ? "OpenAI" : "Anthropic"; },
  });
  assert.throws(check, /C2_OPENING_INTEGRITY/);
});
