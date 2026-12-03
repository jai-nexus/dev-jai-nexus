#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { isScalar, parseDocument } from "yaml";
import { isAddressOnly, parseJaiAddress, sessionModel } from "./lib/jai-handle.mjs";
import { HISTORICAL_TREE, verifyHistoricalMotions } from "./build-motion-snapshot.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const BASELINE = "2a6fbfc7828e20c41fb4fcc8d0ff949b4f62aab8";
const SCHEMA = ".nexus/context/package-format-2.schema.json";
const SCHEMA_21 = ".nexus/context/package-format-2-1.schema.json";
const P3_OPENING = "f224f197b065ea6d734ffd0f34ae0cceeb0336be";
const FORMAT_21_BLOB = "1889c37c833523e415fa10e79096eacf6bbfd5ee";
const kinds20 = ["corpus", "motion", "amendment", "program", "batches", "lane_contract", "lane_estimate", "ledger_event", "conjecture"];
const kinds21 = [...kinds20, "lane_lineage"];
const P3_SLUG = "jai-founder-developer-workflow-pilot-v0";
const SCOPED_RECEIPTS = new Set(["005", "007", "011"]);
const AMENDMENT_ID = "amendment-01-q4m11y26-p2-scoping-and-format-2";
const AMENDMENT = ".nexus/amendments/corpus-v1/motion-0248/" + AMENDMENT_ID + ".yaml";
const HEX_SHA = /^[a-f0-9]{40}$/;
const PROGRAMS = ".nexus/programs/";
const LEDGER = ".nexus/ledger/";
const CONJECTURES = ".nexus/conjectures/";
const MOTIONS = ".nexus/motions/";

function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

function git(root, ...args) {
  try {
    return execFileSync("git", ["--no-replace-objects", ...args], {
      cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1" },
    });
  } catch (error) {
    throw new Error("Git history or object check failed: git " + args.join(" ") + "\n" + (error.stderr || error.message));
  }
}

function splitPaths(output) {
  return output.split("\0").filter(Boolean);
}

function verifyHistory(root, suppliedBase) {
  const base = suppliedBase ?? git(root, "rev-parse", "--verify", "refs/remotes/origin/main^{commit}").trim();
  requireThat(HEX_SHA.test(base), "Comparison requires an exact Git base SHA");
  requireThat(git(root, "rev-parse", "--is-shallow-repository").trim() === "false", "Incomplete Git comparison history: shallow repository");
  git(root, "cat-file", "-e", base + "^{commit}");
  git(root, "merge-base", "--is-ancestor", BASELINE, base);
  git(root, "merge-base", "--is-ancestor", base, "HEAD");
  const historical = new Set();
  const headTrees = new Set(splitPaths(git(root, "ls-tree", "-z", "HEAD:.nexus/motions")));
  for (const row of splitPaths(git(root, "ls-tree", "-z", HISTORICAL_TREE))) {
    historical.add(row.split("\t")[1]);
    requireThat(headTrees.has(row), "Historical Motion tree differs from the accepted baseline: " + row);
  }
  const immutable = name => {
    if (name.startsWith(MOTIONS)) return historical.has(name.split("/")[2]);
    return name.startsWith(LEDGER) || name.startsWith(".nexus/amendments/") ||
      (name.startsWith(PROGRAMS) && /\/lanes\/[^/]+\/(?:contract|estimate|lineage)\.yaml$/.test(name));
  };
  function compare(...revisions) {
    const names = splitPaths(git(root, "diff", "--no-ext-diff", "--no-renames", "--diff-filter=CDMRTUXB",
      "--name-only", "-z", ...revisions, "--", MOTIONS, LEDGER, PROGRAMS, ".nexus/amendments/"));
    for (const name of names) requireThat(!immutable(name), "Immutable historical record changed: " + name);
  }
  // Inspect each edge so a later revert cannot mask a committed overwrite.
  const history = git(root, "rev-list", "--parents", base + "..HEAD").trim();
  for (const row of history.split("\n").filter(Boolean)) {
    const [commit, ...parents] = row.split(" ");
    requireThat(parents.length, "Incomplete comparison ancestry at " + commit);
    for (const parent of parents) compare(parent, commit);
  }
  compare("--cached", "HEAD");
  compare("HEAD");
  return base;
}

function readRecord(root, name, checkTokens = false) {
  const raw = fs.readFileSync(path.join(root, name), "utf8");
  if (name.endsWith(".json")) JSON.parse(raw);
  const doc = parseDocument(raw, { schema: "core", uniqueKeys: true, stringKeys: true });
  requireThat(!doc.errors.length && !doc.warnings.length, name + ": " + [...doc.errors, ...doc.warnings].join(", "));
  if (checkTokens) {
    const format = doc.get("package_format", true);
    if (format !== undefined) {
      requireThat(isScalar(format) && raw.slice(format.range[0], format.range[1]) === "2",
        name + ': package_format must use the integer token 2');
    }
    const revision = doc.get("format_revision", true);
    if (revision !== undefined) {
      requireThat(isScalar(revision) && raw.slice(revision.range[0], revision.range[1]) === '"2.1"',
        name + ': format_revision must use the quoted token "2.1"');
    }
  }
  return doc.toJS({ maxAliasCount: 0 });
}

function filesIn(root, dir) {
  if (!fs.existsSync(path.join(root, dir))) return [];
  const info = fs.lstatSync(path.join(root, dir));
  requireThat(info.isDirectory(), "Expected canonical directory: " + dir);
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).sort((a, b) => compareText(a.name, b.name)).flatMap(entry => {
    const name = dir + "/" + entry.name;
    if (entry.isDirectory()) return filesIn(root, name);
    requireThat(entry.isFile(), "Unexpected link or special file: " + name);
    return [name];
  });
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function discover(root, historical) {
  requireThat(fs.lstatSync(path.join(root, ".nexus")).isDirectory(), "Invalid .nexus root");
  const legacy = new Set(splitPaths(git(root, "ls-tree", "-r", "-z", "--name-only", BASELINE, "--", PROGRAMS)));
  const names = [".nexus/corpus.yaml", ...filesIn(root, ".nexus/amendments"),
    ...filesIn(root, ".nexus/programs").filter(name => !legacy.has(name)),
    ...filesIn(root, ".nexus/ledger"), ...filesIn(root, ".nexus/conjectures")];
  requireThat(names.includes(AMENDMENT), "Missing external scoping amendment: " + AMENDMENT);
  for (const entry of fs.readdirSync(path.join(root, MOTIONS), { withFileTypes: true })) {
    if (historical.has(entry.name)) continue;
    requireThat(entry.isDirectory() && /^motion-\d{4}$/.test(entry.name) && Number(entry.name.slice(7)) > 248,
      "Unexpected Motion coordinate: " + entry.name);
    names.push(MOTIONS + entry.name + "/motion.yaml");
  }
  requireThat(!filesIn(root, ".nexus/pulses").length, "Pulse namespace is dormant");
  // Historical layouts stay readable. A new-format record cannot obtain an
  // exemption by declaring itself inside an old package or a context folder.
  const known = new Set([...names, SCHEMA, SCHEMA_21]);
  const candidates = new Set([
    ...splitPaths(git(root, "diff", "--diff-filter=ACMRT", "--name-only", "-z", BASELINE, "--", ".nexus")),
    ...splitPaths(git(root, "ls-files", "--others", "--exclude-standard", "-z", "--", ".nexus")),
  ]);
  for (const name of candidates) {
    if (known.has(name) || !/\.(ya?ml|json)$/i.test(name)) continue;
    requireThat(fs.lstatSync(path.join(root, name)).isFile(), "Invalid record path: " + name);
    const raw = fs.readFileSync(path.join(root, name), "utf8");
    if (!raw.includes("package_format") && !raw.includes("document_kind")) continue;
    const record = readRecord(root, name);
    requireThat(record?.package_format !== 2 && !record?.document_kind, "Misplaced Package Format 2 document: " + name);
  }
  return names.sort(compareText);
}

function usesFormat21(doc) {
  return doc?.corpus_id === "corpus-v1" && doc.motion_id === "motion-0248" &&
    doc.program_code === "Q4M12Y26-P3" && doc.program_id === P3_SLUG && doc.program_slug === P3_SLUG;
}

function programKey(doc) {
  return [doc.corpus_id, doc.motion_id, doc.program_code].join("/");
}

function laneKey(doc, lane = doc.lane_coordinate) {
  return programKey(doc) + "/" + lane;
}

function programDir(doc) {
  return PROGRAMS + [doc.corpus_id, doc.motion_id, doc.program_slug].join("/");
}

function contractPath(doc) {
  return programDir(doc) + "/lanes/" + doc.lane_coordinate + "/contract.yaml";
}

function laneLineagePath(doc) {
  return programDir(doc) + "/lanes/" + doc.lane_coordinate + "/lineage.yaml";
}

function canonicalPath(doc) {
  switch (doc.document_kind) {
    case "corpus": return ".nexus/corpus.yaml";
    case "motion": return MOTIONS + doc.motion_id + "/motion.yaml";
    case "amendment": return ".nexus/amendments/" + [doc.corpus_id, doc.motion_id, doc.amendment_id].join("/") + ".yaml";
    case "program": return programDir(doc) + "/program.yaml";
    case "batches": return programDir(doc) + "/batches.yaml";
    case "lane_contract": return contractPath(doc);
    case "lane_lineage": return laneLineagePath(doc);
    case "lane_estimate": return programDir(doc) + "/lanes/" + doc.lane_coordinate + "/estimate.yaml";
    case "conjecture": return CONJECTURES + doc.conjecture_id + ".yaml";
    case "ledger_event": {
      const utc = doc.timestamp.replace(/[-:.]/g, "");
      return LEDGER + [doc.corpus_id, doc.motion_id, doc.program_slug, doc.lane_coordinate, doc.writer_role,
        utc + "-" + doc.event_id + ".json"].join("/");
    }
    default: throw new Error("Unknown document kind");
  }
}

// The writer must validate every identity before using it as a Git path.
function loadSchemas(root, historicOpening = false) {
  const ajv = new Ajv2020({ strict: true, ownProperties: true });
  addFormats(ajv);
  function load(file, version, kinds, sourceRoot = root) {
    const schema = readRecord(sourceRoot, file);
    const id = "urn:jai-nexus:package-format:2:" + version;
    requireThat(schema?.$id === id && schema.oneOf?.length === kinds.length &&
      kinds.every(kind => schema.oneOf.some(branch => branch.$ref === "#/$defs/" + kind) &&
        schema.$defs?.[kind]?.additionalProperties === false && schema.$defs[kind].properties?.document_kind?.const === kind),
      "Invalid Package Format 2 schema envelope or discriminator: " + file);
    return { id, check: ajv.compile(schema) };
  }
  const v20 = load(SCHEMA, "v0", kinds20);
  // Receipt consumers can replay a legacy checkout that predates the 2.1 file.
  const source21 = historicOpening ? ROOT : root;
  if (historicOpening) {
    requireThat(git(ROOT, "hash-object", "--", SCHEMA_21).trim() === FORMAT_21_BLOB,
      "Historic P3 opening replay requires the pinned 2.1 schema");
  }
  const v21 = fs.existsSync(path.join(source21, SCHEMA_21)) ? load(SCHEMA_21, "v1", kinds21, source21) : null;
  return { ajv, v20, v21 };
}

function schemaFor(doc, { v20, v21 }) {
  if (!usesFormat21(doc)) return v20;
  requireThat(v21, "Missing Package Format 2.1 schema: " + SCHEMA_21);
  return v21;
}

let ledgerSchemas;
export function ledgerEventPath(event) {
  const schemas = ledgerSchemas ??= loadSchemas(ROOT);
  const { ajv } = schemas;
  const schema = schemaFor(event, schemas);
  const check = ajv.getSchema(schema.id + "#/$defs/ledger_event");
  requireThat(check(event), "Invalid ledger event: " + ajv.errorsText(check.errors));
  return canonicalPath(event);
}

function unique(map, key, value) {
  requireThat(!map.has(key), "Duplicate canonical identity: " + key);
  map.set(key, value);
}

function checkDag(contracts) {
  const done = new Set();
  const visiting = new Set();
  function visit(key) {
    if (done.has(key)) return;
    requireThat(!visiting.has(key), "Dependency DAG cycle: " + key);
    const lane = contracts.get(key);
    requireThat(lane, "Missing dependency: " + key);
    visiting.add(key);
    for (const dependency of lane.depends_on) visit(laneKey(lane, dependency));
    visiting.delete(key);
    done.add(key);
  }
  for (const key of contracts.keys()) visit(key);
}

function bindSource(root, source) {
  const sourcePath = source.path.toLowerCase();
  requireThat(!sourcePath.startsWith(CONJECTURES) &&
    !sourcePath.startsWith("config/quarantine/") &&
    !sourcePath.startsWith("chambers/chamber-a/") &&
    !sourcePath.includes("chamber-a-7of7-seal") &&
    !sourcePath.split("/").includes("jai-exploration") &&
    sourcePath !== "docs/reference/q4m12y26-p3-a1-chamber-a-quarantine-manifest-v0.md",
  "Chamber A cannot supply authoritative evidence: " + source.path);
  git(root, "merge-base", "--is-ancestor", source.source_commit, "HEAD");
  const entry = git(root, "ls-tree", "-z", source.source_commit, "--", source.path);
  requireThat(["100644", "100755"].some(mode => entry === mode + " blob " + source.source_blob + "\t" + source.path + "\0"),
    "Unbound source blob: " + source.path);
  git(root, "cat-file", "-e", source.source_blob + "^{blob}");
}

// RFC 8785 ordering for the schema's finite JSON scalar/array/object domain.
export function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + Array.from(value, canonicalJson).join(",") + "]";
  if (value && typeof value === "object") {
    requireThat([Object.prototype, null].includes(Object.getPrototypeOf(value)), "Expected plain JSON object");
    return "{" + Object.keys(value).sort().map(key => canonicalJson(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  requireThat(value === null || typeof value === "boolean" || Number.isFinite(value) ||
    (typeof value === "string" && value.isWellFormed()), "Invalid JCS scalar");
  return JSON.stringify(value);
}

export function receiptHash(event) {
  return createHash("sha256").update("JAI-RECEIPT-v1\0").update(canonicalJson(event)).digest("hex");
}

// Actor strings label observations. Authentication and human acceptance are external.
export function parseSessionId(id) {
  return parseJaiAddress(id);
}

const writerSeats = new Map([
  ["builder", "JAI::DEV::BUILDER"],
  ["verifier", "JAI::DEV::VERIFIER"],
]);

function assertWriterIsNotAddressOnly(identity, context) {
  requireThat(!isAddressOnly(identity), "Address-only seat cannot act as a writer or signer: " + context);
}

export function assertAttestationScope(event, effectiveFromUtc) {
  if (!usesFormat21(event) || event.writer_role !== "control-thread" || effectiveFromUtc == null) return;
  if (SCOPED_RECEIPTS.has(event.receipt_class.slice("B9-CLASS-".length, "B9-CLASS-".length + 3)) &&
      Date.parse(event.timestamp) >= Date.parse(effectiveFromUtc)) {
    requireThat(event.human_attestation, "Control-thread receipt requires human_attestation at or after the anchor");
  }
}

export function assertWriterIdentity(event) {
  if (usesFormat21(event)) {
    assertWriterIsNotAddressOnly(event.principal_id, event.principal_id);
    assertWriterIsNotAddressOnly(event.actor_id, event.actor_id);
    if (event.human_attestation) {
      const { human_attestation: attestation, ...payload } = event;
      assertWriterIsNotAddressOnly(attestation.signer_principal, attestation.signer_principal);
      requireThat(event.writer_role === "control-thread" && attestation.signer_principal === event.principal_id,
        "Attestation signer must be the bound control-thread principal");
      requireThat(attestation.attested_payload_hash === receiptHash(payload), "Attestation payload hash mismatch");
    }
  }
  if (event.writer_role === "control-thread") {
    requireThat(event.actor_id === event.principal_id && !event.actor_id.startsWith("JAI::"),
      "Expected exact human principal attribution");
    return;
  }
  requireThat(!event.receipt_class.startsWith("B9-CLASS-007"), "Human control principal required");
  const actor = parseSessionId(event.actor_id);
  const model = sessionModel(event.actor_id);
  const legacyForm = !event.actor_id.split("::")[3]?.includes(":");
  requireThat(actor.session && model && actor.seat === writerSeats.get(event.writer_role) &&
    (usesFormat21(event) || legacyForm), "Invalid writer seat: " + event.actor_id);
}

// Classify the session's model field independently of the contract principal's name.
function modelFamily(actorId) {
  const model = sessionModel(actorId) ?? "";
  if (/^(?:OPENAI|GPT|CHATGPT|CODEX|ASTRA|O[134])(?:[._-]|$)/.test(model)) return "OpenAI";
  if (/^(?:ANTHROPIC|CLAUDE|OPUS|SONNET|HAIKU|FABLE)(?:[._-]|$)/.test(model)) return "Anthropic";
  if (/^(?:GOOGLE|GEMINI)(?:[._-]|$)/.test(model)) return "Google";
  return undefined;
}

const REGISTRY = "config/identity/writer-identity-registry-v0.json";
const ALLOWED_SIGNERS = "config/identity/allowed_signers";
const ATTESTATION_MIRROR = "config/identity/attestation-effective.json";
const CONTROL_PRINCIPAL = "Jerry Ingram";
const P3_IDENTITY_PATH = "corpus-v1/motion-0248/" + P3_SLUG;
const fingerprintPattern = /^SHA256:[A-Za-z0-9+/]{43}$/;

function distinctStrings(value) {
  return Array.isArray(value) && value.every(item => typeof item === "string" && item.length > 0) &&
    new Set(value).size === value.length;
}

function parseIdentityJson(raw, file) {
  const data = JSON.parse(raw);
  const parsed = parseDocument(raw, { schema: "core", uniqueKeys: true, stringKeys: true });
  requireThat(!parsed.errors.length && !parsed.warnings.length, "Malformed identity JSON: " + file);
  return data;
}

function decodeRegistry(raw) {
  const registry = parseIdentityJson(raw, REGISTRY);
  requireThat(registry?.version === "jai.writer-identity-registry.v0" &&
    Array.isArray(registry.principals) && Array.isArray(registry.address_only), "Invalid writer identity registry");
  const entries = new Map();
  for (const entry of registry.principals) {
    requireThat(typeof entry?.principal_id === "string" && entry.principal_id.length > 0 &&
      entry.authority_granted === false && distinctStrings(entry.allowed_roles) && distinctStrings(entry.seats) &&
      !isAddressOnly(entry.principal_id) && entry.seats.every(seat => !isAddressOnly(seat)), "Invalid writer registry principal");
    if (entry.kind === "human") {
      requireThat(entry.principal_id === CONTROL_PRINCIPAL && entry.model_family === null &&
        canonicalJson(entry.allowed_roles) === '["control-thread"]' && canonicalJson(entry.seats) === '["CONTROL_THREAD"]' &&
        distinctStrings(entry.signer_fingerprints) && entry.signer_fingerprints.every(value => fingerprintPattern.test(value)),
      "Invalid control-thread registry entry");
    } else {
      requireThat(entry.kind === "agent" && !Object.hasOwn(entry, "signer_fingerprints") &&
        entry.allowed_roles.every(role => writerSeats.has(role) && entry.seats.includes(writerSeats.get(role))) &&
        (entry.allowed_roles.length ? ["OpenAI", "Anthropic", "Google"].includes(entry.model_family) : entry.model_family === null),
      "Invalid agent registry entry");
    }
    unique(entries, entry.principal_id, entry);
  }
  requireThat(entries.has(CONTROL_PRINCIPAL) && entries.get("JAI::DEV::OPERATOR")?.allowed_roles.length === 0,
    "Registry lacks control-thread or operator policy");
  const addressSeats = registry.address_only.map(entry => {
    requireThat(entry?.address_only === true && entry.authority_granted === false && isAddressOnly(entry.seat),
      "Invalid address-only identity registry entry");
    return entry.seat;
  });
  requireThat(distinctStrings(addressSeats) &&
    ["VERIFIER:AUDITOR", "ARCHITECT:SUPPORT", "JAI::COUNCIL::VERIFIER:AUDITOR", "JAI::COUNCIL::ARCHITECT:SUPPORT",
      "JAI::COUNCIL::*", "JAI::AGENT::ATLAS"].every(seat => addressSeats.includes(seat)), "Missing address-only registry seats");
  return entries;
}

function optionalRecord(root, file) {
  const filename = path.join(root, file);
  try {
    requireThat(fs.lstatSync(path.join(root, "config")).isDirectory() &&
      fs.lstatSync(path.join(root, "config/identity")).isDirectory() &&
      fs.lstatSync(filename).isFile(), "Invalid identity file or directory: " + file);
    return fs.readFileSync(filename, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export function readWriterRegistry(root = ROOT) {
  const raw = optionalRecord(root, REGISTRY);
  if (raw !== null) return decodeRegistry(raw);
  requireThat(path.resolve(root) !== path.resolve(ROOT) &&
    !git(root, "log", "-1", "--format=%H", "HEAD", "--", REGISTRY).trim(), "Writer identity registry is missing");
  return null;
}

export function readWriterRegistryAt(root, commit) {
  requireThat(HEX_SHA.test(commit), "Registry requires a pinned base commit");
  return decodeRegistry(git(root, "show", commit + ":" + REGISTRY));
}

function registeredWriter(registry, role, principalId) {
  const entry = registry.get(principalId);
  requireThat(entry?.allowed_roles.includes(role) && !isAddressOnly(principalId),
    "Unregistered writer principal or role: " + principalId + " / " + role);
  return entry;
}

export function registryWriterContext(registry, role, principalId, actorId) {
  const entry = registeredWriter(registry, role, principalId);
  assertWriterIsNotAddressOnly(actorId, actorId);
  if (role === "control-thread") {
    requireThat(actorId === principalId && entry.kind === "human", "Expected the registered human principal");
  } else {
    const address = parseSessionId(actorId);
    requireThat(address.session && entry.kind === "agent" && entry.seats.includes(address.seat) &&
      address.seat === writerSeats.get(role) && modelFamily(actorId) === entry.model_family,
    "Actor must use its registered writer seat and model family: " + actorId);
  }
  return { role, principalId, actorId };
}

function runSshKeygen(args, input) {
  const result = spawnSync("ssh-keygen", args, {
    input, encoding: "utf8", timeout: 10000, windowsHide: true, maxBuffer: 1024 * 1024,
  });
  requireThat(!result.error && !result.signal && Number.isInteger(result.status),
    "ssh-keygen is required (OpenSSH >= 8.2): " + (result.error?.code ?? result.signal ?? "no status"));
  return result;
}

function requireSshKeygen() {
  const help = runSshKeygen(["-?"]);
  const unknown = runSshKeygen(["-Y", "jai-capability-probe"]);
  requireThat(/-Y sign\b/.test(help.stderr + help.stdout) && /-Y verify\b/.test(help.stderr + help.stdout) &&
    /Unsupported operation for -Y/.test(unknown.stderr + unknown.stdout), "ssh-keygen is required (OpenSSH >= 8.2)");
}

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function signerKeys(raw) {
  const result = new Map();
  if (raw === null) return result;
  requireThat(!/[^\x09\x0a\x0d\x20-\x7e]/.test(raw), "Invalid allowed_signers encoding");
  for (const line of raw.split(/\r?\n/).map(value => value.trim())) {
    if (!line || line.startsWith("#")) continue;
    const parsed = /^"Jerry Ingram"[ \t]+(?:namespaces="jai-receipt-v1"[ \t]+)?((?:sk-)?ssh-ed25519(?:@openssh\.com)?)[ \t]+([A-Za-z0-9+/]+={0,2})(?:[ \t]+.*)?$/.exec(line);
    requireThat(parsed && ["ssh-ed25519", "sk-ssh-ed25519@openssh.com"].includes(parsed[1]), "Invalid allowed_signers entry");
    const blob = Buffer.from(parsed[2], "base64");
    requireThat(blob.toString("base64") === parsed[2] && blob.length >= 4 &&
      blob.readUInt32BE(0) === parsed[1].length && blob.subarray(4, 4 + parsed[1].length).toString() === parsed[1],
    "Invalid allowed_signers public key encoding");
    const fingerprint = "SHA256:" + createHash("sha256").update(blob).digest("base64").replace(/=+$/, "");
    unique(result, fingerprint, line);
  }
  requireThat(result.size > 0, "allowed_signers has no registered keys");
  return result;
}

function verifySshAttestation(doc, keys, file) {
  const { human_attestation: attestation, ...payload } = doc;
  requireThat(attestation.signer_principal === CONTROL_PRINCIPAL &&
    attestation.attested_payload_hash === receiptHash(payload), "Attestation signer or payload hash mismatch: " + file);
  const signer = keys.get(attestation.signer_key_fingerprint);
  requireThat(signer, "Attestation fingerprint is absent from allowed_signers: " + file);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jai-attestation-"));
  try {
    const signature = path.join(tmp, "receipt.sig");
    const trusted = path.join(tmp, "signers");
    fs.writeFileSync(signature, attestation.signature, { flag: "wx" });
    // Verify against exactly the row for the declared fingerprint.
    fs.writeFileSync(trusted, signer + "\n", { flag: "wx" });
    const result = runSshKeygen(["-Y", "verify", "-f", trusted, "-I", CONTROL_PRINCIPAL, "-n", "jai-receipt-v1",
      "-s", signature], attestation.attested_payload_hash);
    requireThat(result.status === 0, "Invalid SSH attestation: " + file);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function classOf(event) {
  return event.receipt_class?.slice(9, 12);
}

function governedControl(event) {
  return event.writer_role === "control-thread" && SCOPED_RECEIPTS.has(classOf(event));
}

function mirrorFor(record, derivation, timestamp) {
  return { effective_from_utc: timestamp, derivation, governing_receipt: {
    class: classOf(record.doc), stream_path: record.file, ulid: record.doc.event_id, receipt_hash: receiptHash(record.doc),
  } };
}

function snapshotRows(root, rev, paths) {
  return new Map(splitPaths(git(root, "ls-tree", "-r", "-z", rev, "--", ...paths)).map(row => {
    const [metadata, file] = row.split("\t");
    const [mode, type, blob] = metadata.split(" ");
    requireThat(type === "blob" && (mode === "100644" || mode === "100755"), "Invalid attestation history file: " + file);
    return [file, blob];
  }));
}

function verifyAttestationHistory(root, events, lineages, registry, comparison) {
  const material = [ALLOWED_SIGNERS, ATTESTATION_MIRROR, REGISTRY];
  const identityPaths = [ALLOWED_SIGNERS, ATTESTATION_MIRROR];
  const records = new Map([...events.filter(usesFormat21), ...lineages.values()].map(doc =>
    [canonicalPath(doc), doc]));
  const current = material.map(file => optionalRecord(root, file));
  for (const doc of records.values())
    requireThat(!(doc.evidence ?? []).some(ref => ref.path === ATTESTATION_MIRROR), "A receipt cannot cite the attestation mirror");
  const hasAttestation = [...records.values()].some(doc => doc.human_attestation || doc.attestation_effective_move ||
    doc.allowed_signers_sha256 || (doc.lane_coordinate === "A2" && doc.lane_status === "ACCEPTED" && classOf(doc) === "007"));
  const touched = git(root, "log", "-1", "--format=%H", "HEAD", "--", ...identityPaths).trim();
  if (current[0] === null && current[1] === null && !hasAttestation && !touched) {
    requireThat(!registry?.get(CONTROL_PRINCIPAL).signer_fingerprints.length, "Registry fingerprints require allowed_signers enrollment");
    return null;
  }

  const ledgerPath = LEDGER + P3_IDENTITY_PATH;
  const watched = [...material, ledgerPath, PROGRAMS + P3_IDENTITY_PATH + "/lanes"];
  const history = git(root, "log", "--first-parent", "--full-history", "--reverse", "--format=%H", "HEAD", "--", ...watched)
    .trim().split("\n").filter(Boolean);
  const finalBlobs = new Map([...records.keys()].map(file => [file, git(root, "hash-object", "--", file).trim()]));
  const seen = new Set(), enrolled = new Set();
  let keys = new Map(), digest = null, anchor = null, lastMove = null, fallback = null, unsignedThrough = null;
  let committedAnchor = false;
  const blobs = new Map();
  const readBlob = oid => {
    if (!oid) return null;
    if (!blobs.has(oid)) blobs.set(oid, git(root, "cat-file", "blob", oid));
    return blobs.get(oid);
  };

  function verifySnapshot(files, keysText, mirrorText, registryEntries, committed) {
    const newItems = [];
    const filesNow = new Set(files);
    for (const file of seen) requireThat(filesNow.has(file), "Attestation history removed a ledger or lineage record: " + file);
    for (const file of files) {
      if (!seen.has(file)) newItems.push({ file, doc: records.get(file) });
    }
    const newKeys = signerKeys(keysText);
    const newDigest = keysText === null ? null : sha256(keysText);
    const changed = digest !== newDigest;
    requireThat(digest === null || newDigest !== null, "allowed_signers was removed");
    const registrations = new Set();

    for (const item of newItems) {
      const { doc, file } = item;
      if (doc.human_attestation) {
        const registration = doc.allowed_signers_sha256 !== undefined;
        const verificationKeys = registration ? new Map([...keys, ...newKeys]) : newKeys;
        requireThat(newKeys.size > 0, "Attestation requires allowed_signers: " + file);
        verifySshAttestation(doc, verificationKeys, file);
      }
      if (doc.allowed_signers_sha256 !== undefined) {
        requireThat(doc.human_attestation && doc.allowed_signers_sha256 === newDigest && classOf(doc) === "005",
          "allowed_signers hash needs a signed control-thread key-registration 005: " + file);
        registrations.add(doc.human_attestation.signer_key_fingerprint);
      }
      if (doc.lane_coordinate === "A2" && doc.writer_role === "control-thread" && classOf(doc) === "007" && doc.lane_status === "ACCEPTED") {
        requireThat(doc.human_attestation && !fallback, "A2 acceptance anchor requires a unique signed control-thread 007");
        fallback = mirrorFor(item, "A2_007", doc.timestamp);
        committedAnchor = committed;
      }
    }

    if (changed) {
      requireThat(registrations.size > 0, "allowed_signers change requires a signed 005 carrying its SHA-256");
      if (digest !== null) requireThat([...registrations].some(fingerprint => keys.has(fingerprint)),
        "allowed_signers change requires a signature from the preceding signer set");
    }
    for (const fingerprint of registrations) enrolled.add(fingerprint);
    for (const fingerprint of newKeys.keys())
      requireThat(enrolled.has(fingerprint), "allowed_signers fingerprint has no signed key-registration 005: " + fingerprint);
    const registered = registryEntries?.get(CONTROL_PRINCIPAL).signer_fingerprints ?? [];
    requireThat(registered.length === newKeys.size && registered.every(fingerprint => newKeys.has(fingerprint) && enrolled.has(fingerprint)),
      "Registry signer fingerprints must match enrolled allowed_signers keys");
    keys = newKeys;
    digest = newDigest;

    const moves = newItems.filter(item => item.doc.attestation_effective_move)
      .sort((a, b) => compareText(a.doc.event_id, b.doc.event_id));
    for (const move of moves) {
      const { doc, file } = move;
      requireThat(doc.human_attestation, "Earlier-move 005 must be signed: " + file);
      requireThat(!lastMove || lastMove < doc.event_id, "Earlier-move 005 is out of ledger order: " + file);
      const effective = doc.attestation_effective_move.effective_from_utc;
      const previous = (anchor ?? fallback)?.effective_from_utc;
      requireThat(previous && effective < previous, "Attestation move must move the anchor earlier: " + file);
      requireThat(!unsignedThrough || effective > unsignedThrough, "Attestation move crosses a committed unsigned receipt: " + file);
      anchor = mirrorFor(move, "CT_005_EARLIER_MOVE", effective);
      lastMove = doc.event_id;
    }
    anchor ??= fallback;
    if (mirrorText === null) requireThat(anchor === null, "Missing attestation-effective mirror");
    else requireThat(anchor && canonicalJson(parseIdentityJson(mirrorText, ATTESTATION_MIRROR)) === canonicalJson(anchor), "Attestation-effective mirror mismatch");
    for (const { file, doc } of newItems) {
      assertAttestationScope(doc, anchor?.effective_from_utc ?? null);
      if (governedControl(doc) && !doc.human_attestation) {
        // New files in this snapshot were absent from the preceding committed snapshot.
        requireThat(!committedAnchor, "Unsigned governed receipt introduced at or after the committed A2 anchor: " + file);
        if (!unsignedThrough || doc.timestamp > unsignedThrough) unsignedThrough = doc.timestamp;
      }
      seen.add(file);
    }
  }

  for (const commit of history) {
    const rows = snapshotRows(root, commit, watched);
    const files = [...rows.keys()].filter(file => file.startsWith(LEDGER) || file.endsWith("/lineage.yaml"));
    for (const file of files) requireThat(finalBlobs.get(file) === rows.get(file),
      "Attestation history changed a ledger or lineage record: " + file);
    const [historicKeys, historicMirror, historicRegistry] = material.map(file => readBlob(rows.get(file)));
    verifySnapshot(files, historicKeys, historicMirror, historicRegistry === null ? null : decodeRegistry(historicRegistry), true);
  }
  verifySnapshot([...records.keys()], current[0], current[1], registry, false);
  if (committedAnchor) {
    const baseRows = snapshotRows(root, comparison, [ledgerPath]);
    if (baseRows.has(fallback.governing_receipt.stream_path)) {
      for (const [file, doc] of records) {
        if (governedControl(doc) && !doc.human_attestation)
          requireThat(baseRows.get(file) === finalBlobs.get(file), "Unsigned W1 receipt is absent from the anchored comparison base: " + file);
      }
    }
  }
  return anchor?.effective_from_utc ?? null;
}

function checkFounderClock(event, file) {
  if (!event.founder_clock) return;
  const { start, stop, excluded_idle_seconds } = event.founder_clock;
  const activeMinutes = (Date.parse(stop) - Date.parse(start) - 1000 * excluded_idle_seconds) / 60000;
  requireThat(event.founder_minutes_status === "MEASURED" && activeMinutes > 0 &&
    Math.abs(activeMinutes - event.observed_founder_minutes) <= 0.000001, "Founder clock minutes mismatch: " + file);
}

function checkEvents(root, events, contracts, effectiveFromUtc, registry) {
  const builderFamilies = new Map();
  for (const event of events) {
    if (event.writer_role !== "builder") continue;
    const family = modelFamily(event.actor_id);
    const key = laneKey(event);
    if (!builderFamilies.has(key)) builderFamilies.set(key, new Set());
    builderFamilies.get(key).add(family);
  }
  const previous = new Map();
  const ids = new Map();
  const previousIds = new Map();
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  // Canonical path order is (lane, writer, UTC, ULID). Each writer appends
  // to its namespace inside the single ledger. The lane contract pins its principal.
  for (const event of events) {
    const file = canonicalPath(event);
    unique(ids, event.event_id, file);
    const time = [...event.event_id.slice(0, 10)].reduce((n, char) => n * 32 + alphabet.indexOf(char), 0);
    requireThat(new Date(time).toISOString() === event.timestamp, "ULID timestamp mismatch: " + file);
    const lane = contracts.get(laneKey(event));
    requireThat(lane && Object.hasOwn(lane.writers, event.writer_role) && lane.writers[event.writer_role] === event.principal_id,
      "Unbound writer principal: " + file);
    requireThat(event.writer_role === "control-thread" || event.actor_id !== lane.writers["control-thread"],
      "Agent actor cannot equal the frozen control-thread principal: " + file);
    assertWriterIdentity(event);
    if (registry && usesFormat21(event)) registryWriterContext(registry, event.writer_role, event.principal_id, event.actor_id);
    if (event.receipt_class.startsWith("B9-CLASS-006")) {
      requireThat(event.writer_role === "verifier" && Object.hasOwn(lane.writers, "builder") &&
        lane.writers.builder !== event.principal_id, "Independent verifier required: " + file);
      const builders = builderFamilies.get(laneKey(event));
      const verifier = modelFamily(event.actor_id);
      requireThat(verifier && builders?.size && !builders.has(undefined),
        "Recognized builder and verifier model families required: " + file);
      requireThat(!builders.has(verifier), "Verifier shares builder model family: " + file);
    }
    bindSource(root, event.contract_source);
    requireThat(event.contract_source.path === contractPath(lane) &&
      git(root, "hash-object", "--", contractPath(lane)).trim() === event.contract_source.source_blob,
      "Event contract source mismatch: " + file);
    const stream = path.posix.dirname(file);
    if (usesFormat21(event)) {
      const previousId = previousIds.get(stream);
      requireThat(!previousId || event.event_id > previousId, "Non-increasing ULID in stream: " + file);
      previousIds.set(stream, event.event_id);
      const contractTime = Number(git(root, "show", "-s", "--format=%ct", event.contract_source.source_commit).trim()) * 1000;
      requireThat(Date.parse(event.timestamp) >= contractTime, "Receipt timestamp precedes contract commit: " + file);
      checkFounderClock(event, file);
      assertAttestationScope(event, effectiveFromUtc);
    }
    requireThat(event.prev_ledger_entry_hash === (previous.get(stream) ?? null), "Broken ledger predecessor: " + file);
    previous.set(stream, receiptHash(event));
  }
}

function checkLaneLineage(root, contracts, batches, lineages, estimates, events) {
  const receiptLanes = new Set(events.map(event => laneKey(event)));
  for (const [key, contract] of contracts) {
    if (!usesFormat21(contract)) continue;
    const batched = batches.has(key);
    const lineage = lineages.get(key);
    requireThat(batched !== Boolean(lineage), "Lane must have batch membership or lineage: " + key);
    if (!lineage) continue;

    const successor = laneKey(lineage, lineage.successor_lane);
    const batchId = lane => lane.replace(/\d+$/, "");
    requireThat(lineage.successor_lane !== lineage.lane_coordinate &&
      batchId(lineage.successor_lane) === batchId(lineage.lane_coordinate) &&
      batches.has(successor) && contracts.has(successor) && estimates.has(successor),
    "Lineage successor must be a batched lane with a contract and estimate in the same batch: " + key);
    requireThat(!receiptLanes.has(key), "Superseded lane has ledger receipts: " + key);
    const source = lineage.predecessor_contract;
    requireThat(source.path === contractPath(contract) &&
      git(root, "hash-object", "--", source.path).trim() === source.source_blob, "Lineage predecessor contract mismatch: " + key);
    bindSource(root, source);
    bindSource(root, lineage.decision);
    const signer = lineage.human_attestation.signer_principal;
    assertWriterIsNotAddressOnly(signer, key);
    requireThat(signer === contract.writers["control-thread"], "Lineage signer must be the bound control-thread principal: " + key);

    const lineageIntroduced = git(root, "log", "-1", "--format=%H", "--diff-filter=A", "HEAD", "--", laneLineagePath(lineage)).trim();
    for (const dependent of contracts.values()) {
      if (programKey(dependent) !== programKey(lineage) || !dependent.depends_on.includes(lineage.lane_coordinate)) continue;
      const dependentIntroduced = git(root, "log", "-1", "--format=%H", "--diff-filter=A", "HEAD", "--", contractPath(dependent)).trim();
      requireThat(dependentIntroduced && dependentIntroduced !== lineageIntroduced &&
        (!lineageIntroduced || git(root, "merge-base", dependentIntroduced, lineageIntroduced).trim() === dependentIntroduced),
      "Dependent contract must predate lineage: " + contractPath(dependent));
    }
  }
}

function checkScoping(root, doc, sequence) {
  requireThat(doc.governing_motion === doc.corpus_id + "/" + doc.motion_id &&
    doc.parent.path === MOTIONS + doc.motion_id, "Inconsistent governing Motion");
  git(root, "merge-base", "--is-ancestor", doc.parent.source_commit, "HEAD");
  requireThat(git(root, "rev-parse", doc.parent.source_commit + ":" + doc.parent.path).trim() === doc.parent.source_tree &&
    git(root, "cat-file", "-t", doc.parent.source_tree).trim() === "tree", "Unbound amendment parent tree");
  requireThat(JSON.stringify(doc.program_sequence) === JSON.stringify(sequence), "Amendment changed parent Program order");
  if (canonicalPath(doc) === AMENDMENT) requireThat(
    doc.decision_id === "CT-DECISION-2026-11-19-RATIFY-PACKAGE-FORMAT-2-AND-M1-EXTERNAL-TOPOLOGY-v0" &&
    doc.parent.source_commit === BASELINE && doc.principal_id === "Jerry Ingram" &&
    doc.program_code === "Q4M11Y26-P2" && doc.legacy_alias === "Q3M7Y26-P2", "Unknown scoping decision or Program crosswalk");
}

export async function validate(root = ROOT, base) {
  requireSshKeygen();
  const comparison = verifyHistory(root, base);
  const historical = await verifyHistoricalMotions(root);
  // P3-OPEN-2 predates the 2.1 schema file. Replay only that exact opening with A1's pinned schema.
  const historicOpening = comparison === P3_OPENING && git(root, "rev-parse", "HEAD").trim() === P3_OPENING;
  const schemas = loadSchemas(root, historicOpening);
  const registry = readWriterRegistry(root);
  const { ajv } = schemas;
  const docs = [];
  for (const name of discover(root, historical)) {
    requireThat(fs.lstatSync(path.join(root, name)).isFile(), "Invalid canonical file: " + name);
    requireThat(/\.(yaml|json)$/.test(name), "Unknown canonical document: " + name);
    const doc = readRecord(root, name, true);
    const { id, check } = schemaFor(doc, schemas);
    if (!check(doc)) {
      const branch = ajv.getSchema(id + "#/$defs/" + doc?.document_kind);
      if (branch) branch(doc);
      throw new Error(name + ": " + ajv.errorsText(branch?.errors ?? check.errors, { separator: "\n" }));
    }
    requireThat(canonicalPath(doc) === name, "Document identity/path mismatch: " + name);
    docs.push(doc);
  }
  const programs = new Map(), contracts = new Map(), ordinals = new Map(), amendments = new Map();
  const sequences = new Map();
  const lineages = new Map(), estimates = new Set(), batchedLanes = new Set();
  for (const doc of docs) {
    if (doc.motion_id && !sequences.has(doc.motion_id)) {
      const motion = readRecord(root, MOTIONS + doc.motion_id + "/motion.yaml");
      sequences.set(doc.motion_id, motion.program_sequence?.map(p => typeof p === "string" ? p : p.program_id));
    }
    if (doc.program_code) {
      const ordinal = Number(doc.program_code.split("-P")[1]);
      requireThat(sequences.get(doc.motion_id)?.[ordinal - 1] === doc.program_id, "Unknown Program identity: " + programKey(doc));
    }
    if (doc.document_kind === "amendment") {
      checkScoping(root, doc, sequences.get(doc.motion_id));
      unique(amendments, doc.motion_id + "/" + doc.program_id, doc);
    }
    if (doc.document_kind === "program") {
      unique(programs, programKey(doc), doc);
      unique(ordinals, doc.motion_id + "/" + doc.program_code.split("-P")[1], doc);
    }
    if (doc.document_kind === "lane_contract") {
      if (usesFormat21(doc)) {
        for (const [role, writer] of Object.entries(doc.writers)) {
          assertWriterIsNotAddressOnly(writer, laneKey(doc));
          if (registry) registeredWriter(registry, role, writer);
        }
      }
      unique(contracts, laneKey(doc), doc);
    }
    if (doc.document_kind === "lane_lineage") unique(lineages, laneKey(doc), doc);
    if (doc.document_kind === "lane_estimate") estimates.add(laneKey(doc));
    for (const source of doc.evidence ?? []) bindSource(root, source);
  }
  requireThat([...programs.values()].filter(p => p.status === "OPEN").length <= 1, "More than one active Program");
  for (const doc of docs) {
    if (doc.document_kind === "corpus") {
      for (const source of doc.sources) {
        const file = path.join(root, source);
        const canon = fs.realpathSync(path.join(root, ".nexus/canon")) + path.sep;
        requireThat(source.startsWith(".nexus/canon/") && fs.realpathSync(file).startsWith(canon) && fs.lstatSync(file).isFile(),
          "Corpus source outside the constitutional canon: " + source);
      }
    }
    if (!doc.program_code || doc.document_kind === "amendment") continue;
    const program = programs.get(programKey(doc));
    requireThat(program?.program_slug === doc.program_slug && program.program_id === doc.program_id, "Unbound Program: " + programKey(doc));
    const scope = amendments.get(doc.motion_id + "/" + doc.program_id);
    if (scope) requireThat(scope.program_code === doc.program_code && scope.program_slug === doc.program_slug, "Program crosswalk mismatch");
    if (scope && doc.document_kind === "lane_contract") {
      const plan = scope.topology;
      requireThat([...plan.batch_a, ...plan.batch_b, ...plan.batch_c].includes(doc.lane_coordinate), "Lane outside amended topology");
      if (plan.batch_c.includes(doc.lane_coordinate)) {
        const required = [...plan.batch_c_external_technical_dependencies, ...plan.batch_c_internal_dependencies[doc.lane_coordinate]];
        requireThat(required.length === doc.depends_on.length && required.every(dep => doc.depends_on.includes(dep)),
          "Batch C technical dependencies differ from the amended scope");
      }
    }
    if (doc.lane_coordinate) requireThat(contracts.has(laneKey(doc)), "Missing lane contract: " + laneKey(doc));
    if (doc.document_kind === "batches") {
      const lanes = new Set();
      const batches = new Map();
      for (const batch of doc.batches) {
        unique(batches, batch.batch_id, batch);
        for (const lane of batch.lanes) {
          requireThat(lane.replace(/\d+$/, "") === batch.batch_id && !lanes.has(lane) && contracts.has(laneKey(doc, lane)),
            "Unbound or duplicate batch lane: " + lane);
          lanes.add(lane);
          batchedLanes.add(laneKey(doc, lane));
        }
      }
    }
  }
  checkDag(contracts);
  const events = docs.filter(doc => doc.document_kind === "ledger_event");
  checkLaneLineage(root, contracts, batchedLanes, lineages, estimates, events);
  const effectiveFromUtc = verifyAttestationHistory(root, events, lineages, registry, comparison);
  checkEvents(root, events, contracts, effectiveFromUtc, registry);
  return { comparison, documents: docs.length, historical: historical.size };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    requireThat(!args.length || (args.length === 2 && args[0] === "--base-sha" && HEX_SHA.test(args[1])), "Usage: validate-package-format-2.mjs [--base-sha <40-hex-sha>]");
    const result = await validate(ROOT, args[1]);
    console.log("Package Format 2 PASS", JSON.stringify(result), "ZERO_GATES_GRANTED");
  } catch (error) {
    console.error("[validate-package-format-2] FAILED:", error.message);
    process.exitCode = 1;
  }
}
