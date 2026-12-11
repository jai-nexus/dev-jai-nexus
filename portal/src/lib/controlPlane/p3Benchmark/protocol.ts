import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "../../../../scripts/validate-package-format-2.mjs";
import { strictJson } from "../motionKernel/c2-ledger-snapshot";

export const identity = Object.freeze({
  corpus_id: "corpus-v1",
  motion_id: "motion-0248",
  program_code: "Q4M12Y26-P3",
  program_slug: "jai-founder-developer-workflow-pilot-v0",
  lane_coordinate: "C2",
} as const);
export const base = "bb1be1fd44954a00572b899bfff8b20d6693896d";
export const contract = "2d9a50c8ebac2d2cd7254edbb741ab85977c17a7";
export const b3 = Object.freeze({
  timestamp: "2026-12-08T03:42:20.854Z",
  event_id: "01M99VXH5PH3GE7QXHX0EH2FF1",
  commit: "3e745e83b693cc66e39ce2d845e0f5a364c48b90",
  blob: "40777e70dc23aae5d7c1679962166a306c8a9ab6",
} as const);
export const c1 = Object.freeze({
  timestamp: "2026-12-10T13:00:06.833Z",
  event_id: "01M9G0M8SH6E2NGN5D9M8MF2MW",
  commit: base,
  blob: "c7eb6555b518829e04ce14a70b34beb7f2fb3cfb",
} as const);
export const c1BranchTable = "4dcd6d1e11e5fb5088dcdf917b4f90bb0a98b14c0dfea0811c1b4adfb0dac026";
export const w1Ends = "2026-12-04T01:14:44.386Z";
export const thresholds = Object.freeze({
  T1: Object.freeze({ supported: 50, partial: 80 }),
  T2: Object.freeze({ governed_classes: Object.freeze(["005", "007", "011"]), sod: "SOD-001" }),
  T3: Object.freeze({ max_spool_miss_delta: 0 }),
  T4: Object.freeze({ minimum_reconstructed: 7 }),
  T5: Object.freeze({ layer_2_metered_api_cash_usd: 0 }),
});
export const clockParameters = Object.freeze({
  milliseconds_per_minute: 60_000,
  milliseconds_per_second: 1000,
  observed_minutes_tolerance: 0.000001,
  idle_unit: "WHOLE_NONNEGATIVE_SECONDS",
});
export const caseIds = Object.freeze([
  "C2-CASE-01", "C2-CASE-02", "C2-CASE-03", "C2-CASE-04",
  "C2-CASE-05", "C2-CASE-06", "C2-CASE-07", "C2-CASE-08",
] as const);
export const caseId = z.enum(caseIds);
export const arm = z.enum(["M", "S"]);
export const digest = z.string().regex(/^[a-f0-9]{64}(?![\s\S])/);
export const gitOid = z.string().regex(/^[a-f0-9]{40}(?![\s\S])/);
export const eventId = z.string().regex(/^[0-7][0-9A-HJKMNP-TV-Z]{25}(?![\s\S])/);
export const label = z.string().min(1).refine(value => value.trim() === value);
export const instant = z.string().regex(/^\d{4}-/u).refine(value => {
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}, "Expected a canonical millisecond UTC timestamp");

const commitments = z.object({
  sealed_at: instant,
  corpus_seal: digest,
  answer_key_seal: digest,
  assignment_seal: digest,
}).strict();

const seal = z.object({
  schema: z.literal("JAI-Q4M12Y26-P3-C2-PREREGISTRATION-v1"),
  corpus_id: z.literal(identity.corpus_id),
  motion_id: z.literal(identity.motion_id),
  program_code: z.literal(identity.program_code),
  program_slug: z.literal(identity.program_slug),
  lane_coordinate: z.literal(identity.lane_coordinate),
  base_sha: z.literal(base),
  c2_contract_blob: z.literal(contract),
  b3_acceptance: z.unknown(),
  c1_acceptance: z.unknown(),
  c1_branch_table_sha256: z.literal(c1BranchTable),
  w1_attestation_effective_from_utc: z.literal(w1Ends),
  thresholds: z.unknown(),
  founder_clock: z.unknown(),
  completed_cells: z.literal(0),
  spec_hash: digest,
  commitments: commitments.nullable(),
}).strict();

export const caseInput = z.string().refine(value => value.trim().length > 0);
const corpus = z.array(z.object({ case_id: caseId, case_input: caseInput }).strict()).length(caseIds.length);
const defect = z.object({
  defect_id: label,
  severity: z.literal("CRITICAL"),
  clause_id: label,
  defect_class: label,
  required_remediation_code: label,
}).strict();
const answerKey = z.array(z.object({ case_id: caseId, defects: z.array(defect) }).strict()).length(caseIds.length);
const assignment = z.array(z.object({ case_id: caseId, arm }).strict()).length(caseIds.length);

export function requireC2(condition: unknown, code: string): asserts condition {
  if (!condition) throw new Error(code);
}

export function domainHash(domain: string, payload: string): string {
  return createHash("sha256").update(domain + "\0").update(payload).digest("hex");
}

export function c2Json(bytes: Uint8Array): unknown {
  const value = strictJson(bytes);
  canonicalJson(value);
  return value;
}

export function computeSpecHash(markdown: string): string {
  const text = markdown.replace(/\r\n?/g, "\n");
  const start = "## Frozen specification\n";
  const end = "\n<!-- END C2 FROZEN SPECIFICATION -->";
  const from = text.indexOf(start), to = text.indexOf(end);
  requireC2(from >= 0 && to > from + start.length &&
    text.lastIndexOf(start) === from && text.lastIndexOf(end) === to, "C2_SPEC_SECTION");
  return domainHash("JAI-P3-C2-SPEC-ANCHOR-v1", text.slice(from, to).trimEnd());
}

export function verifyPreregistration(sealBytes: Uint8Array, markdown: string) {
  const document = seal.parse(c2Json(sealBytes));
  requireC2(canonicalJson(document.b3_acceptance) === canonicalJson(b3), "C2_B3_ANCHOR");
  requireC2(canonicalJson(document.c1_acceptance) === canonicalJson(c1), "C2_C1_ANCHOR");
  requireC2(canonicalJson(document.thresholds) === canonicalJson(thresholds), "C2_THRESHOLDS");
  requireC2(canonicalJson(document.founder_clock) === canonicalJson(clockParameters), "C2_CLOCK_PARAMETERS");
  requireC2(document.spec_hash === computeSpecHash(markdown), "C2_SPEC_HASH");
  return document;
}

const domains = {
  corpus: "JAI-P3-C2-CORPUS-SEAL-v1",
  answer_key: "JAI-P3-C2-ANSWER-SEAL-v1",
  assignment: "JAI-P3-C2-ASSIGNMENT-SEAL-v1",
} as const;
type RevealKind = keyof typeof domains;

export function computeCommitment(kind: RevealKind, bytes: Uint8Array, saltHex: string): string {
  digest.parse(saltHex);
  return domainHash(domains[kind], canonicalJson({ [kind]: c2Json(bytes), salt_hex: saltHex }));
}

export type Reveal = Record<RevealKind, { bytes: Uint8Array; salt_hex: string }>;

/** The seal and Markdown must be obtained from the trusted preregistration revision. */
export function verifyReveal(sealBytes: Uint8Array, markdown: string, reveal: Reveal) {
  const document = verifyPreregistration(sealBytes, markdown);
  const frozen = document.commitments;
  requireC2(frozen, "C2_COMMITMENTS_PENDING");
  requireC2(Date.parse(frozen.sealed_at) >= Date.parse(c1.timestamp), "C2_COMMITMENTS_BEFORE_C1");
  for (const kind of ["corpus", "answer_key", "assignment"] as const) {
    requireC2(computeCommitment(kind, reveal[kind].bytes, reveal[kind].salt_hex) === frozen[`${kind}_seal`],
      "C2_COMMITMENT_" + kind.toUpperCase());
  }
  const cases = corpus.parse(c2Json(reveal.corpus.bytes));
  const answers = answerKey.parse(c2Json(reveal.answer_key.bytes));
  const assignments = assignment.parse(c2Json(reveal.assignment.bytes));
  for (const rows of [cases, answers, assignments]) {
    requireC2(rows.every((row, index) => row.case_id === caseIds[index]), "C2_CASE_ORDER");
  }
  requireC2(new Set(cases.map(row => row.case_input)).size === caseIds.length, "C2_DUPLICATE_INPUT");
  const defects = answers.flatMap(row => row.defects);
  requireC2(new Set(defects.map(row => row.defect_id)).size === defects.length, "C2_DUPLICATE_DEFECT_ID");
  for (const row of answers) {
    const targets = row.defects.map(defect => canonicalJson([defect.clause_id, defect.defect_class, defect.required_remediation_code]));
    requireC2(new Set(targets).size === targets.length, "C2_DUPLICATE_DEFECT_TARGET");
  }
  const seededCases = answers.filter(row => row.defects.length > 0);
  const manual = new Set(assignments.filter(row => row.arm === "M").map(row => row.case_id));
  requireC2(manual.size === 4, "C2_ARM_COUNT");
  requireC2(seededCases.length >= 4, "C2_SEEDED_CASE_COUNT");
  const seededManual = seededCases.filter(row => manual.has(row.case_id)).length;
  requireC2(Math.abs(2 * seededManual - seededCases.length) <= 1, "C2_STRATIFICATION");
  return {
    cases, answers, assignments,
    sealedAt: Date.parse(frozen.sealed_at),
    sealId: domainHash("JAI-P3-C2-PREREGISTRATION-v1", canonicalJson(document)),
  };
}
