export const HANDLE_VERSION = "jai_handle/0.3.1-A1";
const authority = "ZERO_GATES_GRANTED";
const token = /^[A-Z][A-Z0-9_]*$/;
const engineToken = /^[A-Z][A-Z0-9]*(?:[-.][A-Z0-9]+)*$/;
const sequence = /^(?:0[1-9]|[1-9][0-9])$/;
const reasoningLevels = new Set("INSTANT LOW MEDIUM HIGH XHIGH MAX ADAPTIVE MULTI UNSPEC UNKNOWN".split(" "));
const statuses = new Set("OPEN CLOSED DRAFT PAUSED SUPERSEDED ARCHIVED".split(" "));
const terminal = new Set(["CLOSED", "ARCHIVED", "SUPERSEDED"]);
const domains = new Set(("NEXUS CORE HOST CLONE CONTROL_THREAD COUNCIL EXPLORATION AGENT EXT RESEARCH EVAL DECISION " +
  "DEV ARCHITECTURE ACTIONS INTEGRATIONS OPS EDGE SECURITY SANDBOX TEST CLI VSCODE AUDIT CORPUS FORMAT DOCS DATA " +
  "KNOWLEDGE MEMORY PROVENANCE PRODUCT CUSTOMER FINANCE BILLING LEGAL GROWTH SUPPORT META UNRESOLVED PORTFOLIO SIMULATION").split(" "));
const roles = new Set(("ARCHITECT BUILDER VERIFIER LIBRARIAN AUDITOR PLANNER STRATEGIST PROPOSER CHALLENGER ARBITER " +
  "EVALUATOR COORDINATOR ROUTER ORCHESTRATOR RESEARCHER SCOUT INVESTIGATOR ANALYST SYNTHESIZER CURATOR ARCHIVIST " +
  "RECONCILER ENGINEER IMPLEMENTER INTEGRATOR TESTER OPERATOR SIMULATOR OPTIMIZER FORECASTER INSPECTOR VALIDATOR " +
  "REVIEWER GUARDIAN SENTINEL WARDEN REDTEAM STEWARD TRIAGE DISPATCHER PUBLISHER HANDLER").split(" "));
const agents = new Set(("ALPHA BETA GAMMA DELTA EPSILON ZETA OMEGA ATLAS ORION ATHENA HERMES ARGUS NOVA VEGA LYRA " +
  "SIRIUS POLARIS NEXUS AXIOM VECTOR PRISM HELIX SAGE LOGOS NOESIS SYNAPSE ORACLE FORGE SENTINEL PIVOT BEACON CIPHER").split(" "));
const reservedRoots = new Set("JAI NEXUS SYSTEM CONTROL ROOT ADMIN TEST LOCAL NULL".split(" "));
const aliases = Object.freeze({ "JAI::REVIEWER::EXPLORATION": "JAI::VERIFIER::EXPLORATION" });
const addressAliases = new Set(["VERIFIER:AUDITOR", "ARCHITECT:SUPPORT"]);
const qualifiedAddressAliases = new Set(["JAI::COUNCIL::VERIFIER:AUDITOR", "JAI::COUNCIL::ARCHITECT:SUPPORT"]);

function check(condition, code) {
  if (!condition) throw new Error(code);
}

function handleText(value) {
  check(typeof value === "string" && value.length > 0, "NOT_A_STRING");
  check(!value.includes("|"), "PIPE_BANNED");
  check(!/[^A-Za-z0-9:_\-.]/.test(value), "ILLEGAL_CHAR");
  return value;
}

function validDate(value) {
  const time = Date.parse(value + "T00:00:00Z");
  return !value.startsWith("0000-") && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function temporal(value, dual = false) {
  const parts = value.split(":");
  check(!(parts.length === 5 && statuses.has(parts[4])), "A2_NOT_ADOPTED");
  check(parts.length === (dual ? 5 : 4), "TEMPORAL_FORM");
  const [y, m, d, seq, epoch_seq = null] = parts;
  check(/^\d{4}$/.test(y) && /^\d\d$/.test(m) && /^\d\d$/.test(d) &&
    validDate([y, m, d].join("-")), "DATE_INVALID");
  check(sequence.test(seq) && (!dual || sequence.test(epoch_seq ?? "")), "SEQ_INVALID");
  return { date: [y, m, d].join(":"), seq, epoch_seq };
}

function engine(value) {
  const parts = value.split(":");
  check(parts.length === 2, "ENGINE_FORM");
  const [model, reasoning] = parts;
  check(engineToken.test(model), "MODEL_SLUG");
  check(reasoningLevels.has(reasoning), "REASONING_UNKNOWN");
  return { model, reasoning };
}

function identity(root, domain, designation, catalog) {
  check(!designation.includes(":"), "C_NOT_ADOPTED");
  check([root, domain, designation].every(part => token.test(part)), "TOKEN");
  if (!catalog) return [];
  check(root === "JAI" || !reservedRoots.has(root), "ROOT_RESERVED");
  check(designation !== "SENTINEL" && designation !== "NEXUS", "CATALOG_COLLISION");
  if (root === "JAI")
    check(domains.has(domain) && (domain === "AGENT" ? agents : roles).has(designation), "CATALOG");
  else if (domain === "AGENT") check(!roles.has(designation), "CATALOG");
  return root !== "JAI" && agents.has(root) ? ["AGENT_NAME_ROOT_OVERLAP"] : [];
}

/** Parses Candidate A1. Catalog-free parsing is used only for structural interoperability. */
export function parseHandle(value, { catalog = true, seqMode = "v03_literal" } = {}) {
  check(seqMode === "v03_literal" || seqMode === "dual_seq_candidate", "SEQ_MODE_UNKNOWN");
  const blocks = handleText(value).split("::");
  check(value !== "CONTROL_THREAD", "NOT_A_HANDLE");
  check(blocks.every(Boolean), "EMPTY_BLOCK");
  const tail = blocks.at(-1)?.split(":") ?? [];
  check(!([4, 5].includes(blocks.length) && tail.length === 5 && statuses.has(tail[4])), "A2_NOT_ADOPTED");
  check([3, 5, 6].includes(blocks.length), "BLOCK_COUNT");
  const [root, domain, designation] = blocks;
  const warnings = identity(root, domain, designation, catalog);
  const short_handle = blocks.slice(0, 3).join("::");
  const fields = { tier: "SHORT", root, domain, designation, model: null, reasoning: null,
    date: null, seq: null, epoch_seq: null, status: null, short_handle, warnings, authority };
  if (blocks.length === 3) return fields;
  const status = blocks.at(-1) ?? "";
  const fieldsWithTemporal = temporal(blocks[blocks.length - 2], blocks.length === 6 && seqMode === "dual_seq_candidate");
  check(statuses.has(status), "STATUS_UNKNOWN");
  if (blocks.length === 5) return { ...fields, ...fieldsWithTemporal, status, tier: "THREAD_TITLE" };
  return { ...fields, ...engine(blocks[3]), ...fieldsWithTemporal, status, tier: "EPOCH" };
}

export function formatHandle(fields) {
  const base = [fields.root, fields.domain, fields.designation].join("::");
  if (fields.tier === "SHORT") {
    parseHandle(base, { catalog: false });
    return base;
  }
  check(["THREAD_TITLE", "EPOCH"].includes(fields.tier), "WRONG_TIER");
  const epoch = fields.tier === "EPOCH";
  const dual = epoch && Boolean(fields.epoch_seq);
  const blocks = [base];
  if (epoch) blocks.push(fields.model + ":" + fields.reasoning);
  blocks.push([fields.date, fields.seq, ...(dual ? [fields.epoch_seq] : [])].join(":"), fields.status);
  const formatted = blocks.join("::");
  parseHandle(formatted, { catalog: false, seqMode: dual ? "dual_seq_candidate" : "v03_literal" });
  return formatted;
}

export function handleKey(value, seqMode = "v03_literal") {
  return parseHandle(value, { seqMode }).tier === "SHORT" ? value : value.slice(0, value.lastIndexOf("::"));
}

export function threadTitleOf(value, seqMode = "v03_literal") {
  const parsed = parseHandle(value, { seqMode });
  check(parsed.tier === "EPOCH", "WRONG_TIER");
  return formatHandle({ ...parsed, tier: "THREAD_TITLE", epoch_seq: null });
}

export function closeThread(value) {
  const parsed = parseHandle(value);
  check(parsed.tier === "THREAD_TITLE", "WRONG_TIER");
  check(!terminal.has(parsed.status), "TERMINAL_STATE");
  return formatHandle({ ...parsed, status: "CLOSED" });
}

export function reEpoch(value, model, reasoning, issued = [], seqMode = "v03_literal") {
  const parsed = parseHandle(value, { seqMode });
  check(parsed.tier === "EPOCH", "WRONG_TIER");
  check(parsed.status === "OPEN", "NOT_OPEN");
  engine(model + ":" + reasoning);
  check(model !== parsed.model || reasoning !== parsed.reasoning, "NO_CONFIG_CHANGE");
  const slot = seqMode === "dual_seq_candidate" ? "epoch_seq" : "seq";
  const next = Number(parsed[slot]) + 1;
  check(next <= 99, slot === "seq" ? "SEQ_EXHAUSTED" : "EPOCH_SEQ_EXHAUSTED");
  const opened = formatHandle({ ...parsed, model, reasoning, [slot]: String(next).padStart(2, "0") });
  check(!new Set(issued).has(handleKey(opened, seqMode)), "EPOCH_SEQ_COLLISION");
  return [formatHandle({ ...parsed, status: "SUPERSEDED" }), opened];
}

export function canonicalizeHandle(value) {
  if (value === "CONTROL_THREAD") return value;
  const blocks = handleText(Object.hasOwn(aliases, value) ? aliases[value] : value).split("::");
  check([3, 5, 6].includes(blocks.length), "BLOCK_COUNT");
  if (roles.has(blocks[1]) && domains.has(blocks[2])) [blocks[1], blocks[2]] = [blocks[2], blocks[1]];
  else check(blocks[0] !== "JAI" || domains.has(blocks[1]), "LEGACY_UNMAPPABLE");
  return blocks.join("::");
}

export function toFilename(value) {
  check(!handleText(value).includes("--"), "FILENAME_AMBIGUOUS");
  const blocks = value.split("::");
  if ([1, 3].includes(blocks.length)) check(blocks.every(part => token.test(part)), "TOKEN");
  else parseHandle(value, { catalog: false });
  const name = blocks.map(block => block.replaceAll(":", "_")).join("--");
  check(!/^(?:CON|PRN|AUX|NUL|COM\d|LPT\d)(?:\.|$)/i.test(name) && !name.endsWith("."), "FILENAME_RESERVED");
  return name;
}

export function fromFilename(name) {
  const blocks = name.split("--");
  const fields = blocks.length === 5 ? [3] : blocks.length === 6 ? [3, 4] : [];
  const handle = blocks.map((block, index) => fields.includes(index) ? block.replaceAll("_", ":") : block).join("::");
  check(toFilename(handle) === name, "FILENAME_ROUNDTRIP");
  return handle;
}

export function isAddressOnly(value) {
  const seat = typeof value === "string" ? value.trim().toUpperCase() : "";
  return addressAliases.has(seat) || seat.startsWith("JAI::COUNCIL::") ||
    seat === "JAI::AGENT::ATLAS" || seat.startsWith("JAI::AGENT::ATLAS::");
}

/** One structural address parser for the portal and ledger, including frozen positional IDs. */
export function parseJaiAddress(value) {
  const id = handleText(value);
  if (id === "CONTROL_THREAD" || addressAliases.has(id) || qualifiedAddressAliases.has(id))
    return { seat: id, session: false, declared: false };
  const blocks = id.split("::");
  check(blocks[0] === "JAI", "Unknown seat");
  if (blocks.length === 6 && !blocks[3].includes(":") && !blocks[4].includes(":")) {
    const seat = parseHandle(blocks.slice(0, 3).join("::"), { catalog: false }).short_handle;
    const [model, effort, instance] = blocks.slice(3);
    const legacyToken = /^[A-Z0-9]+(?:[._-][A-Z0-9]+)*$/;
    check(legacyToken.test(model) && legacyToken.test(effort) &&
      /^\d{4}-\d{2}-\d{2}(?:\.\d{2})?$/.test(instance) && validDate(instance.slice(0, 10)),
    "Invalid positional JAI session");
    return { seat, session: true, declared: !blocks.includes("UNDECLARED") };
  }
  const parsed = parseHandle(id, { catalog: false });
  return { seat: parsed.short_handle, session: parsed.tier !== "SHORT",
    declared: parsed.tier === "EPOCH" && !["UNSPEC", "UNKNOWN"].includes(parsed.reasoning) };
}

export function sessionModel(value) {
  try {
    if (!parseJaiAddress(value).session) return undefined;
    const blocks = value.split("::");
    return blocks.length === 6 ? blocks[3].split(":")[0] : undefined;
  } catch {
    return undefined;
  }
}

export function wireSeat(value, seats) {
  const registered = new Set(seats);
  if (registered.has(value)) return value;
  const canonical = canonicalizeHandle(value);
  for (const seat of registered) {
    try {
      if (canonicalizeHandle(seat) === canonical) return seat;
    } catch {
      // Legacy catalog entries may be unmappable.
    }
  }
  throw new Error("NOT_REGISTERED");
}

export function roleOf(value) {
  const canonical = canonicalizeHandle(value);
  if (canonical === "CONTROL_THREAD") return null;
  const parsed = parseHandle(canonical);
  return parsed.domain === "AGENT" ? null : parsed.designation;
}
