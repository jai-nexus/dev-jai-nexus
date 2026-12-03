import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import Ajv2020 from "ajv/dist/2020.js";
import { parseJaiAddress } from "../../../../scripts/lib/jai-handle.mjs";
import rolemap from "../../../../../roles/rolemap.json";
import { importLegacyPing, importPingV13, parseAddress, validatePacket } from "./packetContract";
import { parseSessionId } from "../../../../scripts/validate-package-format-2.mjs";

const sha = "a".repeat(40);
const seat = "JAI::DEV::BUILDER";
const instance = seat + "::GPT-6.2-ASTRA::EXTRA-HIGH::2026-11-20.02";
const ping = { protocol: "JAI::PING:1.1", packet_id: "PING-B1", in_reply_to: null,
  from: "JAI::COUNCIL::ARCHITECT", to: seat, delivery_mode: "ROLE_ANYCAST", expected_base_sha: sha,
  repo_mutations_authorized: true, action_scope: ["inspect receipt"], authority_from_address: false,
  layer_2_spend_usd: 0, verifier_authority: false, merge_authorized: false };
const context = { currentBaseSha: sha };

test("packet module initializes and parses in an isolated runtime without Node modules", () => {
  const source = readFileSync(new URL("./packetContract.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const sandbox = { exports: {} as typeof import("./packetContract"),
    require(name: string) {
      if (name === "../../../../scripts/lib/jai-handle.mjs") return { parseJaiAddress };
      if (name === "ajv/dist/2020.js") return { default: Ajv2020 };
      throw new Error("Unexpected runtime dependency: " + name);
    } };
  runInNewContext(compiled, sandbox);
  assert.equal(sandbox.exports.parseAddress(instance).seat, seat);
});

test("ratified planes accept broadcasts and canonical seats accept addressed packets", () => {
  for (const plane of ["COUNCIL", "DEV", "AGENT", "EXT", "DOCS", "SECURITY", "RUNTIME"]) {
    validatePacket({ ...ping, to: "JAI::" + plane, delivery_mode: "PLANE_BROADCAST", repo_mutations_authorized: false }, context);
  }
  for (const plane of ["COUNCIL", "DEV"]) {
    for (const role of ["ARCHITECT", "BUILDER", "AUDITOR", "VERIFIER", "OPERATOR", "LIBRARIAN", "AUDIT", "FORMAT", "EXECUTOR", "BENCH", "DIRECT"])
      validatePacket({ ...ping, to: ["JAI", plane, role].join("::"), repo_mutations_authorized: false }, context);
  }
  for (const to of ["JAI::SECURITY::AUDIT", "JAI::RUNTIME::EXECUTOR",
    "JAI::AGENT::BENCH", "JAI::EXT::DIRECT", "JAI::DOCS::ARCHIVIST", "JAI::AUDIT::RISK_REVIEWER",
    "JAI::AGENT::SYNTHESIZER", "JAI::SECURITY::GATE_REVIEWER"]) {
    validatePacket({ ...ping, to, repo_mutations_authorized: false }, context);
    assert.throws(() => validatePacket({ ...ping, to }, context), /repository role/);
  }
  for (const to of rolemap.knownRoles) validatePacket({ ...ping, to }, context);
});

test("packet and ledger parsers agree on structural seats and undeclared session fields", () => {
  for (const part of ["DEV", "BUILDER", "GPT-6.2-ASTRA", "EXTRA-HIGH"]) {
    const id = instance.replace(part, "UNDECLARED");
    assert.deepEqual(parseAddress(id), parseSessionId(id));
    assert.equal(parseAddress(id).declared, false);
  }
  for (const id of ["JAI::7DOCS::VERIFIER", "JAI::DOCS::RISK-REVIEWER", "JAI::A.B::READER"]) {
    assert.throws(() => parseAddress(id));
    assert.throws(() => parseSessionId(id));
  }
});

test("positional seats retain every known dev role and validate dated sessions", () => {
  for (const role of rolemap.knownRoles) assert.equal(parseAddress(role).seat, role);
  assert.deepEqual(parseAddress(instance), { seat, session: true, declared: true });
  for (const id of [seat + "::GPT", instance + "::EXTRA", instance.replace("11-20", "02-30"),
    instance.replace(".02", ".2"), instance.replace("BUILDER", "9MADE_UP"), instance.replace("EXTRA-HIGH", "")])
    assert.throws(() => parseAddress(id));
});

test("address scope and unicast attestation are independent checks", () => {
  validatePacket(ping, context);
  const broadcast = { ...ping, delivery_mode: "PLANE_BROADCAST", to: "JAI::DEV", repo_mutations_authorized: false };
  validatePacket(broadcast, context);
  assert.throws(() => validatePacket({ ...broadcast, repo_mutations_authorized: true }, context));
  assert.throws(() => validatePacket({ ...ping, to: instance }, context));
  const unicast = { ...ping, delivery_mode: "INSTANCE_UNICAST", to: instance };
  validatePacket(unicast, { ...context, attestedRecipient: instance });
  assert.throws(() => validatePacket(unicast, context));
  const undeclared = instance.replace("EXTRA-HIGH", "UNDECLARED");
  assert.equal(parseAddress(undeclared).declared, false);
  assert.throws(() => validatePacket({ ...unicast, to: undeclared }, { ...context, attestedRecipient: undeclared }));
});

test("reply correlation, exact base and explicit limits fail closed", () => {
  const pong = { ...ping, protocol: "JAI::PONG:1.1", packet_id: "PONG-B1", in_reply_to: ping.packet_id };
  validatePacket(pong, { ...context, replyTo: ping.packet_id });
  assert.throws(() => validatePacket(pong, { ...context, replyTo: "different" }));
  for (const change of [{ protocol: "JAI::PING/1.0" }, { packet_id: "" }, { delivery_mode: "ALL" },
    { expected_base_sha: "b".repeat(40) }, { expected_base_sha: "abc" }, { action_scope: [] },
    { authority_from_address: true }, { repo_mutations_authorized: undefined }, { layer_2_spend_usd: 1 },
    { verifier_authority: true }, { merge_authorized: true }]) {
    assert.throws(() => validatePacket({ ...ping, ...change }, context));
  }
});

test("legacy import projects a read-only provenance record", () => {
  const legacy = importLegacyPing({ protocol: "JAI::PING/1.0", envelope_id: "legacy-1", repo_mutations_authorized: true });
  assert.equal(legacy.repo_mutations_authorized, false);
  assert.equal(legacy.authority_granted, false);
  assert.ok(Object.isFrozen(legacy));
  assert.throws(() => validatePacket(legacy, context));
  assert.throws(() => importLegacyPing(ping));
});

const v13 = {
  protocol: "JAI::PING:1.3", msg_id: "PING-A2-001", packet_kind: "PING",
  timestamp_utc: "2026-12-03T12:00:00Z", as_of_utc: "2026-12-03T12:00:00Z",
  from: "CONTROL_THREAD", to: ["JAI::DEV::BUILDER"], cc: ["ARCHITECT:SUPPORT"],
  posture: "STRICT_EXPLORATION_QUARANTINE",
  authority: { authority_effect: "NONE", repo_mutations_authorized: false, linear_mutations_authorized: false,
    astra_burn_authorized: false, l2_spend_cap_usd: "0.00", production_actions_authorized: false },
  subject: "Check the receipt", statements: [{ kind: "PROPOSAL", code: "Q1", summary: "Push the branch", evidence_refs: [] }],
};
const bridgeContext = { ...context, seats: new Set(["CONTROL_THREAD", "JAI::DEV::BUILDER", "ARCHITECT:SUPPORT"]),
  ledger: new Map<string, string>() };

test("v1.3 bridge projects read-only canonical packets for to and cc", async () => {
  const result = await importPingV13({ jai_ping: v13 }, bridgeContext);
  assert.equal(result.packets.length, 2);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.duplicate, false);
  for (const packet of result.packets) {
    validatePacket(packet, context);
    assert.equal(packet.protocol, "JAI::PING:1.1");
    assert.equal(packet.repo_mutations_authorized, false);
    assert.equal(packet.authority_from_address, false);
    assert.equal(packet.verifier_authority, false);
    assert.equal(packet.merge_authorized, false);
    assert.equal(packet.layer_2_spend_usd, 0);
  }
});

test("v1.3 bridge denies malformed, conflicting, and unbound envelopes", async () => {
  for (const change of [
    { from: "CONTROL_THREAD\n" }, { msg_id: "PING-A2-001\n" }, { to: ["JAI::DEV::VERIFIER"] },
    { to: ["CONTROL_THREAD"] }, { cc: ["JAI::DEV::BUILDER"] },
    { authority: { ...v13.authority, repo_mutations_authorized: true } },
    { in_reply_to: "PING-A2-000" }, { protocol: "JAI::PING:1.2" }, { unknown_field: true },
  ]) await assert.rejects(importPingV13({ jai_ping: { ...v13, ...change } }, bridgeContext));
  const first = await importPingV13({ jai_ping: v13 }, bridgeContext);
  const ledger = new Map([[v13.msg_id, first.digest]]);
  const reordered = Object.fromEntries(Object.entries(v13).reverse());
  const duplicate = await importPingV13({ jai_ping: reordered }, { ...bridgeContext, ledger });
  assert.equal(duplicate.duplicate, true);
  assert.deepEqual(duplicate.packets, []);
  await assert.rejects(importPingV13({ jai_ping: { ...v13, subject: "Different payload" } }, { ...bridgeContext, ledger }), /L4/);
});

test("v1.3 PONG must match its slot and reference an observed message", async () => {
  const pong = { ...v13, packet_kind: "PONG", msg_id: "PONG-A2-001", in_reply_to: v13.msg_id,
    sender_slot: v13.from, response: { disposition: "SUPPORT", basis: "Synthetic", advisory_only: true } };
  await assert.rejects(importPingV13({ jai_ping: pong }, bridgeContext), /L5/);
  const bound = { ...bridgeContext, ledger: new Map([[v13.msg_id, "a".repeat(64)]]) };
  await assert.rejects(importPingV13({ jai_ping: { ...pong, sender_slot: "ARCHITECT:SUPPORT" } }, bound), /L1/);
  const result = await importPingV13({ jai_ping: pong }, bound);
  assert.deepEqual(result.replies, [v13.msg_id]);
  assert.equal(result.source_kind, "PONG");
  assert.equal(result.packets[0].protocol, "JAI::PING:1.1");
});
