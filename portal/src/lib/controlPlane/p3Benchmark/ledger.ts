import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { isAddressOnly } from "../../../../scripts/lib/jai-handle.mjs";
import { canonicalJson, readWriterRegistryAt, receiptHash, registryWriterContext } from "../../../../scripts/validate-package-format-2.mjs";
import { blobId } from "../motionKernel/c2-ledger-snapshot";
import { b3, c2Json, contract, digest, eventId, gitOid, identity, instant, label, requireC2, thresholds, w1Ends } from "./protocol";

export const receiptClasses = {
  "002": "B9-CLASS-002 / OBSERVATION_RECEIPT",
  "004": "B9-CLASS-004 / DELIVERY_RECEIPT",
  "005": "B9-CLASS-005 / DECISION_RECEIPT",
  "006": "B9-CLASS-006 / INDEPENDENT_VERIFICATION_RECEIPT",
  "007": "B9-CLASS-007 / CONTROL_ACCEPTANCE_RECEIPT",
  "009": "B9-CLASS-009 / EXECUTION_RECEIPT",
  "011": "B9-CLASS-011 / LIFECYCLE_TRANSITION_RECEIPT",
  "012": "B9-CLASS-012 / RUNTIME_ACTIVATION_RECEIPT",
  "014": "B9-CLASS-014 / DEMONSTRATION_RECEIPT",
} as const;
export const controlPrincipal = "Jerry Ingram";
const contractPath = ".nexus/programs/" + identity.corpus_id + "/" + identity.motion_id +
  "/" + identity.program_slug + "/lanes/C2/contract.yaml";
const source = z.object({ path: label, source_commit: gitOid, source_blob: gitOid }).strict();
const receipt = z.object({
  document_kind: z.literal("ledger_event"),
  package_format: z.literal(2),
  corpus_id: z.literal(identity.corpus_id),
  motion_id: z.literal(identity.motion_id),
  program_code: z.literal(identity.program_code),
  program_id: z.literal(identity.program_slug),
  program_slug: z.literal(identity.program_slug),
  lane_coordinate: label,
  event_id: eventId,
  timestamp: instant,
  writer_role: label,
  principal_id: label,
  actor_id: label,
  receipt_class: z.string().regex(/^B9-CLASS-0(?:0[1-9]|1[0-4]) \/ [A-Z_]+(?![\s\S])/),
  authority_granted: z.literal(false),
  contract_source: source,
  evidence: z.array(source).min(1),
  human_attestation: z.unknown().optional(),
}).passthrough();
type Receipt = z.infer<typeof receipt>;
const fingerprintPattern = /^SHA256:[A-Za-z0-9+/]{43}(?![\s\S])/;
const attestation = z.object({
  scheme: z.literal("SSH-SIG-V1"),
  namespace: z.literal("jai-receipt-v1"),
  signer_principal: z.literal(controlPrincipal),
  signer_key_fingerprint: z.string().regex(fingerprintPattern),
  attested_payload_hash: digest,
  signature: z.string().regex(/^-----BEGIN SSH SIGNATURE-----\n[A-Za-z0-9+/=\n]+-----END SSH SIGNATURE-----\n?(?![\s\S])/u),
}).strict();

export const receiptRef = z.object({ event_id: eventId, receipt_hash: digest }).strict();
type ReceiptRef = z.infer<typeof receiptRef>;

export type TrustedLedger = {
  // Supply the complete independently pinned P3 ledger snapshot, including W1 history.
  receipts: readonly { bytes: Uint8Array; receipt_hash: string }[];
  registry: ReturnType<typeof readWriterRegistryAt>;
  allowedSigners: string;
};

function registeredSigner(allowedSigners: string, fingerprint: string) {
  const matches = allowedSigners.split(/\r?\n/u).map(line => line.trim()).filter(line => {
    if (!line || line.startsWith("#")) return false;
    const match = /^"Jerry Ingram"[ \t]+(?:namespaces="jai-receipt-v1"[ \t]+)?((?:ssh-ed25519|sk-ssh-ed25519@openssh\.com))[ \t]+([A-Za-z0-9+/]+={0,2})(?:[ \t]+[^\r\n]*)?$/u.exec(line);
    if (!match) return false;
    const key = Buffer.from(match[2], "base64");
    return key.toString("base64") === match[2] &&
      "SHA256:" + createHash("sha256").update(key).digest("base64").replace(/=+$/u, "") === fingerprint;
  });
  return matches.length === 1 ? matches[0] : undefined;
}

function sshKeygen(args: string[], stdin: number | "ignore" = "ignore") {
  const result = spawnSync("ssh-keygen", args, {
    stdio: [stdin, "pipe", "pipe"], encoding: "utf8", timeout: 10_000, windowsHide: true, maxBuffer: 1024 * 1024,
  });
  requireC2(!result.error && result.signal === null && Number.isInteger(result.status), "C2_SSH_KEYGEN_UNAVAILABLE");
  return result;
}

function requireSshKeygen() {
  const help = sshKeygen(["-?"]);
  const unknown = sshKeygen(["-Y", "jai-capability-probe"]);
  requireC2(/-Y sign\b/u.test(help.stdout + help.stderr) && /-Y verify\b/u.test(help.stdout + help.stderr) &&
    /Unsupported operation for -Y/u.test(unknown.stdout + unknown.stderr), "C2_SSH_KEYGEN_UNAVAILABLE");
}

function verifySshAttestation(doc: Receipt, allowedSigners: string) {
  const { human_attestation, ...payload } = doc;
  const result = attestation.safeParse(human_attestation);
  if (!result.success || result.data.attested_payload_hash !== receiptHash(payload)) return false;
  const { signature, signer_key_fingerprint, attested_payload_hash } = result.data;
  const signer = registeredSigner(allowedSigners, signer_key_fingerprint);
  if (!signer) return false;
  const dir = mkdtempSync(join(tmpdir(), "jai-c2-verify-"));
  try {
    const trusted = join(dir, "allowed_signers"), signed = join(dir, "receipt.sig");
    writeFileSync(trusted, signer + "\n", { flag: "wx", mode: 0o600 });
    writeFileSync(signed, signature, { flag: "wx", mode: 0o600 });
    // OpenSSH can reject malformed armor before reading stdin. A regular
    // file lets it return its verification status without a pipe write error.
    const digestFile = join(dir, "digest");
    writeFileSync(digestFile, attested_payload_hash, { flag: "wx", mode: 0o600 });
    const stdin = openSync(digestFile, "r");
    try {
      return sshKeygen(["-Y", "verify", "-f", trusted, "-I", controlPrincipal,
        "-n", "jai-receipt-v1", "-s", signed], stdin).status === 0;
    } finally {
      closeSync(stdin);
    }
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

export function validWriter(registry: TrustedLedger["registry"], role: string, principal: string, actor: string) {
  try {
    registryWriterContext(registry, role, principal, actor);
    return true;
  } catch {
    return false;
  }
}

export function auditLedger(trusted: TrustedLedger) {
  const records = new Map<string, { event: Receipt; hash: string }>();
  const failures: string[] = [], historicalW1: string[] = [];
  const invalid = new Set<string>();
  let probedSshKeygen = false;
  for (const { bytes, receipt_hash } of trusted.receipts) {
    const event = receipt.parse(c2Json(bytes));
    requireC2(receiptHash(event) === receipt_hash, "C2_LEDGER_PIN");
    requireC2(!records.has(event.event_id), "C2_DUPLICATE_RECEIPT");
    records.set(event.event_id, { event, hash: receipt_hash });

    const signer = (event.human_attestation as { signer_principal?: unknown } | undefined)?.signer_principal;
    if (!validWriter(trusted.registry, event.writer_role, event.principal_id, event.actor_id) || isAddressOnly(signer)) {
      failures.push("SOD-001:" + event.event_id);
      invalid.add(event.event_id);
    }
    if (event.writer_role !== "control-thread" ||
        !thresholds.T2.governed_classes.includes(event.receipt_class.slice(9, 12))) continue;

    const timestamp = Date.parse(event.timestamp);
    const hasAttestation = event.human_attestation !== undefined;
    if (hasAttestation && !probedSshKeygen) {
      requireSshKeygen();
      probedSshKeygen = true;
    }
    const invalidAttestation = hasAttestation ? !verifySshAttestation(event, trusted.allowedSigners) :
      timestamp > Date.parse(b3.timestamp);
    if (invalidAttestation) {
      failures.push("C2_ATTESTATION:" + event.event_id);
      invalid.add(event.event_id);
    }
    if (!hasAttestation && timestamp < Date.parse(w1Ends)) historicalW1.push(event.event_id);
  }
  return {
    failures, historicalW1,
    usable: (id: string) => !invalid.has(id),
    read(ref: ReceiptRef, expectedClass: keyof typeof receiptClasses) {
      const record = records.get(ref.event_id);
      requireC2(record && record.hash === ref.receipt_hash && record.event.receipt_class === receiptClasses[expectedClass] &&
        record.event.lane_coordinate === identity.lane_coordinate &&
        record.event.contract_source.path === contractPath && record.event.contract_source.source_blob === contract,
      "C2_RECEIPT_BINDING_" + expectedClass);
      return record.event;
    },
  };
}

export function evidenceBlob(payload: unknown): string {
  return blobId(Buffer.from(canonicalJson(payload) + "\n"));
}

export function citesEvidence(event: Receipt, blob: string): boolean {
  return event.evidence.some(source => source.source_blob === blob);
}
