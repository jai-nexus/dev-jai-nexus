#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { tsImport } from "tsx/esm/api";
import { readWriterRegistryAt, receiptHash, registryWriterContext } from "./validate-package-format-2.mjs";

async function main() {
  const approval = await tsImport("../src/lib/controlPlane/gate/approval.ts", import.meta.url);
  const repo = await tsImport("../src/lib/controlPlane/gate/repository.ts", import.meta.url);
  repo.requireTerminal([process.stdin, process.stdout, process.stderr]);
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    repository: { type: "string" }, branch: { type: "string" }, base: { type: "string" }, head: { type: "string" },
    key: { type: "string" }, fingerprint: { type: "string" }, evidence: { type: "string", multiple: true },
    "clock-file": { type: "string" }, plan: { type: "string" }, "spool-root": { type: "string" }, mailbox: { type: "string" },
  } });
  if (positionals.length !== 2) throw new Error("Expected jai-gate <lane> APPROVE|HOLD|REWORK and pinned proposal options");
  const [lane, choice] = positionals;
  const decision = approval.decisionOf(choice);
  const need = name => {
    const value = values[name];
    if (!value) throw new Error("Missing --" + name);
    return value;
  };
  for (const name of Object.keys(process.env)) if (/^GIT_/i.test(name)) delete process.env[name];
  const proposal = repo.readProposal(need("repository"), need("branch"), need("base"), need("head"));
  const key = need("key");
  if (!isAbsolute(key) || /^[\\/]{2}/.test(key)) throw new Error("Expected a local absolute key path");
  const keyInside = directory => {
    const rel = relative(directory, key);
    return !isAbsolute(rel) && rel !== ".." && !/^\.\.[\\/]/.test(rel);
  };
  if (keyInside(proposal.repository) || keyInside(process.cwd()) ||
      (values["spool-root"] && keyInside(values["spool-root"]))) throw new Error("Choose a key path outside the repository and spool");

  const keyFingerprint = approval.signerFingerprint(need("fingerprint"));
  const registry = readWriterRegistryAt(proposal.repository, proposal.expectedBaseSha);
  const writer = registryWriterContext(registry, "control-thread", approval.principal, approval.principal);
  if (!registry.get(approval.principal).signer_fingerprints.includes(keyFingerprint))
    throw new Error("The selected fingerprint is absent from pinned main");

  const bind = path => repo.bindEvidence(proposal.repository, proposal.expectedBaseSha, path);
  const evidence = (values.evidence ?? []).map(bind);
  let plan, spool;
  if (values.plan) {
    if (lane !== "C1" || decision !== "APPROVE") throw new Error("Plan handoff requires C1 APPROVE");
    plan = bind(values.plan);
    approval.checkDryRunPlan(repo.readPlan(proposal.repository, plan));
    evidence.push(plan);
    const { LocalSpool } = await tsImport("../src/lib/controlPlane/spool/spool.ts", import.meta.url);
    spool = new LocalSpool(repo.localPath(need("spool-root")));
    spool.inspect(need("mailbox"));
  } else if (values["spool-root"] || values.mailbox) {
    throw new Error("Spool options require a pinned C1 plan");
  }
  const laneState = repo.readLane(proposal.repository, proposal.expectedBaseSha, proposal.expectedHeadSha, lane);
  const event = approval.prepareApproval({ lane, decision, evidence, ...laneState, timestamp: new Date().toISOString(),
    clock: values["clock-file"] ? repo.readClockFile(values["clock-file"]) : undefined });
  const hash = receiptHash(event);
  const challenge = decision + " " + lane + " " + hash.slice(0, 12);
  console.log(JSON.stringify({ repository: proposal.repository, branch: proposal.branch,
    base: proposal.expectedBaseSha, head: proposal.expectedHeadSha, fingerprint: keyFingerprint,
    receipt: event, attested_payload_hash: hash }, null, 2));
  const prompt = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  try {
    repo.requireConfirmation(await prompt.question("Type " + challenge + " to sign: "), challenge);
  } finally { prompt.close(); }

  const temp = mkdtempSync(join(tmpdir(), "jai-gate-"));
  let signed;
  try {
    const input = join(temp, "payload");
    writeFileSync(input, approval.digestBytes(hash), { flag: "wx", mode: 0o600 });
    const signedFile = spawnSync("ssh-keygen", ["-Y", "sign", "-n", approval.namespace, "-f", key, input],
      { stdio: "inherit", shell: false });
    if (signedFile.status !== 0) throw new Error("OpenSSH signing failed");
    signed = approval.attachSignature(event, keyFingerprint, readFileSync(input + ".sig", "ascii").replace(/\r\n/g, "\n"));
  } finally { rmSync(temp, { recursive: true, force: true, maxRetries: 3 }); }
  const packet = plan ? approval.signedDispatchPacket(signed, plan, proposal.expectedBaseSha) : undefined;
  const { appendReceipt } = await tsImport("../src/lib/controlPlane/receiptLedger/receiptLedger.ts", import.meta.url);
  const committed = await appendReceipt({ ...proposal, event: signed }, writer);
  if (!committed.appended) throw new Error("Approval replay refused");
  console.log(JSON.stringify({ ...committed, packet }));
  if (packet) await spool.enqueue(values.mailbox, packet, { currentBaseSha: proposal.expectedBaseSha });
}

try { await main(); }
catch (error) {
  console.error("[jai-gate] " + error.message);
  process.exitCode = 1;
}
