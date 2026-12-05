import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { canonicalJson, ledgerEventPath, receiptHash } from "../../../../scripts/validate-package-format-2.mjs";
import { acceptanceClass, attachSignature, deliveryClass, digestBytes, laneContract, namespace, prepareApproval, principal, programPath, verificationClass } from "./approval";
import { appendApproval, bindEvidence, readLane, readProposal } from "./repository";

const sourceRoot = fileURLToPath(new URL("../../../../../", import.meta.url));

test("B3 append enforces class and status in both approval states and records valid 005 and 007 receipts", { timeout: 285_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), "b3-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const checkout = join(dir, "w"), bare = join(dir, "r.git"), key = join(dir, "ephemeral");
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "core.longpaths=true", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trimEnd();
  const commit = (message: string) => {
    git(checkout, "add", "--", ".nexus", "config/identity");
    git(checkout, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", "commit", "-qm", message);
    return git(checkout, "rev-parse", "HEAD");
  };
  const write = (file: string, value: string) => {
    const path = join(checkout, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  };
  const signing = (event: ReturnType<typeof prepareApproval>, label: string) => {
    const input = join(dir, label);
    writeFileSync(input, digestBytes(receiptHash(event)), { flag: "wx" });
    execFileSync("ssh-keygen", ["-Y", "sign", "-n", namespace, "-f", key, input], { stdio: "pipe" });
    return attachSignature(event, signer, readFileSync(input + ".sig", "ascii").replace(/\r\n/g, "\n"));
  };

  git(dir, "init", "--quiet", "-b", "main", checkout);
  const ancestor = "2993b0a743ff8cfd04020ae34e6242bb1e579102";
  git(checkout, "fetch", "--quiet", "--no-tags", sourceRoot, ancestor);
  git(checkout, "reset", "--hard", "FETCH_HEAD");
  const batchPin = "657eb2e541b93336c921a5a586ac33909af204ef";
  const program = ".nexus/programs/" + programPath;
  for (const file of [program + "/batches.yaml", ...["B1", "B2", "B3", "B4"].flatMap(lane =>
    [laneContract(lane), program + "/lanes/" + lane + "/estimate.yaml"])]) {
    write(file, git(sourceRoot, "show", batchPin + ":" + file) + "\n");
  }
  const registryPath = "config/identity/writer-identity-registry-v0.json";
  const registry = JSON.parse(git(sourceRoot, "show", "e60afa19323652a54537d6b754ced520a277bcfc:" + registryPath));
  const human = registry.principals.find((entry: { principal_id: string }) => entry.principal_id === principal);
  assert.ok(human);
  human.signer_fingerprints = [];
  write(registryPath, JSON.stringify(registry) + "\n");
  const bootstrap = commit("Bind B lanes and introduce the fixture writer registry");

  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key], { stdio: "pipe" });
  const signer = execFileSync("ssh-keygen", ["-lf", key + ".pub"], { encoding: "utf8" }).trim().split(/\s+/)[1];
  const allowed = '"' + principal + '" namespaces="' + namespace + '" ' + readFileSync(key + ".pub", "utf8").trim() + "\n";
  const allowedDigest = createHash("sha256").update(allowed).digest("hex");
  const at = Date.now() + 5000;
  const stamp = (offset: number) => new Date(at + offset).toISOString();
  const fresh = () => new Date(Math.max(Date.now() + 20, at + 20)).toISOString();
  const writeStages = (lane: string, deliveredAt: string, verifiedAt: string) => {
    const contract = bindEvidence(checkout, bootstrap, laneContract(lane));
    const stages = [
      ["builder", "ChatGPT / Codex", "GPT-6", deliveryClass, "DELIVERED", deliveredAt],
      ["verifier", "Claude", "CLAUDE", verificationClass, "VERIFIED", verifiedAt],
    ] as const;
    for (const [role, modelPrincipal, actor, receipt_class, lane_status, timestamp] of stages) {
      const draft = prepareApproval({ lane, decision: "HOLD", contract, evidence: [contract],
        timestamp, contractCommittedAt: stamp(-5000) });
      const event = { ...draft, writer_role: role, principal_id: modelPrincipal,
        actor_id: "JAI::DEV::" + role.toUpperCase() + "::" + actor + "::UNDECLARED::2026-12-04",
        receipt_class, lane_status, founder_minutes_status: "NOT_APPLICABLE" };
      write(ledgerEventPath(event), canonicalJson(event) + "\n");
    }
  };
  const a2Contract = bindEvidence(checkout, bootstrap, laneContract("A2"));
  const a2 = { lane: "A2", contract: a2Contract, evidence: [a2Contract], contractCommittedAt: stamp(-5000) };
  const enrollmentPayload = { ...prepareApproval({ ...a2, decision: "HOLD", timestamp: stamp(0) }),
    allowed_signers_sha256: allowedDigest };
  const enrollment = signing(enrollmentPayload, "enroll");
  human.signer_fingerprints = [signer];
  write(registryPath, JSON.stringify(registry) + "\n");
  write("config/identity/allowed_signers", allowed);
  write(ledgerEventPath(enrollment), canonicalJson(enrollment) + "\n");
  writeStages("A2", stamp(-4), stamp(-3));
  const enrolled = commit("Enroll disposable key with its signed decision");

  const anchor = signing(prepareApproval({ ...readLane(checkout, bootstrap, enrolled, "A2", "APPROVE"),
    lane: "A2", evidence: [a2Contract], decision: "APPROVE", timestamp: stamp(1) }), "anchor");
  const anchorPath = ledgerEventPath(anchor);
  write(anchorPath, canonicalJson(anchor) + "\n");
  write("config/identity/attestation-effective.json", canonicalJson({ effective_from_utc: anchor.timestamp, derivation: "A2_007",
    governing_receipt: { class: "007", stream_path: anchorPath, ulid: anchor.event_id, receipt_hash: receiptHash(anchor) } }) + "\n");
  writeStages("B1", stamp(2), stamp(3));
  const anchored = commit("Commit the signed fixture anchor, its mirror, and verified B1 stages");
  const b1 = readLane(checkout, bootstrap, anchored, "B1", "APPROVE");
  const acceptedB1 = signing(prepareApproval({ ...b1, lane: "B1", decision: "APPROVE", evidence: [b1.contract],
    timestamp: stamp(4) }), "b1-accepted");
  write(ledgerEventPath(acceptedB1), canonicalJson(acceptedB1) + "\n");
  const base = commit("Accept B1 with the disposable key");

  git(dir, "clone", "--quiet", "--bare", checkout, bare);
  git(bare, "branch", "proposal", base);
  const context = { role: "control-thread", principalId: principal, actorId: principal } as const;
  const verifyCoherence = async (head: string, draft: ReturnType<typeof prepareApproval>, label: string) => {
    const request = readProposal(bare, "proposal", base, head);
    const refs = git(bare, "for-each-ref", "--format=%(refname):%(objectname)");
    const decisionClass = "B9-CLASS-005 / DECISION_RECEIPT";
    for (const [receipt_class, lane_status] of [[acceptanceClass, "CLOSED"], [acceptanceClass, "VERIFIED"],
      [decisionClass, "ACCEPTED"]] as const) {
      // These payloads are valid Format 2.1 shapes but deliberately violate the B3 pairing rule.
      const mismatch = { ...draft, receipt_class, lane_status } as ReturnType<typeof prepareApproval>;
      const event = signing(mismatch, label + "-" + lane_status);
      await assert.rejects(appendApproval({ ...request, event }, context), /class and ACCEPTED status must agree/);
      assert.equal(git(bare, "for-each-ref", "--format=%(refname):%(objectname)"), refs);
    }
  };
  const proposal = readProposal(bare, "proposal", base, base);
  const b4 = readLane(bare, base, base, "B4", "APPROVE");
  const b4Input = { ...b4, lane: "B4", evidence: [b4.contract], timestamp: fresh() };
  assert.throws(() => prepareApproval({ ...b4Input, decision: "APPROVE" }), /requires a Builder 004 for B4/);
  const prematureDraft = { ...prepareApproval({ ...b4Input, decision: "HOLD" }),
    receipt_class: acceptanceClass, lane_status: "ACCEPTED", rework_count_delta: 0 } as const;
  await verifyCoherence(base, prematureDraft, "unverified-b4");
  const premature = signing(prematureDraft, "premature-b4");
  await assert.rejects(appendApproval({ ...proposal, event: premature }, context), /requires a Builder 004 for B4/);
  assert.equal(git(bare, "rev-parse", "main", "proposal"), base + "\n" + base);

  let decisionHead = base;
  for (const decision of ["HOLD", "REWORK"] as const) {
    const lane = readLane(bare, base, decisionHead, "B3", decision);
    const timestamp = new Date(Math.max(Date.parse(fresh()), Date.parse(lane.previous?.timestamp ?? stamp(0)) + 1)).toISOString();
    const event = signing(prepareApproval({ ...lane, lane: "B3", decision, timestamp, evidence: [lane.contract] }), decision);
    const result = await appendApproval({ ...readProposal(bare, "proposal", base, decisionHead), event }, context);
    assert.equal(result.appended, true);
    assert.equal(result.hash, receiptHash(event));
    assert.equal(event.receipt_class, "B9-CLASS-005 / DECISION_RECEIPT");
    assert.equal(event.lane_status, decision);
    assert.equal(event.rework_count_delta, decision === "REWORK" ? 1 : 0);
    assert.equal(git(bare, "rev-parse", result.head + "^"), decisionHead);
    assert.equal(git(bare, "show", result.head + ":" + result.path), canonicalJson(event));
    decisionHead = result.head;
  }
  git(checkout, "fetch", "--quiet", bare, "refs/heads/proposal");
  git(checkout, "checkout", "--quiet", "--detach", "FETCH_HEAD");
  const deliveredAt = fresh();
  const verifiedAt = new Date(Date.parse(deliveredAt) + 1).toISOString();
  writeStages("B3", deliveredAt, verifiedAt);
  const staged = commit("Add the current B3 Builder delivery and Verifier verification");
  git(bare, "fetch", "--quiet", checkout, "HEAD:refs/heads/proposal");
  const ready = readLane(bare, base, staged, "B3", "APPROVE");
  assert.deepEqual(ready.prerequisites?.dependencies.map(row => row.latest?.lane_status), ["ACCEPTED", "ACCEPTED", "ACCEPTED"]);
  const approvalDraft = prepareApproval({ ...ready, lane: "B3", decision: "APPROVE",
    timestamp: new Date(Date.parse(verifiedAt) + 1).toISOString(), evidence: [ready.contract] });
  await verifyCoherence(staged, approvalDraft, "verified-b3");
  const approval = signing(approvalDraft, "approval");
  const accepted = await appendApproval({ ...readProposal(bare, "proposal", base, staged), event: approval }, context);
  assert.equal(accepted.appended, true);
  assert.equal(accepted.hash, receiptHash(approval));
  assert.equal(git(bare, "rev-parse", accepted.head + "^"), staged);
  assert.equal(git(bare, "show", accepted.head + ":" + accepted.path), canonicalJson(approval));
  await assert.rejects(appendApproval({ ...readProposal(bare, "proposal", base, accepted.head), event: approval }, context),
    /strictly after the latest control-thread receipt/);
  assert.equal(git(bare, "rev-parse", "proposal"), accepted.head);
  assert.equal(git(bare, "rev-parse", "main"), base);
  assert.equal(git(bare, "rev-list", "--count", base + "..proposal"), "4");
  assert.match(git(bare, "worktree", "list", "--porcelain"), /bare/);
});
