import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertAttestationScope, assertWriterIdentity, ledgerEventPath, validate, receiptHash, parseSessionId,
  readWriterRegistry, registryWriterContext } from "./validate-package-format-2.mjs";

import { parseHandle, formatHandle, handleKey, threadTitleOf, closeThread, reEpoch, canonicalizeHandle,
  toFilename, fromFilename, wireSeat, roleOf } from "./lib/jai-handle.mjs";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const baseline = "2a6fbfc7828e20c41fb4fcc8d0ff949b4f62aab8";
const amendment = ".nexus/amendments/corpus-v1/motion-0248/amendment-01-q4m11y26-p2-scoping-and-format-2.yaml";
const schema = ".nexus/context/package-format-2.schema.json";
const schema21 = ".nexus/context/package-format-2-1.schema.json";

const registryFile = "config/identity/writer-identity-registry-v0.json";
const signerFile = "config/identity/allowed_signers";
const mirrorFile = "config/identity/attestation-effective.json";

function testSigner(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "jai-ssh-fixture-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 }));
  const key = path.join(directory, "ephemeral");
  const keygen = (...args) => execFileSync("ssh-keygen", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  keygen("-q", "-t", "ed25519", "-N", "", "-f", key);
  const publicKey = fs.readFileSync(key + ".pub", "utf8").trim().split(/\s+/).slice(0, 2).join(" ");
  const fingerprint = keygen("-lf", key + ".pub").trim().split(/\s+/)[1];
  let count = 0;
  return { fingerprint, allowed: '"Jerry Ingram" ' + publicKey + "\n", sign(payload) {
    const digest = receiptHash(payload);
    const input = path.join(directory, "payload-" + ++count);
    fs.writeFileSync(input, digest, { flag: "wx" });
    keygen("-Y", "sign", "-f", key, "-n", "jai-receipt-v1", input);
    const signature = fs.readFileSync(input + ".sig", "utf8").replace(/\r\n/g, "\n");
    return { ...payload, human_attestation: { scheme: "SSH-SIG-V1", namespace: "jai-receipt-v1",
      signer_principal: "Jerry Ingram", signer_key_fingerprint: fingerprint, attested_payload_hash: digest, signature } };
  } };
}

function writerRegistry(...fingerprints) {
  const registry = JSON.parse(fs.readFileSync(path.join(repo, registryFile), "utf8"));
  registry.principals.find(entry => entry.kind === "human").signer_fingerprints = fingerprints;
  return registry;
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

test("Candidate A1 handle vectors, lifecycle keys and positional interoperability", () => {
  const { vectors } = JSON.parse(fs.readFileSync(path.join(repo, "config/identity/jai-handle-conformance-vectors-v0.json"), "utf8"));
  assert.ok(vectors.length >= 40);
  for (const { input, tier, error, seqMode } of vectors) {
    if (error) {
      assert.throws(() => parseHandle(input, { seqMode }), { message: error });
      continue;
    }
    const parsed = parseHandle(input, { seqMode });
    assert.equal(parsed.tier, tier, input);
    assert.equal(parsed.authority, "ZERO_GATES_GRANTED");
    assert.equal(formatHandle(parsed), input);
    if (!seqMode) assert.equal(fromFilename(toFilename(input)), input);
  }
  const title = "JAI::DEV::BUILDER::2024:02:29:01::OPEN";
  const epoch = "JAI::DEV::BUILDER::GPT-6:HIGH::2024:02:29:01::OPEN";
  const [closed, opened] = reEpoch(epoch, "GPT-6", "XHIGH");
  assert.equal(threadTitleOf(epoch), title);
  assert.equal(closeThread(title), title.replace("OPEN", "CLOSED"));
  assert.equal(handleKey(epoch), handleKey(closed));
  assert.match(opened, /:02::OPEN$/);
  assert.throws(() => reEpoch(epoch, "GPT-6", "XHIGH", [handleKey(opened)]), /EPOCH_SEQ_COLLISION/);
  assert.throws(() => toFilename("CON"), /FILENAME_RESERVED/);
  assert.throws(() => toFilename(epoch.replace("GPT-6", "GPT--6")), /FILENAME_AMBIGUOUS/);
  assert.equal(canonicalizeHandle("JAI::BUILDER::DEV"), "JAI::DEV::BUILDER");
  assert.equal(wireSeat("JAI::DEV::BUILDER", ["JAI::BUILDER::DEV"]), "JAI::BUILDER::DEV");
  assert.equal(roleOf("JAI::BUILDER::DEV"), "BUILDER");
  assert.equal(roleOf("JAI::AGENT::ATLAS"), null);
  assert.equal(parseSessionId(epoch).seat, parseSessionId("JAI::DEV::BUILDER::GPT-6::HIGH::2026-12-03").seat);
});

test("Package Format 2 compares temporary records to explicit Git history", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jai-format2-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  function git(...args) {
    return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "core.hooksPath=" + path.join(root, "no-hooks"),
      "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], {
      cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  }
  const absolute = name => path.join(root, name);
  function write(name, data) {
    fs.mkdirSync(path.dirname(absolute(name)), { recursive: true });
    fs.writeFileSync(absolute(name), typeof data === "string" ? data : JSON.stringify(data, null, 2) + "\n");
  }
  git("clone", "--quiet", "--shared", "--no-checkout", repo, ".");
  git("config", "core.autocrlf", "false");
  git("checkout", "--quiet", "--detach", baseline);
  for (const name of [".nexus/corpus.yaml", amendment, schema, schema21]) write(name, fs.readFileSync(path.join(repo, name), "utf8"));

  const env = { package_format: 2, corpus_id: "corpus-v1" };
  const mo = { ...env, motion_id: "motion-9999" };
  const identity = { ...mo, program_code: "Q4M11Y26-P1", program_id: "fixture-program", program_slug: "fixture-program" };
  const dir = ".nexus/programs/corpus-v1/motion-9999/fixture-program";
  const parent = ".nexus/motions/motion-0248/motion.yaml";
  const source = { path: parent, source_commit: baseline, source_blob: git("rev-parse", baseline + ":" + parent) };
  const program = { document_kind: "program", ...identity, status: "RESERVED_NOT_OPENED", evidence: [source] };
  const lane = { document_kind: "lane_contract", ...identity, lane_coordinate: "A1", write_repo: "jai-nexus/dev-jai-nexus",
    depends_on: [], writers: { builder: "Fixture builder", verifier: "Fixture reviewer", "control-thread": "Jerry Ingram" }, evidence: [source] };
  const contract = dir + "/lanes/A1/contract.yaml";
  const ideaFile = ".nexus/conjectures/fixture-hypothesis.yaml";
  const idea = { document_kind: "conjecture", ...env, conjecture_id: "fixture-hypothesis", authority_granted: false,
    epistemic_status: "FALSIFIED_USEFUL", simulation_fidelity: "manual replay", dependency_realism: "synthetic",
    hypothesis: "A second pass catches all seeded defects.", observation: "One seeded defect survived." };
  write(".nexus/motions/motion-9999/motion.yaml", { document_kind: "motion", ...mo, title: "Temporary fixture", program_sequence: [identity.program_id] });
  write(dir + "/program.yaml", program);
  write(dir + "/batches.yaml", { document_kind: "batches", ...identity, batches: [{ batch_id: "A", lanes: ["A1", "A2"] }] });
  write(contract, lane);
  write(dir + "/lanes/A2/contract.yaml", { ...lane, lane_coordinate: "A2", depends_on: ["A1"] });
  write(dir + "/lanes/A1/estimate.yaml", { document_kind: "lane_estimate", ...identity, lane_coordinate: "A1", prior_estimate_founder_minutes: 15 });
  write(ideaFile, idea);
  const check = (base = baseline) => validate(root, base);

  // Each mutation restores its own fixture bytes, including on assertion failure.
  async function rejectChange(label, name, data, error) {
    await t.test(label, async () => {
      const old = fs.existsSync(absolute(name)) ? fs.readFileSync(absolute(name)) : null;
      if (data === null) fs.unlinkSync(absolute(name));
      else write(name, data);
      try { await assert.rejects(check(), error); }
      finally {
        if (old) fs.writeFileSync(absolute(name), old);
        else fs.unlinkSync(absolute(name));
      }
    });
  }
  await t.test("valid substrate with dormant, falsified conjecture", async () => {
    const result = await check();
    assert.equal(result.historical, 247);
    assert.equal(result.documents, 9);
  });
  await rejectChange("invalid schema fails closed", schema, { type: "anything" }, /Invalid Package Format 2 schema/);
  await rejectChange("missing Program identity", dir + "/program.yaml", { ...program, program_code: undefined }, /program_code/);
  await rejectChange("unknown fields", contract, { ...lane, write_repos: [] }, /additional properties/);
  await rejectChange("duplicate Program identity", dir + "-alias/program.yaml", { ...program, program_slug: "fixture-program-alias" }, /Duplicate canonical identity/);
  await rejectChange("duplicate lane coordinate under another path", dir + "/lanes/A3/contract.yaml", lane, /identity\/path mismatch/);
  await rejectChange("Chamber A authority escalation", ideaFile, { ...idea, authority_granted: true }, /authority_granted/);
  await rejectChange("Chamber A dependency", contract, { ...lane, depends_on: [ideaFile] }, /depends_on/);
  await rejectChange("Chamber A authoritative evidence", contract, { ...lane, evidence: [{ ...source, path: ideaFile }] }, /Chamber A cannot/);
  const registry = fs.readFileSync(absolute(".nexus/corpus.yaml"), "utf8");
  await rejectChange("corpus authority cannot derive from a conjecture", ".nexus/corpus.yaml",
    registry.replace(".nexus/canon/corpus/corpus-model-v0.md", ideaFile), /outside the constitutional canon/);
  await rejectChange("ambiguous cross-Program dependency", contract, { ...lane, depends_on: ["other/A1"] }, /depends_on/);
  await rejectChange("dependency cycle", contract, { ...lane, depends_on: ["A2"] }, /DAG cycle/);
  await rejectChange("missing target", contract, { ...lane, depends_on: ["B9"] }, /Missing dependency/);
  await rejectChange("multiple write repositories", contract, { ...lane, write_repo: ["org/a", "org/b"] }, /write_repo/);
  await rejectChange("modified historical Motion", parent, "tamper: true\n", /Immutable historical record changed/);
  await rejectChange("incorrect evidence hash", contract, { ...lane, evidence: [{ ...source, source_blob: "f".repeat(40) }] }, /Unbound source blob/);
  await rejectChange("parallel lane event store", dir + "/lanes/A1/events/event.json", { document_kind: "event" }, /events\/event\.json/);
  await rejectChange("conjecture outside its canonical namespace", ".nexus/context/misplaced.yaml", idea, /Misplaced Package Format 2/);
  await t.test("missing base object", async () => {
    await assert.rejects(check("f".repeat(40)), /Git history or object check failed: git cat-file/);
  });
  await t.test("incomplete comparison ancestry", async () => {
    const orphan = git("commit-tree", git("rev-parse", "HEAD^{tree}"), "-m", "disconnected fixture");
    await assert.rejects(check(orphan), /merge-base --is-ancestor/);
  });
  await t.test("shallow history fails explicitly", async () => {
    const shallow = absolute(".git/shallow");
    fs.writeFileSync(shallow, baseline + "\n");
    try { await assert.rejects(check(), /Incomplete Git comparison history/); }
    finally { fs.unlinkSync(shallow); }
  });

  function commit(message) {
    git("add", "--all");
    git("commit", "--quiet", "-m", message);
    return git("rev-parse", "HEAD");
  }
  const established = commit("fixture execution contracts");
  const event = { document_kind: "ledger_event", ...identity, lane_coordinate: "A1",
    event_id: "00000000010000000000000000", timestamp: "1970-01-01T00:00:00.001Z", writer_role: "builder",
    actor_id: "JAI::DEV::BUILDER::GPT-6.2-ASTRA::EXTRA-HIGH::2026-11-20", principal_id: lane.writers.builder, receipt_class: "B9-CLASS-004 / DELIVERY_RECEIPT",
    authority_granted: false, contract_source: { path: contract, source_commit: established, source_blob: git("rev-parse", established + ":" + contract) },
    evidence: [source], prev_ledger_entry_hash: null, lane_status: "DELIVERED", observed_founder_minutes: 8, rework_count_delta: 0 };
  function eventPath(e) {
    return ".nexus/ledger/corpus-v1/motion-9999/fixture-program/A1/" + e.writer_role + "/" +
      e.timestamp.replace(/[-:.]/g, "") + "-" + e.event_id + ".json";
  }
  const receipt = eventPath(event);
  write(receipt, event);
  await rejectChange("builder cannot use the frozen control-thread principal as its actor", receipt,
    { ...event, actor_id: lane.writers["control-thread"] }, /Agent actor cannot equal/);
  await t.test("valid append-only ledger addition", async () => assert.equal((await check(established)).documents, 10));
  await rejectChange("writer namespace belongs to one principal", receipt, { ...event, principal_id: "other" }, /Unbound writer principal/);
  await rejectChange("builder cannot label an event with the verifier seat", receipt,
    { ...event, actor_id: event.actor_id.replace("BUILDER", "VERIFIER") }, /Invalid writer seat/);
  await rejectChange("a role alone is not an actor instance", receipt,
    { ...event, actor_id: "JAI::DEV::BUILDER" }, /Invalid writer seat/);
  await rejectChange("acceptance requires the human control writer", receipt,
    { ...event, receipt_class: "B9-CLASS-007 / CONTROL_ACCEPTANCE_RECEIPT" }, /Human control principal/);
  await rejectChange("ULID encodes timestamp", receipt, { ...event, timestamp: "1970-01-01T00:00:00.002Z" }, /identity\/path mismatch/);
  const wrongTime = { ...event, event_id: "00000000030000000000000001" };
  await rejectChange("canonical filename still requires matching ULID time", eventPath(wrongTime), wrongTime, /ULID timestamp mismatch/);
  await rejectChange("independent receipt class cannot be self-issued", receipt, { ...event, receipt_class: "B9-CLASS-006 / INDEPENDENT_VERIFICATION_RECEIPT" }, /Independent verifier/);
  const verify = { ...event, writer_role: "verifier", actor_id: "JAI::DEV::VERIFIER::CLAUDE::HIGH::2026-11-20",
    principal_id: lane.writers.verifier, event_id: "00000000010000000000000001",
    receipt_class: "B9-CLASS-006 / INDEPENDENT_VERIFICATION_RECEIPT" };
  await rejectChange("distinct contract principals cannot verify within the same declared model family",
    eventPath(verify), { ...verify, actor_id: verify.actor_id.replace("CLAUDE", "ASTRA") }, /shares builder model family/);
  for (const model of ["UNDECLARED", "UNKNOWN_MODEL"]) {
    await rejectChange("reject verifier model " + model, eventPath(verify),
      { ...verify, actor_id: verify.actor_id.replace("CLAUDE", model) }, /Recognized builder and verifier/);
  }
  await t.test("verification needs recorded builder evidence with a recognized family", async () => {
    write(eventPath(verify), verify);
    try {
      fs.unlinkSync(absolute(receipt));
      await assert.rejects(check(established), /Recognized builder and verifier/);
      for (const model of ["UNDECLARED", "UNKNOWN_MODEL"]) {
        write(receipt, { ...event, actor_id: event.actor_id.replace("GPT-6.2-ASTRA", model) });
        await assert.rejects(check(established), /Recognized builder and verifier/);
      }
      for (const model of ["OPUS", "SONNET", "HAIKU", "FABLE"]) {
        write(receipt, { ...event, actor_id: event.actor_id.replace("GPT-6.2-ASTRA", model) });
        await assert.rejects(check(established), /shares builder model family/);
      }
      write(receipt, { ...event, actor_id: event.actor_id.replace("GPT-6.2-ASTRA", "GEMINI") });
      await check(established);
    } finally {
      write(receipt, event);
      fs.unlinkSync(absolute(eventPath(verify)));
    }
  });
  const delivered = commit("fixture delivery receipt");
  await t.test("verification and human acceptance use the frozen lane's own principals", async () => {
    const accept = { ...event, writer_role: "control-thread", actor_id: "Jerry Ingram",
      principal_id: lane.writers["control-thread"], event_id: "00000000010000000000000002",
      receipt_class: "B9-CLASS-007 / CONTROL_ACCEPTANCE_RECEIPT" };
    try {
      write(eventPath(verify), verify);
      write(eventPath(accept), accept);
      assert.equal((await check(delivered)).documents, 12);
      for (const actor_id of ["JAI::DEV::OPERATOR", "JAI::DEV::OPERATOR::GPT::HIGH::2026-11-20", "jerry ingram"]) {
        write(eventPath(accept), { ...accept, actor_id });
        await assert.rejects(check(delivered), /exact human principal/);
      }
    } finally {
      for (const record of [verify, accept]) fs.rmSync(absolute(eventPath(record)), { force: true });
    }
  });
  await rejectChange("modified established contract", contract, { ...lane, write_repo: "fixture/other" }, /Immutable historical record changed/);
  await rejectChange("deleted established contract", contract, null, /Immutable historical record changed/);
  await rejectChange("modified receipt", receipt, { ...event, rework_count_delta: 4 }, /Immutable historical record changed/);
  await rejectChange("deleted receipt", receipt, null, /Immutable historical record changed/);
  const next = { ...event, lane_status: "HOLD", timestamp: "1970-01-01T00:00:00.002Z", event_id: "00000000020000000000000000", prev_ledger_entry_hash: receiptHash(event) };
  await rejectChange("conflicting ledger predecessor", eventPath(next), { ...next, prev_ledger_entry_hash: null }, /Broken ledger predecessor/);
  write(eventPath(next), next);
  await t.test("append to an established stream and repeat", async () => {
    const first = await check(established);
    assert.equal(first.documents, 11);
    assert.deepEqual(await check(established), first);
  });
  const revised = commit("bounded revision as a new receipt");
  const compensation = { ...next, timestamp: "1970-01-01T00:00:00.003Z", event_id: "00000000030000000000000000",
    lane_status: event.lane_status, rework_count_delta: 1, prev_ledger_entry_hash: receiptHash(next),
    evidence: [{ path: eventPath(next), source_commit: revised, source_blob: git("rev-parse", revised + ":" + eventPath(next)) }] };
  write(eventPath(compensation), compensation);
  const compensated = commit("compensate by append");
  await t.test("compensation binds the superseded blob and preserves both prior blobs", async () => {
    assert.equal((await check(delivered)).documents, 12);
    for (const [name, sha] of [[receipt, delivered], [eventPath(next), revised]])
      assert.equal(git("rev-parse", compensated + ":" + name), git("rev-parse", sha + ":" + name));
  });
  for (const operation of ["edit", "delete"]) {
    await t.test(operation + " followed by restoration cannot hide a receipt rewrite", async () => {
      if (operation === "edit") write(receipt, { ...event, observed_founder_minutes: 100 });
      else fs.unlinkSync(absolute(receipt));
      commit("fixture " + operation);
      write(receipt, event);
      commit("restore receipt bytes");
      assert.equal(git("rev-parse", "HEAD:" + receipt), git("rev-parse", delivered + ":" + receipt));
      await assert.rejects(check(compensated), /Immutable historical record changed: .nexus\/ledger/);
      git("checkout", "--quiet", "--detach", compensated);
    });
  }
  await t.test("a later revert cannot conceal a contract rewrite", async () => {
    write(contract, { ...lane, write_repo: "fixture/other" });
    commit("fixture contract overwrite");
    write(contract, lane);
    commit("restore original contract bytes");
    await assert.rejects(check(established), /Immutable historical record changed/);
  });
});

test("P3 Format 2.1 governance, receipt semantics and supersession", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jai-format21-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  function git(...args) {
    return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "core.hooksPath=" + path.join(root, "no-hooks"),
      "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], {
      cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  }
  function write(file, value) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof value === "string" ? value : JSON.stringify(value) + "\n");
  }
  function commit(message) {
    git("add", "--all");
    git("commit", "--quiet", "-m", message);
    return git("rev-parse", "HEAD");
  }
  async function rejects(label, file, value, error, base = baseline) {
    await t.test(label, async () => {
      const target = path.join(root, file);
      const previous = fs.existsSync(target) ? fs.readFileSync(target) : null;
      write(file, value);
      try {
        await assert.rejects(validate(root, base), error);
      } finally {
        if (previous) fs.writeFileSync(target, previous);
        else fs.unlinkSync(target);
      }
    });
  }
  git("clone", "--quiet", "--shared", "--no-checkout", repo, ".");
  git("config", "core.autocrlf", "false");
  git("checkout", "--quiet", "--detach", baseline);
  for (const file of [".nexus/corpus.yaml", amendment, schema, schema21]) {
    write(file, fs.readFileSync(path.join(repo, file), "utf8"));
  }
  const slug = "jai-founder-developer-workflow-pilot-v0";
  const identity = { package_format: 2, corpus_id: "corpus-v1", motion_id: "motion-0248",
    program_code: "Q4M12Y26-P3", program_id: slug, program_slug: slug };
  const dir = ".nexus/programs/corpus-v1/motion-0248/" + slug;
  const programPath = dir + "/program.yaml";
  const batchPath = dir + "/batches.yaml";
  const laneDir = lane => dir + "/lanes/" + lane;
  const contractPath = lane => laneDir(lane) + "/contract.yaml";
  const estimatePath = lane => laneDir(lane) + "/estimate.yaml";
  const motion = ".nexus/motions/motion-0248/motion.yaml";
  function source(path, source_commit) {
    return { path, source_commit, source_blob: git("rev-parse", source_commit + ":" + path) };
  }
  const evidence = [source(motion, baseline)];
  const program = { ...identity, document_kind: "program", status: "OPEN", evidence };
  const writers = { builder: "ChatGPT / Codex", verifier: "Claude", "control-thread": "Jerry Ingram" };
  function lane(lane_coordinate, depends_on) {
    return { ...identity, document_kind: "lane_contract", lane_coordinate, depends_on, writers, evidence,
      write_repo: "jai-nexus/dev-jai-nexus" };
  }
  function estimate(lane_coordinate) {
    return { ...identity, document_kind: "lane_estimate", lane_coordinate, prior_estimate_founder_minutes: 60 };
  }
  function batches(lanes) {
    return { ...identity, document_kind: "batches", batches: [{ batch_id: "A", lanes }] };
  }
  write(programPath, program);
  write(batchPath, batches(["A1", "A2"]));
  write(contractPath("A1"), lane("A1", ["A2"]));
  write(contractPath("A2"), lane("A2", []));
  for (const coordinate of ["A1", "A2"]) write(estimatePath(coordinate), estimate(coordinate));

  await t.test("markerless opening and both raw 2 spellings pass", async () => {
    const fields = Object.entries(program).map(([key, value]) => key + ": " + JSON.stringify(value));
    write(programPath, fields.join("\n") + '\nformat_revision: "2.1"\n');
    await validate(root, baseline);
    write(programPath, program);
    const result = await validate(root, baseline);
    assert.equal(result.documents, 8);
  });
  await t.test("a P3 checkout missing the 2.1 schema fails closed", async () => {
    const file = path.join(root, schema21);
    const bytes = fs.readFileSync(file);
    fs.unlinkSync(file);
    try { await assert.rejects(validate(root, baseline), /Missing Package Format 2.1 schema/); }
    finally { fs.writeFileSync(file, bytes); }
  });
  for (const token of ["2.0", "+2", "0x2", "2e0", '"2"']) {
    const yaml = Object.entries(program).map(([key, value]) =>
      key + ": " + (key === "package_format" ? token : JSON.stringify(value)));
    await rejects("reject YAML package format token " + token, programPath, yaml.join("\n") + "\n", /package_format/);
  }
  await rejects("reject unquoted revision", programPath,
    JSON.stringify(program).replace(/}$/, ',"format_revision":2.1}'), /format_revision/);
  await rejects("reject an unbatched lane without lineage", batchPath, batches(["A1"]), /batch membership or lineage/);
  await rejects("reject a council address bound in a lane contract",
    contractPath("A1"), { ...lane("A1", ["A2"]), writers: { ...writers, verifier: "JAI::COUNCIL::VERIFIER:AUDITOR" } },
    /Address-only seat/);
  await rejects("reject quarantine manifest used as evidence", programPath, { ...program, evidence: [{
    ...evidence[0], path: "config/quarantine/chamber-a-7of7-seal-manifest-v0.json",
  }] }, /Chamber A cannot/);

  const quarantinePath = "config/quarantine/fixture.json";
  write(quarantinePath, { fixture: true });
  const established = commit("fixture P3 opening");
  await rejects("reject non-manifest quarantine file used as evidence", programPath,
    { ...program, evidence: [source(quarantinePath, established)] },
    /Chamber A cannot supply authoritative evidence: config\/quarantine\/fixture\.json/, established);
  const contractTime = Number(git("show", "-s", "--format=%ct", established)) * 1000;
  function eventTime(ms, suffix = "0") {
    const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    let time = ms;
    let prefix = "";
    for (let i = 0; i < 10; i++) {
      prefix = alphabet[time % 32] + prefix;
      time = Math.floor(time / 32);
    }
    return { timestamp: new Date(ms).toISOString(), event_id: prefix + "0".repeat(15) + suffix };
  }
  const delivery = { ...identity, ...eventTime(contractTime + 1000), document_kind: "ledger_event", lane_coordinate: "A1",
    actor_id: "JAI::DEV::BUILDER::GPT-6.2-ASTRA::HIGH::2026-12-02", writer_role: "builder", principal_id: writers.builder,
    receipt_class: "B9-CLASS-004 / DELIVERY_RECEIPT", authority_granted: false,
    contract_source: source(contractPath("A1"), established), evidence, prev_ledger_entry_hash: null,
    lane_status: "DELIVERED", founder_minutes_status: "NOT_APPLICABLE", observed_founder_minutes: null, rework_count_delta: 0 };
  const acceptance = { ...delivery, ...eventTime(contractTime + 1000, "1"), writer_role: "control-thread",
    actor_id: writers["control-thread"], principal_id: writers["control-thread"],
    receipt_class: "B9-CLASS-007 / CONTROL_ACCEPTANCE_RECEIPT", lane_status: "ACCEPTED" };
  const attestation = { scheme: "SSH-SIG-V1", namespace: "jai-receipt-v1", signer_principal: writers["control-thread"],
    signer_key_fingerprint: "SHA256:" + "A".repeat(43), attested_payload_hash: receiptHash(acceptance),
    signature: "-----BEGIN SSH SIGNATURE-----\nZmFrZQ==\n-----END SSH SIGNATURE-----\n" };
  const clock = { start: "2026-12-02T00:00:00.000Z", stop: "2026-12-02T00:02:00.000Z", excluded_idle_seconds: 60,
    source: "SELF_REPORTED" };
  const provenance = { store_id: "fixture", branch: "fixture", base_sha: baseline, head_sha: established };
  const deliveryPath = ledgerEventPath(delivery);
  write(deliveryPath, delivery);

  await t.test("every 2.1 minutes status and closed receipt blocks are enforced in writer preflight", () => {
    assert.doesNotThrow(() => ledgerEventPath({ ...delivery, founder_minutes_status: "UNMEASURED" }));
    assert.doesNotThrow(() => ledgerEventPath({ ...delivery, founder_minutes_status: "MEASURED",
      observed_founder_minutes: 1, founder_clock: clock, worktree_provenance: provenance, format_revision: "2.1" }));
    assert.doesNotThrow(() => ledgerEventPath({ ...acceptance, human_attestation: attestation }));
    for (const change of [
      { founder_minutes_status: undefined },
      { founder_minutes_status: "MEASURED", observed_founder_minutes: null },
      { founder_minutes_status: "MEASURED", observed_founder_minutes: 0 },
      { founder_minutes_status: "UNMEASURED", observed_founder_minutes: 0 },
      { founder_minutes_status: "UNMEASURED", observed_founder_minutes: 2 },
      { founder_minutes_status: "NOT_APPLICABLE", observed_founder_minutes: 5 },
      { founder_clock: { ...clock, unknown: true } },
      { worktree_provenance: { ...provenance, unknown: true } },
      { human_attestation: attestation },
    ]) assert.throws(() => ledgerEventPath({ ...delivery, ...change }), /Invalid ledger event/);
    assert.throws(() => ledgerEventPath({ ...acceptance, worktree_provenance: provenance }), /Invalid ledger event/);
    assert.throws(() => ledgerEventPath({ ...acceptance, human_attestation: { ...attestation, unknown: true } }), /Invalid ledger event/);
  });

  const decision = { ...acceptance, receipt_class: "B9-CLASS-005 / DECISION_RECEIPT" };
  const restrictedReceipts = [
    ["builder 005", { ...delivery, receipt_class: decision.receipt_class }, /writer_role/],
    ["verifier 005", { ...decision, writer_role: "verifier", principal_id: writers.verifier,
      actor_id: "JAI::DEV::VERIFIER::CLAUDE::HIGH::2026-12-02" }, /writer_role/],
    ["control-thread 007", acceptance, /receipt_class/],
  ];
  for (const [field, value] of [
    ["attestation_effective_move", { effective_from_utc: decision.timestamp }],
    ["allowed_signers_sha256", "a".repeat(64)],
  ]) {
    for (const [label, receipt, error] of restrictedReceipts) {
      await t.test(field + " is rejected on " + label, () => {
        assert.doesNotThrow(() => ledgerEventPath(receipt));
        assert.throws(() => ledgerEventPath({ ...receipt, [field]: value }), error);
      });
    }
    await t.test(field + " is accepted independently on control-thread 005", () => {
      assert.doesNotThrow(() => ledgerEventPath({ ...decision, [field]: value }));
    });
  }

  await t.test("W1 allows unsigned acceptance and the anchor is inclusive for scoped receipts", async () => {
    const receipt = path.join(root, ledgerEventPath(acceptance));
    write(ledgerEventPath(acceptance), acceptance);
    try { await validate(root, established); }
    finally { fs.unlinkSync(receipt); }
    assert.doesNotThrow(() => assertAttestationScope(acceptance, new Date(contractTime + 1001).toISOString()));
    for (const receipt_class of [
      "B9-CLASS-005 / DECISION_RECEIPT",
      "B9-CLASS-007 / CONTROL_ACCEPTANCE_RECEIPT",
      "B9-CLASS-011 / LIFECYCLE_TRANSITION_RECEIPT",
    ]) assert.throws(() => assertAttestationScope({ ...acceptance, receipt_class }, acceptance.timestamp), /requires human_attestation/);
    assert.doesNotThrow(() => assertAttestationScope({ ...acceptance, human_attestation: attestation }, acceptance.timestamp));
    assert.doesNotThrow(() => assertAttestationScope({ ...acceptance, program_code: "Q4M11Y26-P2" }, acceptance.timestamp));
    assert.throws(() => assertWriterIdentity({ ...acceptance, rework_count_delta: 1, human_attestation: attestation }),
      /Attestation payload hash mismatch/);
  });
  await t.test("2.1 address-only aliases cannot act as writer, ledger principal, or signer", () => {
    for (const address of ["VERIFIER:AUDITOR", "ARCHITECT:SUPPORT", "JAI::COUNCIL::VERIFIER:AUDITOR",
      "JAI::COUNCIL::ARCHITECT:SUPPORT", "JAI::COUNCIL::BUILDER", "JAI::AGENT::ATLAS"]) {
      assert.throws(() => assertWriterIdentity({ ...delivery, principal_id: address }), /Address-only seat/);
      assert.throws(() => assertWriterIdentity({ ...delivery, actor_id: address }), /Address-only seat/);
      assert.throws(() => assertWriterIdentity({ ...acceptance, human_attestation: { ...attestation, signer_principal: address } }),
        /Address-only seat/);
    }
  });
  for (const token of ["2.0", "2e0", '"2"']) {
    await rejects("reject JSON package format token " + token, deliveryPath,
      JSON.stringify(delivery).replace('"package_format":2', '"package_format":' + token), /package_format/, established);
  }
  await rejects("reject founder clock inconsistent with measured minutes", deliveryPath, {
    ...delivery, founder_minutes_status: "MEASURED", observed_founder_minutes: 2, founder_clock: clock,
  }, /Founder clock minutes mismatch/, established);
  const early = { ...delivery, ...eventTime(contractTime - 1) };
  await rejects("reject receipt before its contract commit", ledgerEventPath(early), early, /precedes contract commit/, established);
  const backdated = { ...delivery, ...eventTime(contractTime + 999), prev_ledger_entry_hash: receiptHash(delivery) };
  await rejects("reject append with non-increasing stream ULID", ledgerEventPath(backdated), backdated,
    /Non-increasing ULID|Broken ledger predecessor/, established);

  const signer = testSigner(t);
  write(registryFile, writerRegistry(signer.fingerprint));
  write(signerFile, signer.allowed);
  const enrollment = signer.sign({ ...decision, ...eventTime(contractTime + 2000), lane_status: "VERIFIED",
    allowed_signers_sha256: sha256(signer.allowed) });
  write(ledgerEventPath(enrollment), enrollment);
  commit("fixture atomic key enrollment");

  const lineagePath = laneDir("A2") + "/lineage.yaml";
  const lineage = signer.sign({ ...identity, document_kind: "lane_lineage", lane_coordinate: "A2", successor_lane: "A1",
    disposition: "SUPERSEDED_UNEXECUTED", reason: "Fixture supersession", decision: evidence[0],
    predecessor_contract: source(contractPath("A2"), established), receipts_at_supersession: 0 });
  write(batchPath, batches(["A1"]));
  write(lineagePath, lineage);
  await t.test("lineage covers an unexecuted lane and permits a pre-existing dependent", async () => {
    await validate(root, established);
  });
  const tamperedLineage = { ...lineage, reason: "Tampered after signing" };
  await rejects("MA5 lineage payload must match its attested hash", lineagePath, tamperedLineage,
    /Attestation signer or payload hash mismatch/, established);
  const { human_attestation: originalProof, ...tamperedPayload } = tamperedLineage;
  await rejects("MA5 changing the declared hash cannot repair a tampered lineage signature", lineagePath, {
    ...tamperedPayload, human_attestation: { ...originalProof, attested_payload_hash: receiptHash(tamperedPayload) },
  }, /Invalid SSH attestation/, established);
  await rejects("reject unknown lineage property", lineagePath, { ...lineage, unknown: true }, /additional properties/, established);
  await rejects("reject batched predecessor", batchPath, batches(["A1", "A2"]), /batch membership or lineage/, established);
  await rejects("reject missing or unbatched lineage successor", lineagePath, { ...lineage, successor_lane: "A3" },
    /Lineage successor must be a batched lane/, established);
  const predecessorEvent = { ...delivery, ...eventTime(contractTime + 1000, "2"), lane_coordinate: "A2",
    contract_source: source(contractPath("A2"), established) };
  await rejects("reject lineage for predecessor with any receipt", ledgerEventPath(predecessorEvent), predecessorEvent,
    /Superseded lane has ledger receipts/, established);
  const superseded = commit("fixture superseded lane");
  await rejects("reject an edit to committed lineage", lineagePath, { ...lineage, reason: "changed" },
    /Immutable historical record changed/, superseded);
  write(contractPath("A3"), lane("A3", ["A2"]));
  write(estimatePath("A3"), estimate("A3"));
  write(batchPath, batches(["A1", "A3"]));
  commit("fixture dependent introduced after lineage");
  await assert.rejects(validate(root, superseded), /Dependent contract must predate lineage/);
});


test("A2 verifies signed enrollment, anchor history, and W1/W2 receipts", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jai-a2-history-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const signer = testSigner(t);
  const other = testSigner(t);
  const third = testSigner(t);
  function git(...args) {
    return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "core.hooksPath=" + path.join(root, "no-hooks"),
      "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  }
  const absolute = file => path.join(root, file);
  function write(file, value) {
    fs.mkdirSync(path.dirname(absolute(file)), { recursive: true });
    fs.writeFileSync(absolute(file), typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value) + "\n");
  }
  function commit(message) {
    git("add", "--all");
    git("commit", "--quiet", "-m", message);
    return git("rev-parse", "HEAD");
  }
  async function scenario(label, changes, error) {
    await t.test(label, async () => {
      const originals = new Map();
      try {
        for (const [file, value] of Object.entries(changes)) {
          const prior = fs.existsSync(absolute(file)) ? fs.readFileSync(absolute(file)) : null;
          originals.set(file, prior);
          if (value === null) fs.unlinkSync(absolute(file));
          else write(file, value);
        }
        if (error) await assert.rejects(validate(root, opening), error);
        else await validate(root, opening);
      } finally {
        for (const [file, prior] of originals) {
          if (prior !== null) write(file, prior);
          else fs.rmSync(absolute(file), { force: true });
        }
      }
    });
  }
  git("clone", "--quiet", "--shared", "--no-checkout", repo, ".");
  git("config", "core.autocrlf", "false");
  git("checkout", "--quiet", "--detach", baseline);
  for (const file of [".nexus/corpus.yaml", amendment, schema, schema21])
    write(file, fs.readFileSync(path.join(repo, file)));
  write(registryFile, writerRegistry());
  const program = "jai-founder-developer-workflow-pilot-v0";
  const identity = { package_format: 2, corpus_id: "corpus-v1", motion_id: "motion-0248",
    program_code: "Q4M12Y26-P3", program_id: program, program_slug: program };
  const dir = ".nexus/programs/corpus-v1/motion-0248/" + program;
  const contractPath = lane => dir + "/lanes/" + lane + "/contract.yaml";
  const motion = ".nexus/motions/motion-0248/motion.yaml";
  function source(path, source_commit) {
    return { path, source_commit, source_blob: git("rev-parse", source_commit + ":" + path) };
  }
  const evidence = [source(motion, baseline)];
  const writers = { builder: "ChatGPT / Codex", verifier: "Claude", "control-thread": "Jerry Ingram" };
  write(dir + "/program.yaml", { ...identity, document_kind: "program", status: "OPEN", evidence });
  write(dir + "/batches.yaml", { ...identity, document_kind: "batches", batches: [{ batch_id: "A", lanes: ["A1", "A2"] }] });
  for (const lane_coordinate of ["A1", "A2"]) write(contractPath(lane_coordinate), {
    ...identity, document_kind: "lane_contract", lane_coordinate, write_repo: "jai-nexus/dev-jai-nexus",
    depends_on: lane_coordinate === "A2" ? ["A1"] : [], writers, evidence,
  });
  const opening = commit("A2 fixture opening and bootstrap registry");
  const epoch = Number(git("show", "-s", "--format=%ct", opening)) * 1000;
  const stamp = offset => new Date(epoch + offset).toISOString();
  const classes = { "005": "DECISION_RECEIPT", "007": "CONTROL_ACCEPTANCE_RECEIPT", "011": "LIFECYCLE_TRANSITION_RECEIPT" };
  function event(offset, lane_coordinate, kind, previous = null) {
    const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    let time = epoch + offset;
    let ulid = "";
    for (let i = 0; i < 10; i++) {
      ulid = alphabet[time % 32] + ulid;
      time = Math.floor(time / 32);
    }
    return { ...identity, document_kind: "ledger_event", lane_coordinate,
      timestamp: stamp(offset), event_id: ulid + "0".repeat(16),
      writer_role: "control-thread", actor_id: "Jerry Ingram", principal_id: "Jerry Ingram",
      receipt_class: "B9-CLASS-" + kind + " / " + classes[kind], authority_granted: false,
      contract_source: source(contractPath(lane_coordinate), opening), evidence,
      prev_ledger_entry_hash: previous, lane_status: kind === "007" ? "ACCEPTED" : "VERIFIED",
      founder_minutes_status: "UNMEASURED", observed_founder_minutes: null, rework_count_delta: 0 };
  }
  function fileOf(doc) {
    return ".nexus/ledger/corpus-v1/motion-0248/" + program + "/" +
      doc.lane_coordinate + "/" + doc.writer_role + "/" + doc.timestamp.replace(/[-:.]/g, "") + "-" + doc.event_id + ".json";
  }
  function mirror(doc, move = false) {
    return { effective_from_utc: move ? doc.attestation_effective_move.effective_from_utc : doc.timestamp,
      derivation: move ? "CT_005_EARLIER_MOVE" : "A2_007", governing_receipt: {
        class: move ? "005" : "007", stream_path: ledgerEventPath(doc), ulid: doc.event_id, receipt_hash: receiptHash(doc),
      } };
  }

  const w1 = event(1000, "A1", "007");
  write(ledgerEventPath(w1), w1);
  const beforeEnrollment = commit("W1 unsigned A1 acceptance");
  await t.test("W1 passes without keys", () => validate(root, opening));
  await scenario("MA15 pre-enrollment fingerprint claims require allowed_signers",
    { [registryFile]: writerRegistry(signer.fingerprint) }, /Registry fingerprints require allowed_signers enrollment/);
  const a3 = { ...identity, document_kind: "lane_contract", lane_coordinate: "A3",
    write_repo: "jai-nexus/dev-jai-nexus", depends_on: [], evidence };
  const withA3 = { ...identity, document_kind: "batches", batches: [{ batch_id: "A", lanes: ["A1", "A2", "A3"] }] };
  for (const builder of ["Unregistered Builder", "Claude"]) {
    await scenario("MA26 contract rejects a builder without the registered role: " + builder, {
      [contractPath("A3")]: { ...a3, writers: { ...writers, builder } }, [dir + "/batches.yaml"]: withA3,
    }, /Unregistered writer principal or role/);
  }
  const wrongFamily = { ...event(1500, "A2", "005"), writer_role: "builder", principal_id: writers.builder,
    receipt_class: "B9-CLASS-004 / DELIVERY_RECEIPT", actor_id: "JAI::DEV::BUILDER::CLAUDE:HIGH::2026:12:03:01::OPEN" };
  await scenario("MA25 full validation rejects a receipt with an actor from the wrong model family",
    { [fileOf(wrongFamily)]: wrongFamily }, /registered writer seat and model family/);

  const voluntary = signer.sign(event(2000, "A2", "005"));
  await scenario("D-X1 a voluntary signature with no key store fails closed", { [fileOf(voluntary)]: voluntary },
    /Attestation requires allowed_signers/);
  const registration = signer.sign({ ...event(2000, "A2", "005"), allowed_signers_sha256: sha256(signer.allowed) });
  write(signerFile, signer.allowed);
  write(registryFile, writerRegistry(signer.fingerprint));
  write(ledgerEventPath(registration), registration);
  const enrolled = commit("atomic enrollment with no self-commit evidence");
  await t.test("atomic signed enrollment in a single Git commit validates in W1", () => validate(root, opening));
  await t.test("seat CLI appends through a pinned local proposal using the registered role and actor", async t => {
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "jai-a2-seat-"));
    t.after(() => fs.rmSync(fixture, { recursive: true, force: true, maxRetries: 3 }));
    const bare = path.join(fixture, "proposal.git");
    git("clone", "--bare", "--quiet", "--shared", ".", bare);
    git("--git-dir", bare, "update-ref", "refs/heads/main", enrolled);
    git("--git-dir", bare, "update-ref", "refs/heads/builder-fixture", enrolled);
    const builder = { ...event(2500, "A2", "005"), writer_role: "builder", principal_id: writers.builder,
      actor_id: "JAI::DEV::BUILDER::GPT-6:HIGH::2026:12:03:01::OPEN", receipt_class: "B9-CLASS-004 / DELIVERY_RECEIPT",
      lane_status: "DELIVERED", founder_minutes_status: "NOT_APPLICABLE" };
    const input = path.join(fixture, "event.json");
    fs.writeFileSync(input, JSON.stringify(builder));
    const out = JSON.parse(execFileSync(process.execPath, [path.join(repo, "portal/scripts/jai-receipt.mjs"),
      "append", bare, "builder-fixture", enrolled, enrolled, "builder", writers.builder, builder.actor_id, input],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
    assert.equal(out.appended, true);
    assert.equal(out.hash, receiptHash(builder));
    assert.equal(git("--git-dir", bare, "rev-parse", "refs/heads/main"), enrolled);
    assert.equal(git("--git-dir", bare, "rev-parse", "refs/heads/builder-fixture"), out.head);
  });
  const replay = signer.sign(event(3000, "A2", "011", receiptHash(registration)));
  const wrongSignature = { ...replay, human_attestation: { ...replay.human_attestation,
    signature: registration.human_attestation.signature } };
  await scenario("D-X1 W1 rejects replay of a real signature on a different payload", { [fileOf(replay)]: wrongSignature }, /Invalid SSH attestation/);
  await scenario("D-N9 unaccompanied allowed_signers byte change is rejected",
    { [signerFile]: signer.allowed + "# changed\n" }, /change requires a signed 005/);
  const extra = signer.allowed + other.allowed;
  const incomplete = signer.sign({ ...event(3400, "A2", "005", receiptHash(registration)), allowed_signers_sha256: sha256(extra) });
  await scenario("D-N8 every allowed fingerprint must be in a signed registration", {
    [signerFile]: extra, [registryFile]: writerRegistry(signer.fingerprint, other.fingerprint), [fileOf(incomplete)]: incomplete,
  }, /fingerprint has no signed key-registration 005/);
  await scenario("registry rejects a missing enrolled signer fingerprint",
    { [registryFile]: writerRegistry() }, /Registry signer fingerprints must match/);

  const changedSigners = signer.allowed + "# different bytes\n";
  const wrongDigest = signer.sign({ ...event(3500, "A2", "005", receiptHash(registration)),
    allowed_signers_sha256: sha256(signer.allowed) });
  await scenario("MA16 signed 005 must name the exact SHA-256 of allowed_signers",
    { [signerFile]: changedSigners, [fileOf(wrongDigest)]: wrongDigest }, /allowed_signers hash needs a signed control-thread key-registration 005/);

  function rotation(newSigner, allowed = signer.allowed + newSigner.allowed) {
    const digest = sha256(allowed);
    const authorization = signer.sign({ ...event(4000, "A2", "005", receiptHash(registration)), allowed_signers_sha256: digest });
    const selfRegistration = newSigner.sign({ ...event(4500, "A2", "005", receiptHash(authorization)), allowed_signers_sha256: digest });
    return { allowed, digest, authorization, selfRegistration };
  }
  const secondKey = rotation(other, other.allowed);
  const selfOnly = other.sign({ ...event(4500, "A2", "005", receiptHash(registration)), allowed_signers_sha256: secondKey.digest });
  await scenario("MA13 a newly added key cannot authorize its own rotation",
    { [signerFile]: secondKey.allowed, [registryFile]: writerRegistry(other.fingerprint),
      [fileOf(selfOnly)]: selfOnly }, /signature from the preceding signer set/);
  await t.test("MA24 old-key authorization plus new-key self-registration validates in a rotation commit", async () => {
    write(signerFile, secondKey.allowed);
    write(registryFile, writerRegistry(other.fingerprint));
    write(ledgerEventPath(secondKey.authorization), secondKey.authorization);
    write(ledgerEventPath(secondKey.selfRegistration), secondKey.selfRegistration);
    commit("authorized two-signature rotation that removes K1");
    try { await validate(root, opening); }
    finally { git("checkout", "--quiet", "--detach", enrolled); }
  });

  const thirdKey = rotation(third);
  await t.test("MA7 reject a real K3 signature claiming the enrolled K1 fingerprint", async () => {
    write(signerFile, thirdKey.allowed);
    write(registryFile, writerRegistry(signer.fingerprint, third.fingerprint));
    write(ledgerEventPath(thirdKey.authorization), thirdKey.authorization);
    write(ledgerEventPath(thirdKey.selfRegistration), thirdKey.selfRegistration);
    const twoKeys = commit("independently enroll K3 alongside K1");
    try {
      const genuine = third.sign(event(5000, "A2", "011", receiptHash(thirdKey.selfRegistration)));
      const wrongFingerprint = { ...genuine, human_attestation: {
        ...genuine.human_attestation, signer_key_fingerprint: signer.fingerprint,
      } };
      const file = fileOf(genuine);
      write(file, genuine);
      try {
        await validate(root, twoKeys);
        write(file, wrongFingerprint);
        await assert.rejects(validate(root, twoKeys), /Invalid SSH attestation/);
      } finally {
        fs.unlinkSync(absolute(file));
      }
    } finally {
      git("checkout", "--quiet", "--detach", enrolled);
    }
  });

  const anchor = signer.sign(event(10000, "A2", "007", receiptHash(registration)));
  const anchorMirror = mirror(anchor);
  write(ledgerEventPath(anchor), anchor);
  write(mirrorFile, anchorMirror);
  const anchored = commit("A2 signed 007 and its mirror appear atomically");
  await t.test("D-P1 valid mirror derived from the A2 signed 007", () => validate(root, opening));
  const duplicate = signer.sign(event(10050, "A2", "007", receiptHash(anchor)));
  await scenario("MA22 reject a second signed A2 acceptance anchor", { [fileOf(duplicate)]: duplicate },
    /A2 acceptance anchor requires a unique signed control-thread 007/);

  const backdated = event(9000, "A1", "011", receiptHash(w1));
  await t.test("W-back rejects a committed post-anchor receipt even with a W1 timestamp", async () => {
    write(ledgerEventPath(backdated), backdated);
    commit("backdate an unsigned receipt after the committed anchor");
    try {
      for (const comparison of [opening, anchored])
        await assert.rejects(validate(root, comparison), /Unsigned governed receipt introduced at or after the committed A2 anchor/);
    } finally {
      git("checkout", "--quiet", "--detach", anchored);
    }
  });
  await t.test("W-back applies at the anchor commit, preserving the uncommitted projection", async () => {
    git("checkout", "--quiet", "--detach", enrolled);
    write(ledgerEventPath(anchor), anchor);
    write(mirrorFile, anchorMirror);
    write(ledgerEventPath(backdated), backdated);
    try {
      await validate(root, opening);
      commit("backdated receipt committed alongside the anchor");
      await assert.rejects(validate(root, opening), /Unsigned governed receipt introduced at or after the committed A2 anchor/);
    } finally {
      git("checkout", "--quiet", "--detach", anchored);
    }
  });
  await scenario("D-N1 altered mirror value", { [mirrorFile]: { ...anchorMirror, effective_from_utc: stamp(9999) } }, /mirror mismatch/);
  await scenario("D-N1 extra commit pointer is forbidden", { [mirrorFile]: { ...anchorMirror, commit: opening } }, /mirror mismatch/);
  await scenario("D-N1 duplicate mirror keys are rejected", {
    [mirrorFile]: JSON.stringify(anchorMirror).replace("{", '{"derivation":"A2_007",'),
  }, /Malformed identity JSON/);
  await scenario("D-N7 a real 007 outside A2 cannot govern the mirror", { [mirrorFile]: mirror(w1) }, /mirror mismatch/);
  await scenario("D-N10 accepted A2 requires a mirror", { [mirrorFile]: null }, /Missing attestation-effective mirror/);
  const unsigned = event(10100, "A2", "011", receiptHash(anchor));
  await scenario("W2 rejects unsigned scoped receipts", { [fileOf(unsigned)]: unsigned }, /requires human_attestation/);
  const signed = signer.sign(unsigned);
  await scenario("W2 accepts a signed scoped receipt", { [ledgerEventPath(signed)]: signed });

  async function withAnchoredComparisonBase(backdatedReceipt, verify) {
    const anchorFile = ledgerEventPath(anchor);
    const backdatedFile = ledgerEventPath(backdatedReceipt);
    try {
      // The two histories enroll the same key and receipt bytes independently.
      // The side commits them together with the anchor and its mirror.
      git("checkout", "--quiet", "--detach", beforeEnrollment);
      write(signerFile, signer.allowed);
      write(registryFile, writerRegistry(signer.fingerprint));
      write(ledgerEventPath(registration), registration);
      write(anchorFile, anchor);
      write(mirrorFile, anchorMirror);
      const side = commit("side branch atomically enrolls and anchors A2");
      assert.equal(git("ls-tree", "--name-only", side, "--", backdatedFile), "");

      git("checkout", "--quiet", "--detach", enrolled);
      write(backdatedFile, backdatedReceipt);
      const firstParent = commit("first parent adds the pre-anchor timestamp receipt");
      assert.equal(git("ls-tree", "--name-only", firstParent, "--", anchorFile), "");
      git("merge", "--quiet", "--no-ff", "--no-edit", side);
      assert.equal(git("show", "-s", "--format=%P", "HEAD"), firstParent + " " + side);
      await verify(side);
    } finally {
      git("checkout", "--quiet", "--detach", anchored);
    }
  }

  await t.test("SI2-f rejects a backdated unsigned receipt absent from the anchored second-parent base", async () => {
    await withAnchoredComparisonBase(backdated, async side => {
      // The first-parent check alone accepts this history. The chosen base must reject it.
      await validate(root, opening);
      await assert.rejects(validate(root, side), /Unsigned W1 receipt is absent from the anchored comparison base/);
    });
  });
  await t.test("SI2-g accepts a signed backdated receipt with the anchored second-parent base", async () => {
    await withAnchoredComparisonBase(signer.sign(backdated), side => validate(root, side));
  });

  function earlier(offset, effective, previous = anchor) {
    return signer.sign({ ...event(offset, "A2", "005", receiptHash(previous)),
      attestation_effective_move: { effective_from_utc: stamp(effective) } });
  }
  const late = earlier(11000, 10500);
  await scenario("D-N2 an anchor move cannot move forward",
    { [fileOf(late)]: late, [mirrorFile]: mirror(late, true) }, /must move the anchor earlier/);
  const crossing = earlier(11000, 1000);
  await scenario("D-N3 a move cannot cross the committed unsigned W1 acceptance",
    { [fileOf(crossing)]: crossing, [mirrorFile]: mirror(crossing, true) }, /crosses a committed unsigned receipt/);
  const move = earlier(11000, 8000);
  const { human_attestation: omitted, ...unsignedMove } = move;
  await scenario("D-N4 unsigned move is rejected", { [fileOf(unsignedMove)]: unsignedMove }, /Earlier-move 005 must be signed/);
  await scenario("D-N4 a different real signature cannot sign a move",
    { [fileOf(move)]: { ...move, human_attestation: { ...move.human_attestation, signature: anchor.human_attestation.signature } } },
    /Invalid SSH attestation/);
  for (const malformed of [{}, { effective_from_utc: "invalid" }, { effective_from_utc: stamp(8000), extra: true }]) {
    await scenario("D-N5 malformed move " + JSON.stringify(malformed), {
      [fileOf(move)]: signer.sign({ ...unsignedMove, attestation_effective_move: malformed }),
    }, /attestation_effective_move/);
  }
  await scenario("D-N6 stale 007 mirror after a valid move", { [fileOf(move)]: move }, /mirror mismatch/);
  write(ledgerEventPath(move), move);
  write(mirrorFile, mirror(move, true));
  commit("first signed earlier move");
  await t.test("D-P2 valid earlier move supersedes the A2 007", () => validate(root, opening));
  const move2 = earlier(12000, 6000, move);
  write(ledgerEventPath(move2), move2);
  write(mirrorFile, mirror(move2, true));
  const moved = commit("second signed earlier move");
  await t.test("D-P3 the last valid move wins", () => validate(root, opening));
  await t.test("a later correction cannot hide a mismatched historic mirror", async () => {
    write(mirrorFile, anchorMirror);
    commit("historic mirror mismatch");
    write(mirrorFile, mirror(move2, true));
    commit("restore mirror bytes");
    try { await assert.rejects(validate(root, opening), /mirror mismatch/); }
    finally { git("checkout", "--quiet", "--detach", moved); }
  });
  await t.test("A2 007 and mirror cannot be split into two Git commits", async () => {
    git("checkout", "--quiet", "--detach", enrolled);
    write(ledgerEventPath(anchor), anchor);
    commit("incomplete anchor commit");
    write(mirrorFile, anchorMirror);
    commit("late mirror");
    try { await assert.rejects(validate(root, opening), /Missing attestation-effective mirror/); }
    finally { git("checkout", "--quiet", "--detach", anchored); }
  });
});

test("A2 registry assigns writer seats and rejects role, model, operator and address-only claims", () => {
  const registry = readWriterRegistry(repo);
  const actor = "JAI::DEV::BUILDER::GPT-6:HIGH::2026:12:03:01::OPEN";
  assert.equal(registryWriterContext(registry, "builder", "ChatGPT / Codex", actor).actorId, actor);
  assert.throws(() => assertWriterIdentity({ actor_id: actor, writer_role: "builder",
    receipt_class: "B9-CLASS-004 / DELIVERY_RECEIPT" }), /Invalid writer seat/);
  const title = "JAI::DEV::BUILDER::2026:12:03:01::OPEN";
  assert.throws(() => registryWriterContext(registry, "builder", "ChatGPT / Codex", title), /model family/);
  assert.throws(() => registryWriterContext(registry, "builder", "ChatGPT / Codex", actor.replace("GPT-6", "CLAUDE")), /model family/);
  for (const principal of ["Claude", "JAI::DEV::OPERATOR", "ARCHITECT:SUPPORT", "JAI::COUNCIL::VERIFIER:AUDITOR",
    "JAI::AGENT::ATLAS"]) assert.throws(() => registryWriterContext(registry, "builder", principal, actor), /Unregistered writer/);
});

test("A2 tool capability and seat CLI cannot bypass verification or emit control-thread receipts", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jai-keygen-path-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const validator = path.join(repo, "portal/scripts/validate-package-format-2.mjs");
  const cli = path.join(repo, "portal/scripts/jai-receipt.mjs");
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "PATH"));
  const missing = spawnSync(process.execPath, [validator, "--base-sha", baseline], {
    cwd: root, env: { ...env, PATH: root }, encoding: "utf8",
  });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /ssh-keygen is required/);
  // Launch a real broken stub via a child-only preload. This also works on Windows,
  // where spawnSync cannot execute a shell-script shim as the ssh-keygen executable.
  const stub = path.join(root, "broken-ssh-keygen.cjs");
  const calls = path.join(root, "stub-calls");
  const preload = path.join(root, "broken-tool-preload.cjs");
  fs.writeFileSync(stub, 'require("node:fs").appendFileSync(process.argv[2], "called\\n"); process.exit(0);\n');
  fs.writeFileSync(preload, [
    'const child = require("node:child_process");',
    'const launch = child.spawnSync;',
    'child.spawnSync = (command, args, options) => command === "ssh-keygen"',
    '  ? launch(process.execPath, [' + JSON.stringify(stub) + ', ' + JSON.stringify(calls) + '], options)',
    '  : launch(command, args, options);',
    'require("node:module").syncBuiltinESMExports();',
  ].join("\n"));
  const w1Head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
  const broken = spawnSync(process.execPath, ["--require", preload, validator, "--base-sha", w1Head], {
    cwd: repo, encoding: "utf8",
  });
  assert.equal(fs.readFileSync(calls, "utf8"), "called\ncalled\n");
  assert.notEqual(broken.status, 0);
  assert.match(broken.stderr, /ssh-keygen is required \(OpenSSH >= 8\.2\)/);
  const implementation = fs.readFileSync(validator, "utf8");
  assert.doesNotMatch(implementation, /(?:skip|bypass|disable)[_-]?(?:ssh|attest)|--(?:no|skip)-(?:ssh|attest)/i);
  const denied = spawnSync(process.execPath, [cli, "append", "unused", "unused", baseline, baseline,
    "control-thread", "Jerry Ingram", "Jerry Ingram", "unused.json"], { cwd: root, encoding: "utf8" });
  assert.notEqual(denied.status, 0);
  assert.match(denied.stderr, /only builder and verifier/);
  const event = { hello: "hash fixture" };
  const file = path.join(root, "draft.json");
  fs.writeFileSync(file, JSON.stringify({ ...event, human_attestation: { old: true } }));
  const hash = execFileSync(process.execPath, [cli, "hash", file], { cwd: root, encoding: "utf8" }).trim();
  assert.equal(hash, receiptHash(event));
});
