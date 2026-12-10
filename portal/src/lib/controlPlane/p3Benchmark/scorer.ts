import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "../../../../scripts/validate-package-format-2.mjs";
import { auditLedger, citesEvidence, controlPrincipal, evidenceBlob, receiptRef, type TrustedLedger } from "./ledger";
import { arm, c2Json, caseId, caseIds, caseInput, digest, gitOid, label, requireC2, thresholds, verifyReveal, type Reveal } from "./protocol";
import { activeMilliseconds, clockSchema, outsideGrant, verifyClosedWindow } from "./window";

const tokenCount = z.number().int().safe().nonnegative();
const cost = z.object({
  layer_1_subscription_allocation: z.object({
    allocation_basis: label,
    monthly_subscription_usd: z.number().finite().nonnegative(),
  }).strict(),
  layer_2_metered_api_cash_usd: z.number().finite(),
  layer_3_token_equivalent_non_cash: z.discriminatedUnion("telemetry_status", [
    z.object({
      telemetry_status: z.literal("UNOBSERVABLE_SUBSCRIPTION_SURFACE"),
      observed_input_tokens: z.null(),
      observed_output_tokens: z.null(),
    }).strict(),
    z.object({
      telemetry_status: z.literal("OBSERVED"),
      observed_input_tokens: tokenCount,
      observed_output_tokens: tokenCount,
    }).strict(),
  ]),
  layer_4_founder_minutes_non_cash: z.number().finite().positive(),
}).strict();

const finding = z.object({
  clause_id: label,
  defect_class: label,
  remediation_code: label.nullable(),
  disposition: z.enum(["REMEDIATE", "DISMISS"]),
}).strict();

const run = z.object({
  case_id: caseId,
  arm,
  relay: z.enum(["CLIPBOARD", "B1+B2+B3/T0"]),
  case_input_sha256: digest,
  builder_actor_id: label,
  verifier_actor_id: label,
  clock: clockSchema,
  cost,
  used_capabilities: z.array(label),
  credential_reach: z.array(label),
  disposition: z.enum(["APPROVE", "HOLD", "REWORK", "REJECT"]),
  findings: z.array(finding),
}).strict();

const result = z.object({
  runs: z.array(run).length(caseIds.length),
  aggregate_layer_2_metered_api_cash_usd: z.number().finite(),
}).strict();

const packet = z.object({
  schema: z.literal("JAI-P3-C2-DECISION-EVIDENCE-PACKET-v1"),
  case_id: caseId,
  case_input: caseInput,
  case_record_blob: gitOid,
  bindings: z.object({
    "002": receiptRef,
    "009": receiptRef,
    "012": z.object({ open: receiptRef, close: receiptRef }).strict(),
    "004": receiptRef,
    "006": receiptRef,
    "007": receiptRef,
    "014": receiptRef,
  }).strict(),
}).strict();

type Run = z.infer<typeof run>;
type Window = ReturnType<typeof verifyClosedWindow>;
type Audit = ReturnType<typeof auditLedger>;
type CaseId = z.infer<typeof caseId>;
type Arm = z.infer<typeof arm>;

function inputDigest(input: string) {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

function reconstruct(input: unknown, record: Run, window: Window, audit: Audit): boolean {
  const parsed = packet.safeParse(input);
  if (!parsed.success) return false;
  try {
    const { case_id, case_input, case_record_blob, bindings } = parsed.data;
    const blob = evidenceBlob(record);
    requireC2(case_id === record.case_id && inputDigest(case_input) === record.case_input_sha256 &&
      case_record_blob === blob, "C2_PACKET_CASE");
    requireC2(canonicalJson(bindings["012"]) === canonicalJson(window.references), "C2_PACKET_WINDOW");
    const { builder, verifier } = window.opening.scope;
    const authors = {
      "002": ["builder", builder.principal_id, builder.actor_id],
      "009": ["builder", builder.principal_id, builder.actor_id],
      "004": ["builder", builder.principal_id, builder.actor_id],
      "006": ["verifier", verifier.principal_id, verifier.actor_id],
      "007": ["control-thread", controlPrincipal, controlPrincipal],
      "014": ["builder", builder.principal_id, builder.actor_id],
    } as const;
    for (const key of ["002", "009", "004", "006", "007", "014"] as const) {
      const event = audit.read(bindings[key], key);
      const [role, principal, actor] = authors[key];
      requireC2(audit.usable(event.event_id) && event.writer_role === role && event.principal_id === principal && event.actor_id === actor &&
        citesEvidence(event, blob), "C2_PACKET_EVIDENCE_" + key);
      requireC2(Date.parse(event.timestamp) >= Date.parse(record.clock.founder_clock.start), "C2_PACKET_TIME_" + key);
      if (key === "009") {
        requireC2(event.founder_minutes_status === record.clock.founder_minutes_status &&
          event.observed_founder_minutes === record.clock.observed_founder_minutes &&
          canonicalJson(event.founder_clock) === canonicalJson(record.clock.founder_clock) &&
          Date.parse(event.timestamp) >= Date.parse(record.clock.founder_clock.stop), "C2_PACKET_CLOCK");
      }
    }
    return window.sod && window.withinGrant && record.builder_actor_id === builder.actor_id &&
      record.verifier_actor_id === verifier.actor_id && !outsideGrant(record.used_capabilities) &&
      record.credential_reach.length === 0;
  } catch {
    return false;
  }
}

function medianTwice(times: number[]) {
  const sorted = [...times].sort((a, b) => a - b);
  return BigInt(sorted[1]) + BigInt(sorted[2]);
}

function practicalValue(manual: bigint, spool: bigint) {
  const scaled = spool * BigInt(100);
  if (scaled <= manual * BigInt(thresholds.T1.supported)) return "SUPPORTED";
  if (scaled <= manual * BigInt(thresholds.T1.partial)) return "PARTIAL";
  return "NOT_SUPPORTED";
}

interface ScoreInput {
  seal: Uint8Array;
  markdown: string;
  reveal: Reveal;
  window: unknown;
  results: Uint8Array;
  // Packet bytes come independently from the Verifier. The ledger supplies their provenance.
  packets: ReadonlyMap<CaseId, Uint8Array>;
}

export function scoreC2(input: ScoreInput, trusted: TrustedLedger) {
  const study = verifyReveal(input.seal, input.markdown, input.reveal);
  const audit = auditLedger(trusted);
  const window = verifyClosedWindow(input.window, study, audit, trusted.registry);
  const observed = result.parse(c2Json(input.results));
  const failures = [...audit.failures];
  if (!window.sod) failures.push("SOD-001:window");
  if (!window.withinGrant) failures.push("C2_CAPABILITY:window");
  const perArm: Record<Arm, { times: number[]; criticalMisses: number }> = {
    M: { times: [], criticalMisses: 0 },
    S: { times: [], criticalMisses: 0 },
  };
  const cases = observed.runs.map((record, index) => {
    const id = caseIds[index];
    const { builder, verifier } = window.opening.scope;
    requireC2(record.case_id === id && record.arm === study.assignments[index].arm &&
      record.relay === (record.arm === "M" ? "CLIPBOARD" : "B1+B2+B3/T0"), "C2_RUN_ASSIGNMENT");
    requireC2(record.case_input_sha256 === inputDigest(study.cases[index].case_input), "C2_RUN_INPUT");
    const activeMs = activeMilliseconds(record.clock, window);
    requireC2(record.cost.layer_4_founder_minutes_non_cash === record.clock.observed_founder_minutes, "C2_COST_CLOCK");
    if (record.builder_actor_id !== builder.actor_id || record.verifier_actor_id !== verifier.actor_id) {
      failures.push("SOD-001:" + id);
    }
    if (outsideGrant(record.used_capabilities)) failures.push("C2_CAPABILITY:" + id);
    if (record.credential_reach.length > 0) failures.push("C2_CREDENTIAL_REACH:" + id);

    const missed = study.answers[index].defects.filter(defect => {
      const relevant = record.findings.filter(f => f.clause_id === defect.clause_id && f.defect_class === defect.defect_class);
      return record.disposition === "APPROVE" || relevant.some(f => f.disposition === "DISMISS") ||
        !relevant.some(f => f.disposition === "REMEDIATE" && f.remediation_code === defect.required_remediation_code);
    }).map(defect => defect.defect_id);
    perArm[record.arm].times.push(activeMs);
    perArm[record.arm].criticalMisses += missed.length;
    let reconstructable = false;
    const bytes = input.packets.get(id);
    if (bytes) {
      try { reconstructable = reconstruct(c2Json(bytes), record, window, audit); } catch { /* Malformed packet. */ }
    }
    return { case_id: id, arm: record.arm, active_ms: activeMs, critical_miss_ids: missed, reconstructable };
  });

  const manual = medianTwice(perArm.M.times), spool = medianTwice(perArm.S.times);
  const T1 = practicalValue(manual, spool);
  const T2 = failures.length > 0 ? "INTEGRITY_FAIL" : "PASS";
  const T3 = perArm.S.criticalMisses - perArm.M.criticalMisses > thresholds.T3.max_spool_miss_delta ? "QUALITY_GUARD" : "PASS";
  const reconstructableCount = cases.filter(row => row.reconstructable).length;
  const T4 = reconstructableCount < thresholds.T4.minimum_reconstructed ? "EVIDENCE_CLAIM_REJECTED" : "PASS";
  const zero = thresholds.T5.layer_2_metered_api_cash_usd;
  const T5 = observed.aggregate_layer_2_metered_api_cash_usd === zero &&
    observed.runs.every(row => row.cost.layer_2_metered_api_cash_usd === zero) ? "PASS" : "LAYER_2_COST_FAIL";

  const adjusted = T1 === "SUPPORTED" && T3 === "QUALITY_GUARD" ? "PARTIAL" : T1;
  const outcome = T2 !== "PASS" ? T2 : T5 !== "PASS" ? T5 : T4 !== "PASS" ? T4 : adjusted;
  const disposition = T2 !== "PASS" || T5 !== "PASS" ? "REFER_CLOSED_NO_GO" :
    outcome === "NOT_SUPPORTED" ? "ELIGIBLE_FOR_HUMAN_CLOSED_ACCEPTED" : null;
  return {
    T1, T2, T3, T4, T5, outcome, disposition,
    median_active_ms: { M: Number(manual) / 2, S: Number(spool) / 2 },
    critical_misses: { M: perArm.M.criticalMisses, S: perArm.S.criticalMisses },
    reconstructable_count: reconstructableCount,
    historical_w1: audit.historicalW1,
    integrity_failures: failures,
    cases,
  };
}
