import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalJson } from "../receiptLedger/receiptLedger";
import { validateC1Envelope, type Envelope } from "./c1-five-slot-decision-contract";
import { replayFiveSlots } from "./c2-five-slot-replay";
import {
  blobId, contractPath, loadLedgerSnapshot, readPinnedBlob, sha256, snapshotCommit, strictJson, type ReplayPins,
} from "./c2-ledger-snapshot";
import { coldReconstructDecisionEvidencePacket, type C3DecisionEvidencePacketV1 } from "./c3-decision-evidence-packet";
import { scoreC3Study, type ArmRun, type ReconstructionInput } from "./c3-mechanical-scorer";
import { EXACT_CASE_COUNT, MEASURED_ARMS, requireC3, verifyC3Reveal } from "./c3-preregistration-protocol";

const kernel = "portal/src/lib/controlPlane/motionKernel";
export const phaseBAnchors = Object.freeze({
  sealCommit: "5c1d67f8ec0e80bef9a8d8afcf7ad4d4a4f2fd37",
  sealBlob: "82c92e5f2a60f70781bd11fcc8a766d2b7bf0950",
  lockCommit: "76342cb5fc956cfe147a840cc68741860b214c7f",
  lockBlob: "e04531ef3f2e1984ff439ea00e4d49e95e4d4a98",
  revealCommit: "6f2f91c857e2fd832bebe9ee23cde01945c33906",
  revealBlob: "6ea6ec4bfd70c8229700de816dfbf495018f9129",
  basePinsBlob: "690f3aa3c1724be689e7c33a9cc74e3e5597f5e8",
  c1Blob: "26fc10e9cee777a53ad490d50bf5356ec650e664",
  rawCellsSha256: "34e62dc0fd5c1ab44ff721366bcc9c35789bb6995fd5b958886f21ab24d3b20d",
});

type Tier = C3DecisionEvidencePacketV1["task_complexity_tier"];
type RawArm = "two-seat" | "one-model" | "five-slot";
interface RawCell extends Pick<ArmRun, "case_id" | "session_id" | "isolation" | "surface" |
  "L2_metered_api_cash_usd" | "wall_clock_seconds" | "l3_token_telemetry" | "passes"> {
  arm: RawArm;
  recorded_case_input_sha256: string;
  operator_clock: Envelope["operator_clock_telemetry"];
  arm_prompt_versions: string[];
  seats: Envelope["intelligence_configuration"]["CONSTRUCTION"]["models"];
  competing_positions_by_slot: Record<string, string[]>;
}
interface LockedRuns {
  lock_version: string;
  a2_seal_commit: string;
  a2_seal_blob: string;
  snapshot_commit_sha: string;
  c1_contract_blob_sha: string;
  raw_cells_sha256: string;
  case_tiers: Record<string, Tier>;
  five_slot_envelope_blobs: Record<string, { path: string } & Pick<ReplayPins, "input_blob_sha" | "input_sha256" | "expected_replay_digest">>;
  c2_replay_pins_by_case: Record<string, ReplayPins>;
  raw_cells: RawCell[];
}
type FrozenSeal = Parameters<typeof verifyC3Reveal>[5];
type Costs = C3DecisionEvidencePacketV1["cost_to_verified_execution"];
interface Reveal {
  reveal_version: string;
  a2_seal_commit_sha: string;
  a2_seal_blob_sha: string;
  locked_runs_commit_sha: string;
  locked_runs_blob_sha: string;
  raw_cells_sha256: string;
  corpus: unknown;
  answer_key: unknown;
  corpus_salt_hex: string;
  answer_key_salt_hex: string;
  l1_subscription_allocation_note: Costs["L1_subscription_allocation_note"];
  reusable_capability_delta: C3DecisionEvidencePacketV1["reusable_capability_delta"];
}

function git(root: string, ...args: string[]) {
  return execFileSync("git", ["--no-replace-objects", ...args], {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "file", GIT_OPTIONAL_LOCKS: "0" },
  });
}

function pinnedFile(root: string, file: string, blob: string, originalRevision: string) {
  const entry = "100644 blob " + blob + "\t" + file + "\0";
  requireC3(git(root, "ls-tree", "-z", originalRevision, "--", file) === entry &&
    git(root, "ls-tree", "-z", "HEAD", "--", file) === entry, "C3_PHASE_B_GIT_BINDING");
  const bytes = readPinnedBlob(root, blob);
  requireC3(readFileSync(join(root, file)).equals(bytes), "C3_PHASE_B_WORKTREE_BINDING");
  return bytes;
}

export function verifyPhaseBReveal(root: string, reveal: Reveal, seal: FrozenSeal) {
  return verifyC3Reveal(root, Buffer.from(canonicalJson(reveal.corpus)), Buffer.from(canonicalJson(reveal.answer_key)),
    reveal.corpus_salt_hex, reveal.answer_key_salt_hex, seal);
}

export function validatePhaseBEnvelope(envelope: unknown): asserts envelope is Envelope {
  const diagnostic = validateC1Envelope(envelope);
  requireC3(diagnostic === null || diagnostic === "C1_UNRESOLVED_DISAGREEMENT", diagnostic ?? "C3_PHASE_B_ENVELOPE");
}

function reconstructRun(raw: RawCell, tier: Tier): ArmRun {
  const [baseline, unstructured, five] = MEASURED_ARMS;
  const arms = { "two-seat": baseline, "one-model": unstructured, "five-slot": five } as const;
  requireC3(Object.hasOwn(arms, raw.arm), "C3_PHASE_B_ARM");
  const groups = raw.seats.length > 1 ? [raw.seats.map(seat => seat.slot)] : [];
  requireC3(Object.keys(raw.competing_positions_by_slot).length === raw.seats.length &&
    raw.seats.every(seat => Object.hasOwn(raw.competing_positions_by_slot, seat.slot)), "C3_PHASE_B_SLOT_BINDING");

  const envelope: Envelope = {
    intelligence_configuration: {
      CONSTRUCTION: {
        models: raw.seats,
        tools: [],
        prompt_versions: [...raw.arm_prompt_versions, "C3-CASE:" + canonicalJson([raw.case_id, tier, raw.recorded_case_input_sha256])],
        validators: ["C1:validateC1Envelope", "C2:replayFiveSlots", "C3:coldReconstructDecisionEvidencePacket", "C3:scoreC3Study"],
        provenance: [{
          provenance_kind: "COMMITTED_EVIDENCE", repository: "jai-nexus/dev-jai-nexus",
          source: { path: contractPath, source_commit: snapshotCommit, source_blob: phaseBAnchors.c1Blob },
        }],
        correlation_disclosure: { correlation_groups: groups, shared_model_or_lineage: groups.length > 0,
          independent_consensus_claim: false, functional_slots_are_not_model_slots: true, five_independent_models_claimed: false },
      },
      COORDINATION: { mode: raw.arm, adds_c3_benchmark_arms: false },
      GOVERNANCE: { authority_granted: false, decision_boundary: "HUMAN_OPERATOR_ONLY", execution_implied: false,
        live_inference_authorized: false, layer_2_spend_usd: 0 },
    },
    operator_clock_telemetry: raw.operator_clock,
    slot_outputs: raw.seats.map(({ slot }, index) => {
      const pass = raw.arm === "one-model" ? raw.passes.at(-1) : raw.passes[index];
      requireC3(pass, "C3_PHASE_B_PASS_BINDING");
      return { slot, state: "RECORDED", evidence_indices: [0], competing_positions: raw.competing_positions_by_slot[slot],
        text: pass.output };
    }),
  };
  validatePhaseBEnvelope(envelope);
  return {
    case_id: raw.case_id, arm: arms[raw.arm], session_id: raw.session_id, isolation: raw.isolation,
    surface: raw.surface, L2_metered_api_cash_usd: raw.L2_metered_api_cash_usd,
    case_input_sha256: raw.recorded_case_input_sha256, wall_clock_seconds: raw.wall_clock_seconds,
    l3_token_telemetry_status: raw.l3_token_telemetry.telemetry_status,
    l3_token_telemetry: raw.l3_token_telemetry, passes: raw.passes, envelope,
  };
}

export function verifyPhaseBEnvelopeBytes(raw: Uint8Array, reconstructed: Envelope, pins: ReplayPins) {
  requireC3(sha256(raw) === pins.input_sha256 && blobId(raw) === pins.input_blob_sha, "C3_PHASE_B_ENVELOPE_DIGEST");
  requireC3(Buffer.from(raw).equals(Buffer.from(canonicalJson(reconstructed))), "C3_PHASE_B_ENVELOPE_BYTES");
}

export function assembleC3PhaseB(root: string) {
  const a = phaseBAnchors;
  git(root, "merge-base", "--is-ancestor", a.revealCommit, "HEAD");
  git(root, "merge-base", "--is-ancestor", a.sealCommit, a.lockCommit);
  requireC3(git(root, "rev-list", "--parents", "-n", "1", a.revealCommit).trim() === a.revealCommit + " " + a.lockCommit,
    "C3_PHASE_B_REVEAL_ORDER");
  const seal = strictJson(pinnedFile(root, kernel + "/c3-preregistration-seal-v1.json", a.sealBlob, a.sealCommit)) as FrozenSeal;
  const locked = strictJson(pinnedFile(root, kernel + "/c3-phase-b-locked-runs-v1.json", a.lockBlob, a.lockCommit)) as LockedRuns;
  const reveal = strictJson(pinnedFile(root, kernel + "/c3-phase-b-reveal-v1.json", a.revealBlob, a.revealCommit)) as Reveal;
  const basePins = strictJson(pinnedFile(root, kernel + "/c2-replay-pins-v1.json", a.basePinsBlob, a.lockCommit)) as ReplayPins;
  requireC3(locked.lock_version === "C3-PHASE-B-PRE-REVEAL-LOCK-v1" &&
    reveal.reveal_version === "C3-PHASE-B-CRYPTOGRAPHIC-REVEAL-v1" &&
    locked.a2_seal_commit === a.sealCommit && reveal.a2_seal_commit_sha === a.sealCommit &&
    locked.a2_seal_blob === a.sealBlob && reveal.a2_seal_blob_sha === a.sealBlob &&
    reveal.locked_runs_commit_sha === a.lockCommit && reveal.locked_runs_blob_sha === a.lockBlob &&
    locked.snapshot_commit_sha === snapshotCommit && locked.c1_contract_blob_sha === a.c1Blob,
  "C3_PHASE_B_METADATA_BINDING");

  const rawCellsSha256 = sha256(Buffer.from(canonicalJson(locked.raw_cells)));
  requireC3(rawCellsSha256 === a.rawCellsSha256 && rawCellsSha256 === locked.raw_cells_sha256 &&
    rawCellsSha256 === reveal.raw_cells_sha256, "C3_PHASE_B_RAW_CELLS_DIGEST");
  const study = verifyPhaseBReveal(root, reveal, seal);
  const snapshot = loadLedgerSnapshot(root, basePins);
  requireC3(snapshot.c1_contract_blob_sha === a.c1Blob, "C3_PHASE_B_C1_BINDING");

  const caseIds = study.corpus.cases.map(row => row.case_id);
  for (const record of [locked.case_tiers, locked.five_slot_envelope_blobs, locked.c2_replay_pins_by_case]) {
    requireC3(Object.keys(record).length === EXACT_CASE_COUNT && caseIds.every(id => Object.hasOwn(record, id)), "C3_PHASE_B_CASE_PINS");
  }
  requireC3(study.corpus.cases.every(row => /^c3-case-(?:0[1-9]|1[0-5])$/.test(row.case_id) &&
    row.task_complexity_tier === locked.case_tiers[row.case_id]), "C3_PHASE_B_CASE_TIERS");
  const runs = locked.raw_cells.map(raw => reconstructRun(raw, locked.case_tiers[raw.case_id]));
  const packets = new Map<string, C3DecisionEvidencePacketV1>();
  const evidence = new Map<string, ReconstructionInput>();

  for (const run of runs) {
    if (run.arm !== MEASURED_ARMS[2]) continue;
    const caseId = run.case_id;
    requireC3(caseIds.includes(caseId) && !packets.has(caseId), "C3_PHASE_B_CASE_PINS");
    const pins = locked.c2_replay_pins_by_case[caseId];
    const ref = locked.five_slot_envelope_blobs[caseId];
    const path = kernel + "/c3PhaseBEnvelopes/" + caseId + ".json";
    requireC3(ref.path === path && ref.input_blob_sha === pins.input_blob_sha && ref.input_sha256 === pins.input_sha256 &&
      ref.expected_replay_digest === pins.expected_replay_digest, "C3_PHASE_B_CASE_PINS");
    const rawEnvelopeBytes = pinnedFile(root, path, pins.input_blob_sha, a.lockCommit);
    verifyPhaseBEnvelopeBytes(rawEnvelopeBytes, run.envelope, pins);
    const replay = replayFiveSlots(rawEnvelopeBytes, snapshot, pins);
    requireC3(replay.ok, replay.code ?? "C3_PHASE_B_REPLAY");
    const packet: C3DecisionEvidencePacketV1 = {
      packet_version: "C3-DECISION-EVIDENCE-PACKET-v1",
      case_id: caseId,
      task_complexity_tier: locked.case_tiers[caseId],
      intelligence_configuration: run.envelope.intelligence_configuration,
      c2_replay_binding: { recorded_envelope_sha256: replay.payload.input_sha256, c2_replay_digest: replay.digest,
        snapshot_commit_sha: replay.payload.snapshot_commit_sha, c1_contract_blob_sha: replay.payload.c1_contract_blob_sha },
      cost_to_verified_execution: {
        L1_subscription_allocation_note: reveal.l1_subscription_allocation_note,
        L2_metered_api_cash_usd: run.L2_metered_api_cash_usd,
        L3_token_equivalent_non_cash: run.l3_token_telemetry,
        L4_founder_time_non_cash: run.envelope.operator_clock_telemetry,
      },
      reusable_capability_delta: reveal.reusable_capability_delta,
    };
    const cold = coldReconstructDecisionEvidencePacket(packet, rawEnvelopeBytes, snapshot, pins);
    requireC3(cold.ok, !cold.ok ? cold.code : "C3_PHASE_B_COLD_RECONSTRUCTION");
    packets.set(caseId, cold.packet);
    evidence.set(caseId, { packet: cold.packet, rawEnvelopeBytes, pins });
  }

  const score = scoreC3Study(study, runs, snapshot, evidence);
  requireC3(packets.size === EXACT_CASE_COUNT && score.reconstructed === EXACT_CASE_COUNT, "C3_PHASE_B_INCOMPLETE");
  return { study, runs, packets, score, evidence, basePins, rawCellsSha256 };
}
