import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { canonicalJson, receiptHash } from "../../../../scripts/validate-package-format-2.mjs";
import { controlPrincipal, evidenceBlob, receiptClasses, type TrustedLedger } from "./ledger";
import { base, caseIds, computeCommitment, contract, identity, verifyReveal } from "./protocol";

const root = new URL("../../../../../", import.meta.url);
export const configBytes = readFileSync(new URL("config/benchmarks/q4m12y26-p3-c2-preregistration-seal-v1.json", root));
export const markdown = readFileSync(new URL("docs/reference/q4m12y26-p3-c2-preregistration-v0.md", root), "utf8");
export const bytes = (value: unknown) => Buffer.from(canonicalJson(value));
export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
export const textOf = (index: number) => "Synthetic lane input µ" + index + "\n";
export const fixtureCorpus = () => caseIds.map((case_id, index) => ({ case_id, case_input: textOf(index) }));
export const fixtureAssignment = () => caseIds.map((case_id, index) => ({ case_id, arm: index < 4 ? "M" : "S" }));
export function fixtureAnswers(seeded = [0, 1, 4, 5]) {
  return caseIds.map((case_id, index) => ({
    case_id, defects: seeded.includes(index) ? [{ defect_id: "DEFECT-" + index, severity: "CRITICAL",
      clause_id: "clause-A", defect_class: "unit-defect", required_remediation_code: "unit-repair" }] : [],
  }));
}

export function frozenFixture(corpus = fixtureCorpus(), answerKey = fixtureAnswers(), assignment = fixtureAssignment()) {
  const reveal = {
    corpus: { bytes: bytes(corpus), salt_hex: "01".repeat(32) },
    answer_key: { bytes: bytes(answerKey), salt_hex: "02".repeat(32) },
    assignment: { bytes: bytes(assignment), salt_hex: "03".repeat(32) },
  };
  const config = {
    ...JSON.parse(configBytes.toString()),
    commitments: {
      sealed_at: "2026-12-10T14:00:00.000Z",
      corpus_seal: computeCommitment("corpus", reveal.corpus.bytes, reveal.corpus.salt_hex),
      answer_key_seal: computeCommitment("answer_key", reveal.answer_key.bytes, reveal.answer_key.salt_hex),
      assignment_seal: computeCommitment("assignment", reveal.assignment.bytes, reveal.assignment.salt_hex),
    },
  };
  return { seal: bytes(config), markdown, reveal, config };
}

export const builder = {
  seat: "JAI::DEV::BUILDER", principal_id: "ChatGPT / Codex", actor_id: "JAI::DEV::BUILDER::GPT-UNIT::HIGH::2026-12-10",
  family: "OpenAI", model: "GPT-UNIT",
};
export const verifier = {
  seat: "JAI::DEV::VERIFIER", principal_id: "Claude", actor_id: "JAI::DEV::VERIFIER::CLAUDE-UNIT::HIGH::2026-12-10",
  family: "Anthropic", model: "CLAUDE-UNIT",
};
export const gate = { seat: "CONTROL_THREAD", principal_id: controlPrincipal, actor_id: controlPrincipal };

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
function uint32(value: number) {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value);
  return buffer;
}
function field(value: Buffer | string) {
  const buffer = Buffer.from(value);
  return Buffer.concat([uint32(buffer.length), buffer]);
}
const wireKey = Buffer.concat([field("ssh-ed25519"), field(publicKey.export({ format: "der", type: "spki" }).subarray(-32))]);
const identityFingerprint = "SHA256:" + createHash("sha256").update(wireKey).digest("base64").replace(/=+$/u, "");
const namespace = "jai-receipt-v1";
const allowedSigners = '"' + controlPrincipal + '" namespaces="' + namespace + '" ssh-ed25519 ' + wireKey.toString("base64") + "\n";
export function signed<T extends Record<string, unknown>>(event: T) {
  const attested_payload_hash = receiptHash(event);
  const magic = Buffer.from("SSHSIG");
  const signingContext = Buffer.concat([field(namespace), field(""), field("sha512")]);
  const dataHash = createHash("sha512").update(attested_payload_hash).digest();
  const rawSignature = sign(null, Buffer.concat([magic, signingContext, field(dataHash)]), privateKey);
  const envelope = Buffer.concat([magic, uint32(1), field(wireKey), signingContext,
    field(Buffer.concat([field("ssh-ed25519"), field(rawSignature)]))]).toString("base64");
  return { ...event, human_attestation: {
    scheme: "SSH-SIG-V1", namespace, signer_principal: controlPrincipal,
    signer_key_fingerprint: identityFingerprint, attested_payload_hash,
    signature: "-----BEGIN SSH SIGNATURE-----\n" + envelope.match(/.{1,70}/gu)!.join("\n") + "\n-----END SSH SIGNATURE-----\n",
  } };
}

const principal = {
  builder, verifier, "control-thread": gate,
};
type Role = keyof typeof principal;

export const openTime = "2026-12-10T14:01:00.000Z", closeTime = "2026-12-10T14:06:00.000Z";
const time = (offset: number) => new Date(Date.parse(openTime) + offset).toISOString();
const sourcePath = ".nexus/programs/corpus-v1/motion-0248/jai-founder-developer-workflow-pilot-v0/lanes/C2/contract.yaml";
export function makeLedger() {
  const trusted: TrustedLedger & { receipts: { bytes: Uint8Array; receipt_hash: string }[] } = {
    receipts: [],
    registry: new Map([
      [builder.principal_id, { allowed_roles: ["builder"], kind: "agent", model_family: "OpenAI", seats: [builder.seat] }],
      [verifier.principal_id, { allowed_roles: ["verifier"], kind: "agent", model_family: "Anthropic", seats: [verifier.seat] }],
      [gate.principal_id, { allowed_roles: ["control-thread"], kind: "human", seats: [gate.seat] }],
    ]),
    allowedSigners,
  };
  let sequence = 1;
  function makeEvent(code: keyof typeof receiptClasses, role: Role, timestamp: string, payload: unknown) {
    const { principal_id, actor_id } = principal[role];
    return {
      ...identity, program_id: identity.program_slug, package_format: 2, document_kind: "ledger_event",
      event_id: String(sequence++).padStart(26, "0"),
      timestamp, writer_role: role, principal_id, actor_id, receipt_class: receiptClasses[code],
      authority_granted: false, contract_source: { path: sourcePath, source_commit: base, source_blob: contract },
      evidence: [{ path: "synthetic.json", source_commit: base, source_blob: evidenceBlob(payload) }],
    };
  }
  function add(event: { event_id: string } & Record<string, unknown>) {
    const receipt_hash = receiptHash(event);
    trusted.receipts.push({ bytes: bytes(event), receipt_hash });
    return { event_id: event.event_id, receipt_hash };
  }
  return { trusted, makeEvent, add };
}

export function makeRuns(manual: number[] = [10000, 10000, 10000, 10000], spool: number[] = [5000, 5000, 5000, 5000]) {
  return caseIds.map((case_id, index) => {
    const arm = index < 4 ? "M" : "S";
    const ms = [...manual, ...spool][index];
    return {
      case_id, arm, relay: arm === "M" ? "CLIPBOARD" : "B1+B2+B3/T0",
      case_input_sha256: sha256(textOf(index)),
      builder_actor_id: builder.actor_id, verifier_actor_id: verifier.actor_id,
      clock: {
        founder_clock: { start: time(1000), stop: time(ms + 2000), excluded_idle_seconds: 1, source: "SELF_REPORTED" },
        founder_minutes_status: "MEASURED",
        observed_founder_minutes: ms / 60000,
      },
      cost: {
        layer_1_subscription_allocation: { allocation_basis: "Synthetic", monthly_subscription_usd: 200 },
        layer_2_metered_api_cash_usd: 0,
        layer_3_token_equivalent_non_cash: {
          telemetry_status: "UNOBSERVABLE_SUBSCRIPTION_SURFACE", observed_input_tokens: null, observed_output_tokens: null,
        },
        layer_4_founder_minutes_non_cash: ms / 60000,
      },
      used_capabilities: [] as string[],
      credential_reach: [] as string[],
      disposition: "HOLD",
      findings: [{ clause_id: "clause-A", defect_class: "unit-defect", remediation_code: "unit-repair", disposition: "REMEDIATE" }],
    };
  });
}

export function scoreFixture() {
  const frozen = frozenFixture();
  const study = verifyReveal(frozen.seal, frozen.markdown, frozen.reveal);
  const ledger = makeLedger();
  const scope = {
    seal_id: study.sealId, window_id: "C2-unit-window", topology: "two-seat",
    device: "desktop-ingram", grant: "D-3",
    capabilities: ["SYN-CAP-001", "SYN-CAP-002", "SYN-CAP-003"],
    builder: { ...builder }, verifier: { ...verifier }, gate: { seat: gate.seat, principal_id: gate.principal_id },
  };
  function window(open = scope, close = open, opened = openTime, closed = closeTime) {
    return {
      open: { scope: open, receipt: ledger.add(ledger.makeEvent("012", "control-thread", opened, { action: "open", scope: open })) },
      close: { scope: close, receipt: ledger.add(ledger.makeEvent("012", "control-thread", closed, { action: "close", scope: close })) },
    };
  }
  function buildInput(runs = makeRuns(), runtime = window(), aggregate = 0) {
    const packets = new Map(runs.map((record, index) => {
      const event = (code: keyof typeof receiptClasses, role: Role = "builder") => ledger.makeEvent(code, role, closeTime, record);
      const execution = ledger.add({ ...event("009"), ...record.clock });
      const packet = {
        schema: "JAI-P3-C2-DECISION-EVIDENCE-PACKET-v1",
        case_id: record.case_id,
        case_input: textOf(index),
        case_record_blob: evidenceBlob(record),
        bindings: {
          "002": ledger.add(event("002")),
          "009": execution,
          "004": ledger.add(event("004")),
          "006": ledger.add(event("006", "verifier")),
          "007": ledger.add(signed(event("007", "control-thread"))),
          "014": ledger.add(event("014")),
          "012": { open: runtime.open.receipt, close: runtime.close.receipt },
        },
      };
      return [record.case_id, bytes(packet)] as const;
    }));
    return { ...frozen, window: runtime, packets, results: bytes({ runs, aggregate_layer_2_metered_api_cash_usd: aggregate }) };
  }
  return { ...ledger, frozen, scope, window, buildInput };
}
