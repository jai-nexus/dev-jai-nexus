import { createHash } from "node:crypto";
import { canonicalJson } from "../../../../scripts/validate-package-format-2.mjs";
import { evaluateA3InferenceGate, type A3InferenceEnvironment } from "../motionKernel/a3-inference-gates";

export const gateIds = [
  "SYN-GATE-001", "SYN-GATE-002", "SYN-GATE-003", "SYN-GATE-004", "SYN-GATE-005",
  "SYN-GATE-006", "SYN-GATE-007", "SYN-GATE-008", "SYN-GATE-009", "SYN-GATE-010",
] as const;

type Fields = Record<string, unknown>;

export interface PreflightContext {
  nowUtc: string;
  routeId: string;
  repository: string;
  program: string;
  lane: string;
  base: string;
  operator: string;
  confirmationId: string;
  usedConfirmations: ReadonlySet<string>;
  pinnedEvidence: Readonly<Record<string, string>>;
}

const gateNames = ["presence", "scope", "doctrine", "validation", "decision", "capability",
  "bounds", "confirmation", "recovery", "audit"] as const;
type GateName = (typeof gateNames)[number];
const pin = /^[a-f0-9]{64}(?![\s\S])/;
const commit = /^[a-f0-9]{40}(?![\s\S])/;
const text = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

function closed(value: unknown, fields: readonly string[]): value is Fields {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
}

function instant(value: unknown): number {
  if (typeof value !== "string") return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value ? time : NaN;
}

function fresh(value: unknown, now: number): boolean {
  const time = instant(value);
  return time <= now && now - time <= 5 * 60_000;
}

function proof(value: unknown): boolean {
  return typeof value === "string" && pin.test(value);
}

export function pinPreflightEvidence(value: unknown): string {
  return createHash("sha256").update("JAI-B2-PREFLIGHT-v1\0").update(canonicalJson(value)).digest("hex");
}

export function evaluatePreflight(input: unknown, expected: PreflightContext, env: A3InferenceEnvironment) {
  const evidence = closed(input, gateNames) ? input : undefined;
  const now = instant(expected.nowUtc);
  function check(name: GateName, fields: string[], evaluate: (value: Fields) => boolean): boolean {
    if (!evidence) return false;
    const value = evidence[name];
    if (!closed(value, fields)) return false;
    try {
      return Object.hasOwn(expected.pinnedEvidence, name) &&
        expected.pinnedEvidence[name] === pinPreflightEvidence(value) && evaluate(value);
    } catch {
      return false;
    }
  }
  const passed = [
    check("presence", ["operator", "observedAt", "presenceProof"], v =>
      text(expected.operator) && v.operator === expected.operator && fresh(v.observedAt, now) && proof(v.presenceProof)),
    check("scope", ["routeId", "repository", "program", "lane", "base", "action"], v =>
      text(expected.routeId) && v.routeId === expected.routeId &&
      text(expected.repository) && v.repository === expected.repository &&
      text(expected.program) && v.program === expected.program &&
      text(expected.lane) && v.lane === expected.lane && commit.test(expected.base) &&
      v.base === expected.base && v.action === "MOCK_TWO_SEAT"),
    check("doctrine", ["baseline", "reviewed", "compatible"], v =>
      proof(v.baseline) && v.reviewed === true && v.compatible === true),
    check("validation", ["artifact", "reviewer", "result"], v =>
      proof(v.artifact) && text(v.reviewer) && v.result === "PASS"),
    check("decision", ["routeId", "principal", "action", "decisionProof"], v =>
      v.routeId === expected.routeId && v.principal === "CONTROL_THREAD" &&
      v.action === "MOCK_TWO_SEAT" && proof(v.decisionProof)),
    check("capability", ["mode", "capabilities", "spend"], v =>
      v.mode === "mock" && Array.isArray(v.capabilities) && v.capabilities.length === 0 && v.spend === 0 &&
      evaluateA3InferenceGate({ env, mode: "mock", phase: "request" }).allowed),
    check("bounds", ["repository", "base", "network", "timeoutMs", "rollback"], v =>
      v.repository === expected.repository && v.base === expected.base && v.network === "LOCAL_ONLY" &&
      typeof v.timeoutMs === "number" && Number.isSafeInteger(v.timeoutMs) &&
      v.timeoutMs > 0 && v.timeoutMs <= 30_000 && v.rollback === "DISPOSABLE_FIXTURE"),
    check("confirmation", ["id", "routeId", "operator", "confirmedAt", "expiresAt"], v =>
      text(expected.confirmationId) && v.id === expected.confirmationId &&
      !expected.usedConfirmations.has(expected.confirmationId) && v.routeId === expected.routeId &&
      v.operator === expected.operator && fresh(v.confirmedAt, now) &&
      instant(v.expiresAt) > now && instant(v.expiresAt) - instant(v.confirmedAt) <= 5 * 60_000),
    check("recovery", ["owner", "restorePoint", "procedure"], v =>
      v.owner === expected.operator && v.restorePoint === expected.base && v.procedure === "REMOVE_FIXTURE"),
    check("audit", ["routeId", "sink", "expectReceipts", "recordAuthority"], v =>
      v.routeId === expected.routeId && v.sink === "LOCAL_FIXTURE" && v.expectReceipts === true &&
      v.recordAuthority === false),
  ];
  const gates = gateIds.map((id, i) => ({ id, passed: passed[i] }));
  return { allowed: passed.every(Boolean), gates, liveCapabilities: "CLOSED", authorityGranted: false } as const;
}
