import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { canonicalJson, ledgerEventPath, receiptHash } from "../../../../scripts/validate-package-format-2.mjs";
import { appendReceipt } from "../receiptLedger/receiptLedger";
import { attachSignature, digestBytes, laneContract, namespace, prepareApproval, principal, programPath } from "./approval";
import { bindEvidence, readLane, readProposal } from "./repository";

const sourceRoot = fileURLToPath(new URL("../../../../../", import.meta.url));

test("B3 appends a signed HOLD, REWORK and APPROVE on a disposable W2 proposal", { timeout: 285_000 }, async t => {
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
  const a2Contract = bindEvidence(checkout, bootstrap, laneContract("A2"));
  const a2 = { lane: "A2", contract: a2Contract, evidence: [a2Contract], contractCommittedAt: stamp(-5000) };
  const enrollmentPayload = { ...prepareApproval({ ...a2, decision: "HOLD", timestamp: stamp(0) }),
    allowed_signers_sha256: allowedDigest };
  const enrollment = signing(enrollmentPayload, "enroll");
  human.signer_fingerprints = [signer];
  write(registryPath, JSON.stringify(registry) + "\n");
  write("config/identity/allowed_signers", allowed);
  write(ledgerEventPath(enrollment), canonicalJson(enrollment) + "\n");
  commit("Enroll disposable key with its signed decision");

  const anchor = signing(prepareApproval({ ...a2, decision: "APPROVE", timestamp: stamp(1),
    previous: { timestamp: enrollment.timestamp, event_id: enrollment.event_id, hash: receiptHash(enrollment) } }), "anchor");
  const anchorPath = ledgerEventPath(anchor);
  write(anchorPath, canonicalJson(anchor) + "\n");
  write("config/identity/attestation-effective.json", canonicalJson({ effective_from_utc: anchor.timestamp, derivation: "A2_007",
    governing_receipt: { class: "007", stream_path: anchorPath, ulid: anchor.event_id, receipt_hash: receiptHash(anchor) } }) + "\n");
  const base = commit("Commit the signed fixture anchor and its mirror");

  git(dir, "clone", "--quiet", "--bare", checkout, bare);
  git(bare, "branch", "proposal", base);
  let head = base;
  const context = { role: "control-thread", principalId: principal, actorId: principal } as const;
  for (const [index, decision] of (["HOLD", "REWORK", "APPROVE"] as const).entries()) {
    const proposal = readProposal(bare, "proposal", base, head);
    const lane = readLane(bare, base, head, "B3");
    const clock = index === 0 ? undefined : { start: stamp(-1000), stop: stamp(0), source: "SPOOL_INSTRUMENTED", excluded_idle_seconds: 0 };
    const event = prepareApproval({ lane: "B3", decision, ...lane, timestamp: stamp(index + 20), evidence: [lane.contract], clock });
    const signed = signing(event, decision);
    const result = await appendReceipt({ ...proposal, event: signed }, context);
    assert.equal(result.appended, true);
    assert.equal(result.hash, receiptHash(signed));
    assert.equal(git(bare, "rev-parse", result.head + "^"), head);
    assert.equal(git(bare, "show", result.head + ":" + result.path), canonicalJson(signed));
    head = result.head;
  }
  assert.equal(git(bare, "rev-parse", "main"), base);
  assert.equal(git(bare, "rev-list", "--count", base + "..proposal"), "3");
  assert.match(git(bare, "worktree", "list", "--porcelain"), /bare/);
});
