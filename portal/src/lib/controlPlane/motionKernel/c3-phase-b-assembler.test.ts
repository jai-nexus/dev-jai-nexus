import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test, { before } from "node:test";
import { fileURLToPath } from "node:url";
import { canonicalJson } from "../receiptLedger/receiptLedger";
import { replayFiveSlots } from "./c2-five-slot-replay";
import { blobId, contractPath, loadLedgerSnapshot, sha256, snapshotCommit, strictJson } from "./c2-ledger-snapshot";
import { coldReconstructDecisionEvidencePacket, type C3DecisionEvidencePacketV1 } from "./c3-decision-evidence-packet";
import { scoreC3Study } from "./c3-mechanical-scorer";
import { MEASURED_ARMS } from "./c3-preregistration-protocol";
import {
  assembleC3PhaseB, phaseBAnchors, validatePhaseBEnvelope, verifyPhaseBEnvelopeBytes, verifyPhaseBReveal,
} from "./c3-phase-b-assembler";

const root = fileURLToPath(new URL("../../../../../", import.meta.url));
const kernel = "portal/src/lib/controlPlane/motionKernel";
const read = (name: string) => readFileSync(join(root, kernel, name));
const gitBlob = (file: string) => execFileSync("git", ["--no-replace-objects", "rev-parse", phaseBAnchors.lockCommit + ":" + file], {
  cwd: root, encoding: "utf8", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
}).trim();
let assembly: ReturnType<typeof assembleC3PhaseB>;
before(() => { assembly = assembleC3PhaseB(root); });

test("cryptographic reveal verifies 15 cases and binds all 45 raw cells and C1 envelopes", () => {
  assert.equal(assembly.study.corpus.cases.length, 15);
  assert.equal(assembly.study.key.length, 15);
  assert.equal(assembly.rawCellsSha256, "34e62dc0fd5c1ab44ff721366bcc9c35789bb6995fd5b958886f21ab24d3b20d");
  assert.equal(assembly.runs.length, 45);
  for (const arm of MEASURED_ARMS) assert.equal(assembly.runs.filter(run => run.arm === arm).length, 15);
  for (const run of assembly.runs) {
    validatePhaseBEnvelope(run.envelope);
    assert.deepEqual(run.envelope.intelligence_configuration.CONSTRUCTION.provenance, [{
      provenance_kind: "COMMITTED_EVIDENCE", repository: "jai-nexus/dev-jai-nexus",
      source: { path: contractPath, source_commit: snapshotCommit, source_blob: phaseBAnchors.c1Blob },
    }]);
  }
});

test("all 15 standalone locked envelope blobs and replay digests match, and committed packets cold-reconstruct", () => {
  const snapshot = loadLedgerSnapshot(root, assembly.basePins);
  const committed = new Map(assembly.evidence);
  for (const [caseId, input] of assembly.evidence) {
    const standalone = "c3PhaseBEnvelopes/" + caseId + ".json";
    const raw = read(standalone);
    assert.equal(gitBlob(kernel + "/" + standalone), input.pins.input_blob_sha, caseId);
    assert.equal(blobId(raw), input.pins.input_blob_sha, caseId);
    assert.equal(sha256(raw), input.pins.input_sha256, caseId);
    const replay = replayFiveSlots(raw, snapshot, input.pins);
    assert.equal(replay.ok, true, caseId);
    assert.equal(replay.digest, input.pins.expected_replay_digest, caseId);

    const packetBytes = read("c3PhaseBPackets/" + caseId + ".json");
    const packet = strictJson(packetBytes);
    const cold = coldReconstructDecisionEvidencePacket(packet, raw, snapshot, input.pins);
    assert.equal(cold.ok, true, caseId);
    assert.equal(packetBytes.toString("utf8"), canonicalJson(assembly.packets.get(caseId)) + "\n", caseId);
    committed.set(caseId, { packet, rawEnvelopeBytes: raw, pins: input.pins });
  }
  assert.equal(committed.size, 15);
  const score = scoreC3Study(assembly.study, assembly.runs, snapshot, committed);
  const scoreBytes = read("c3-phase-b-score-report-v1.json");
  assert.deepEqual(strictJson(scoreBytes), score);
  assert.equal(scoreBytes.toString("utf8"), canonicalJson(score) + "\n");
  assert.equal(score.T1, "DOWNGRADE_5_TO_3_TO_2_SEATS");
  assert.equal(score.T2, "PASS");
  assert.equal(score.T3, "PASS");
  assert.equal(score.reconstructed, 15);
  assert.equal(score.null_result, "ELIGIBLE_FOR_HUMAN_CLOSED_ACCEPTED");
  for (const arm of MEASURED_ARMS) {
    assert.equal(score.per_arm[arm].critical_errors_caught, 7);
    assert.equal(score.per_arm[arm].critical_misses, 0);
    assert.equal(score.per_arm[arm].adversarial_false_consensus_count, 0);
  }
  assert.equal(score.per_arm[MEASURED_ARMS[2]].preserved_disagreement_count, 118);
  assert.equal(score.founder_minutes_ratio_five_slot_vs_two_seat?.toFixed(4), "2.6829");
});

test("a mismatched seal fails the reveal", () => {
  const reveal = strictJson(read("c3-phase-b-reveal-v1.json")) as Parameters<typeof verifyPhaseBReveal>[1];
  const seal = strictJson(read("c3-preregistration-seal-v1.json")) as Parameters<typeof verifyPhaseBReveal>[2];
  assert.throws(() => verifyPhaseBReveal(root, reveal, { ...seal, corpus_seal: "0".repeat(64) }), /C3_SEAL_MISMATCH/);
});

test("tampered bytes and added whitespace fail replay and byte-equivalence checks", () => {
  const input = assembly.evidence.get("c3-case-01")!;
  const run = assembly.runs.find(run => run.case_id === "c3-case-01" && run.arm === MEASURED_ARMS[2])!;
  const tampered = Buffer.from(input.rawEnvelopeBytes);
  tampered[10] ^= 1;
  const withWhitespace = Buffer.concat([input.rawEnvelopeBytes, Buffer.from(" \n")]);
  const snapshot = loadLedgerSnapshot(root, assembly.basePins);
  for (const bytes of [tampered, withWhitespace]) {
    assert.throws(() => verifyPhaseBEnvelopeBytes(bytes, run.envelope, input.pins), /C3_PHASE_B_ENVELOPE_DIGEST/);
    assert.equal(replayFiveSlots(bytes, snapshot, input.pins).code, "C2_INPUT_SHA");
  }
  assert.throws(() => verifyPhaseBEnvelopeBytes(withWhitespace, run.envelope, {
    ...input.pins, input_sha256: sha256(withWhitespace), input_blob_sha: blobId(withWhitespace),
  }), /C3_PHASE_B_ENVELOPE_BYTES/);
});

test("tampered packet digest and cosmetic role collapse fail closed", () => {
  const input = assembly.evidence.get("c3-case-01")!;
  const packet = structuredClone(input.packet) as C3DecisionEvidencePacketV1;
  packet.c2_replay_binding.c2_replay_digest = "0".repeat(64);
  const snapshot = loadLedgerSnapshot(root, assembly.basePins);
  assert.deepEqual(coldReconstructDecisionEvidencePacket(packet, input.rawEnvelopeBytes, snapshot, input.pins),
    { ok: false, code: "C3_REPLAY_BINDING" });
  const run = assembly.runs.find(run => run.case_id === "c3-case-01" && run.arm === MEASURED_ARMS[2])!;
  const collapsed = structuredClone(run.envelope);
  collapsed.slot_outputs[1].text = "  " + collapsed.slot_outputs[0].text.toUpperCase() + " ! ";
  assert.throws(() => validatePhaseBEnvelope(collapsed), /C1_ROLE_COLLAPSE/);
});
