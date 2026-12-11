import { z } from "zod";
import { sessionModel } from "../../../../scripts/lib/jai-handle.mjs";
import { canonicalJson } from "../../../../scripts/validate-package-format-2.mjs";
import { auditLedger, citesEvidence, controlPrincipal, evidenceBlob, receiptRef, validWriter, type TrustedLedger } from "./ledger";
import { clockParameters, digest, instant, label, requireC2, verifyReveal, type Reveal } from "./protocol";

const capabilities = ["SYN-CAP-001", "SYN-CAP-002", "SYN-CAP-003"];
const station = z.object({ seat: label, principal_id: label, actor_id: label, family: label, model: label }).strict();
const scope = z.object({
  seal_id: digest,
  window_id: label,
  topology: z.literal("two-seat"),
  device: z.literal("desktop-ingram"),
  grant: z.literal("D-3"),
  capabilities: z.array(label),
  builder: station,
  verifier: station,
  gate: z.object({ seat: z.literal("CONTROL_THREAD"), principal_id: z.literal(controlPrincipal) }).strict(),
}).strict();
const event = z.object({ receipt: receiptRef, scope }).strict();
const pair = z.object({ open: event, close: event }).strict();

type Audit = ReturnType<typeof auditLedger>;
type VerifiedStudy = ReturnType<typeof verifyReveal>;

function boundEvent(row: z.infer<typeof event>, action: "open" | "close", audit: Audit) {
  const record = audit.read(row.receipt, "012");
  requireC2(record.writer_role === "control-thread" && record.principal_id === controlPrincipal &&
    record.actor_id === controlPrincipal && citesEvidence(record, evidenceBlob({ action, scope: row.scope })),
  "C2_WINDOW_RECEIPT");
  return Date.parse(record.timestamp);
}

function verifyOpening(input: unknown, study: VerifiedStudy, audit: Audit, registry: TrustedLedger["registry"]) {
  const opening = event.parse(input);
  const openedAt = boundEvent(opening, "open", audit);
  requireC2(opening.scope.seal_id === study.sealId && openedAt > study.sealedAt, "C2_WINDOW_PRE_RUN");
  const { builder, verifier, capabilities: granted } = opening.scope;
  const sod = builder.seat === "JAI::DEV::BUILDER" && verifier.seat === "JAI::DEV::VERIFIER" &&
    builder.family === "OpenAI" && verifier.family === "Anthropic" &&
    builder.principal_id !== verifier.principal_id && builder.actor_id !== verifier.actor_id &&
    builder.model === sessionModel(builder.actor_id) && verifier.model === sessionModel(verifier.actor_id) &&
    validWriter(registry, "builder", builder.principal_id, builder.actor_id) &&
    validWriter(registry, "verifier", verifier.principal_id, verifier.actor_id);
  const withinGrant = granted.every(capability => capabilities.includes(capability));
  requireC2(capabilities.every(capability => granted.includes(capability)) &&
    new Set(granted).size === granted.length, "C2_WINDOW_GRANT");
  return { opening, openedAt, sod, withinGrant };
}

/** Offline pre-run check against an independently pinned opening, before any case starts. */
export function checkPreRunOpening(seal: Uint8Array, markdown: string, reveal: Reveal, input: unknown, trusted: TrustedLedger) {
  const study = verifyReveal(seal, markdown, reveal);
  const audit = auditLedger(trusted);
  const result = verifyOpening(input, study, audit, trusted.registry);
  requireC2(result.sod && result.withinGrant && audit.failures.length === 0, "C2_OPENING_INTEGRITY");
  return result;
}

export function verifyClosedWindow(input: unknown, study: VerifiedStudy, audit: Audit, registry: TrustedLedger["registry"]) {
  const { open, close } = pair.parse(input);
  const verified = verifyOpening(open, study, audit, registry);
  const closedAt = boundEvent(close, "close", audit);
  requireC2(closedAt > verified.openedAt && canonicalJson(open.scope) === canonicalJson(close.scope), "C2_WINDOW_PAIR");
  return { ...verified, closedAt, references: { open: open.receipt, close: close.receipt } };
}

export const clockSchema = z.object({
  founder_clock: z.object({
    start: instant,
    stop: instant,
    excluded_idle_seconds: z.number().int().nonnegative().safe(),
    source: z.literal("SELF_REPORTED"),
  }).strict(),
  founder_minutes_status: z.literal("MEASURED"),
  observed_founder_minutes: z.number().finite().positive(),
}).strict();

export function activeMilliseconds(clock: z.infer<typeof clockSchema>, window: { openedAt: number; closedAt: number }) {
  const { start, stop, excluded_idle_seconds } = clock.founder_clock;
  const startMs = Date.parse(start), stopMs = Date.parse(stop);
  requireC2(startMs >= window.openedAt && stopMs <= window.closedAt, "C2_CLOCK_WINDOW");
  const idle = excluded_idle_seconds * clockParameters.milliseconds_per_second;
  const net = stopMs - startMs - idle;
  requireC2(Number.isSafeInteger(idle) && Number.isSafeInteger(net) && net > 0, "C2_CLOCK_DURATION");
  requireC2(Math.abs(net / clockParameters.milliseconds_per_minute - clock.observed_founder_minutes) <=
    clockParameters.observed_minutes_tolerance, "C2_CLOCK_MINUTES");
  return net;
}

export function outsideGrant(used: readonly string[]): boolean {
  return used.some(capability => !capabilities.includes(capability));
}
