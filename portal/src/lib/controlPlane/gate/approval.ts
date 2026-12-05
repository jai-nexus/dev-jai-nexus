import { randomBytes } from "node:crypto";
import { assertWriterIdentity, canonicalJson, receiptHash } from "../../../../scripts/validate-package-format-2.mjs";
import { validatePacket, type Packet } from "../receiptLedger/packetContract";

export const principal = "Jerry Ingram";
export const namespace = "jai-receipt-v1";
export const programSlug = "jai-founder-developer-workflow-pilot-v0";
export const programPath = "corpus-v1/motion-0248/" + programSlug;
const hexSha = /^[a-f0-9]{40}(?![\s\S])/;
const sourcePath = /^[a-zA-Z0-9._/-]+(?![\s\S])/;
const hexDigest = /^[a-f0-9]{64}(?![\s\S])/;
const ulidPattern = /^[0-7][0-9A-HJKMNP-TV-Z]{25}(?![\s\S])/;
const lanePattern = /^[A-C][1-9][0-9]?(?![\s\S])/;
const fingerprint = /^SHA256:[A-Za-z0-9+/]{43}(?![\s\S])/;
const signaturePattern = /^-----BEGIN SSH SIGNATURE-----\n[A-Za-z0-9+/=\n]+-----END SSH SIGNATURE-----\n?(?![\s\S])/;

const dispositions = {
  APPROVE: { receipt_class: "B9-CLASS-007 / CONTROL_ACCEPTANCE_RECEIPT", lane_status: "ACCEPTED", rework_count_delta: 0 },
  HOLD: { receipt_class: "B9-CLASS-005 / DECISION_RECEIPT", lane_status: "HOLD", rework_count_delta: 0 },
  REWORK: { receipt_class: "B9-CLASS-005 / DECISION_RECEIPT", lane_status: "REWORK", rework_count_delta: 1 },
} as const;
export type Decision = keyof typeof dispositions;
export type Source = { path: string; source_commit: string; source_blob: string };
export type Previous = { timestamp: string; event_id: string; hash: string };
export const deliveryClass = "B9-CLASS-004 / DELIVERY_RECEIPT";
export const verificationClass = "B9-CLASS-006 / INDEPENDENT_VERIFICATION_RECEIPT";
export const acceptanceClass = dispositions.APPROVE.receipt_class;
export type StageReceipt = {
  writer_role: string; lane_coordinate: string; receipt_class: string; lane_status: string;
  timestamp: string; contract_source: Source;
};
export type ApprovalPrerequisites = {
  contractBlob: string;
  delivery?: StageReceipt;
  verification?: StageReceipt;
  dependencies: readonly { lane: string; latest?: StageReceipt }[];
};

export function exactBase(value: string) {
  if (!hexSha.test(value)) throw new Error("Expected exact commit SHA");
  return value;
}

export function decisionOf(value: string): Decision {
  if (!Object.hasOwn(dispositions, value)) throw new Error("Expected APPROVE, HOLD, or REWORK");
  return value as Decision;
}

export function laneContract(lane: string) {
  if (!lanePattern.test(lane)) throw new Error("Invalid lane coordinate");
  return ".nexus/programs/" + programPath + "/lanes/" + lane + "/contract.yaml";
}

export function evidencePath(value: string) {
  const lower = value.toLowerCase();
  if (!sourcePath.test(value) || value.split("/").some(part => part === "" || part === "." || part === "..") ||
      lower.startsWith("config/quarantine/") || lower.startsWith("chambers/chamber-a/") ||
      lower.startsWith(".nexus/conjectures/") || lower.includes("chamber-a-7of7-seal") ||
      lower.split("/").includes("jai-exploration") ||
      lower === "docs/reference/q4m12y26-p3-a1-chamber-a-quarantine-manifest-v0.md") {
    throw new Error("Path is not admissible Git evidence");
  }
  return value;
}

function instant(value: unknown) {
  if (typeof value !== "string") throw new Error("Expected a UTC timestamp");
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== value) throw new Error("Expected an exact UTC timestamp");
  return ms;
}

export function assertApprovalPrerequisites(lane: string, timestamp: string, prerequisites?: ApprovalPrerequisites, previous?: Previous) {
  if (!prerequisites) throw new Error("Missing pinned approval prerequisites");
  const { contractBlob, delivery, verification, dependencies } = prerequisites;
  if (!delivery || delivery.receipt_class !== deliveryClass ||
      delivery.writer_role !== "builder" || delivery.lane_coordinate !== lane)
    throw new Error("APPROVE requires a Builder 004 for " + lane);
  if (!verification || verification.receipt_class !== verificationClass ||
      verification.writer_role !== "verifier" || verification.lane_coordinate !== lane ||
      verification.lane_status !== "VERIFIED")
    throw new Error("APPROVE requires a VERIFIED Verifier 006 for " + lane);
  if (delivery.contract_source.source_blob !== contractBlob || verification.contract_source.source_blob !== contractBlob)
    throw new Error("APPROVE requires both receipts to bind the contract at proposal head");
  const approvalTime = instant(timestamp);
  if (previous && instant(previous.timestamp) >= approvalTime)
    throw new Error("APPROVE must be strictly after the latest control-thread receipt");
  const verifiedAt = instant(verification.timestamp);
  if (instant(delivery.timestamp) >= verifiedAt)
    throw new Error("APPROVE requires a Verifier 006 strictly after the latest Builder 004");
  if (verifiedAt >= approvalTime)
    throw new Error("APPROVE must be strictly after the Verifier 006");
  for (const { lane: dependency, latest } of dependencies) {
    if (!latest || latest.writer_role !== "control-thread" || latest.lane_coordinate !== dependency ||
        latest.receipt_class !== acceptanceClass || latest.lane_status !== "ACCEPTED")
      throw new Error("APPROVE requires the latest control-thread receipt to accept dependency " + dependency);
    if (instant(latest.timestamp) >= approvalTime)
      throw new Error("APPROVE must be strictly after acceptance of dependency " + dependency);
  }
}

function foundClock(value: unknown) {
  if (value === undefined) return { founder_minutes_status: "UNMEASURED", observed_founder_minutes: null } as const;
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a spool founder clock");
  const clock = value as Record<string, unknown>;
  const keys = ["start", "stop", "excluded_idle_seconds", "source"];
  if (Object.keys(clock).length !== keys.length || !keys.every(key => Object.hasOwn(clock, key)) ||
      clock.source !== "SPOOL_INSTRUMENTED" || typeof clock.excluded_idle_seconds !== "number" ||
      !Number.isSafeInteger(clock.excluded_idle_seconds) || clock.excluded_idle_seconds < 0) throw new Error("Invalid spool founder clock");
  const minutes = (instant(clock.stop) - instant(clock.start) - clock.excluded_idle_seconds * 1000) / 60_000;
  if (!(minutes > 0)) throw new Error("Founder clock must contain positive active time");
  return { founder_clock: clock, founder_minutes_status: "MEASURED", observed_founder_minutes: minutes } as const;
}

function makeUlid(ms: number) {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const thirtyTwo = BigInt(32);
  let time = BigInt(ms) * (BigInt(2) ** BigInt(80)) + BigInt("0x" + randomBytes(10).toString("hex"));
  let id = "";
  for (let i = 0; i < 26; i++) {
    id = alphabet[Number(time % thirtyTwo)] + id;
    time /= thirtyTwo;
  }
  return id;
}

export function prepareApproval(input: {
  lane: string; decision: Decision; contract: Source; evidence: readonly Source[];
  contractCommittedAt: string; timestamp: string; previous?: Previous; clock?: unknown;
  prerequisites?: ApprovalPrerequisites;
}) {
  const ms = instant(input.timestamp);
  if (ms < instant(input.contractCommittedAt)) throw new Error("Approval predates its contract");
  const previous = input.previous;
  if (previous && (ms <= instant(previous.timestamp) ||
      !ulidPattern.test(previous.event_id) || !hexDigest.test(previous.hash))) throw new Error("Invalid approval predecessor");
  if (input.contract.path !== laneContract(input.lane)) throw new Error("Contract does not match the approval lane");
  if (input.decision === "APPROVE") assertApprovalPrerequisites(input.lane, input.timestamp, input.prerequisites);
  if (!input.evidence.length) throw new Error("Approval requires explicit evidence");
  for (const source of [input.contract, ...input.evidence]) {
    evidencePath(source.path);
    exactBase(source.source_commit);
    exactBase(source.source_blob);
  }
  const event = {
    document_kind: "ledger_event", package_format: 2, format_revision: "2.1", corpus_id: "corpus-v1",
    motion_id: "motion-0248", program_code: "Q4M12Y26-P3", program_id: programSlug, program_slug: programSlug,
    lane_coordinate: input.lane, actor_id: principal, principal_id: principal, writer_role: "control-thread",
    authority_granted: false, timestamp: input.timestamp, event_id: makeUlid(ms),
    prev_ledger_entry_hash: previous?.hash ?? null, contract_source: input.contract, evidence: input.evidence,
    ...dispositions[decisionOf(input.decision)], ...foundClock(input.clock),
  } as const;
  if (previous && event.event_id <= previous.event_id) throw new Error("Non-increasing approval ULID");
  return event;
}

export function signerFingerprint(value: string) {
  if (!fingerprint.test(value)) throw new Error("Expected a registered SSH SHA-256 fingerprint");
  return value;
}

export function digestBytes(digest: string) {
  if (!hexDigest.test(digest)) throw new Error("Expected a lowercase SHA-256 digest");
  return Buffer.from(digest, "ascii");
}

export function attachSignature(event: ReturnType<typeof prepareApproval>, keyFingerprint: string, signature: string) {
  if (!signaturePattern.test(signature)) throw new Error("Invalid OpenSSH signature envelope");
  return { ...event, human_attestation: {
    scheme: "SSH-SIG-V1", namespace, signer_principal: principal,
    signer_key_fingerprint: signerFingerprint(keyFingerprint), attested_payload_hash: receiptHash(event), signature,
  } } as const;
}

export function checkDryRunPlan(plan: unknown) {
  if (plan === null || typeof plan !== "object" || Array.isArray(plan)) throw new Error("Expected a C1 dry-run plan");
  const candidate = plan as Record<string, unknown>;
  if (!Object.hasOwn(candidate, "seat_topology") || !Object.hasOwn(candidate, "no_execution_guarantee") ||
      candidate.seat_topology !== "two-seat" || candidate.no_execution_guarantee !== true) {
    throw new Error("C1 handoff requires a non-executing two-seat plan");
  }
  canonicalJson(plan);
}

export function signedDispatchPacket(event: ReturnType<typeof attachSignature>, plan: Source, base: string): Packet {
  if (!event.human_attestation || event.lane_coordinate !== "C1" || event.lane_status !== "ACCEPTED" ||
      event.contract_source.source_commit !== base ||
      !event.evidence.some(row => canonicalJson(row) === canonicalJson(plan))) {
    throw new Error("Dispatch requires a signed C1 approval bound to this plan");
  }
  assertWriterIdentity(event);
  const receipt = receiptHash(event);
  const envelope = { version: "jai-b3-dispatch-v1", approval: event, plan };
  const packet = {
    protocol: "JAI::PING:1.1", packet_id: "b3-dispatch-" + receipt, in_reply_to: null,
    from: "CONTROL_THREAD", to: "JAI::DEV::BUILDER", delivery_mode: "ROLE_ANYCAST", expected_base_sha: exactBase(base),
    action_scope: ["Observe signed C1 dry-run approval", Buffer.from(canonicalJson(envelope)).toString("base64url")],
    authority_from_address: false, repo_mutations_authorized: false, verifier_authority: false, merge_authorized: false,
    layer_2_spend_usd: 0,
  } as const;
  validatePacket(packet, { currentBaseSha: base });
  return packet;
}
