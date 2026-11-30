import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { parseDocument } from "yaml";
import { assertWriterIdentity, canonicalJson, ledgerEventPath, receiptHash } from "../../../../scripts/validate-package-format-2.mjs";

const roles = ["builder", "verifier", "control-thread"] as const;
type WriterRole = typeof roles[number];

export const b5ContractPath = ".nexus/programs/corpus-v1/motion-0248/jai-five-slot-compounded-reasoning-shadow-kernel-v0/lanes/B5/contract.yaml";
export const b5ContractBlob = "d442d31d6385c691a853ab8d802d03ffe38c258e";
export const b5FounderClockStart = "2026-11-30T06:58:00Z";

const sha = /^[a-f0-9]{40}$/;
const coordinate = /^[A-Z]+[1-9][0-9]*$/;
const contractPathPattern = /^\.nexus\/programs\/(corpus-v1)\/(motion-[0-9]{4})\/([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\/lanes\/([A-Z]+[1-9][0-9]*)\/contract\.yaml$/;
const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

type Code =
  | "B5_INVALID_SNAPSHOT" | "B5_INVALID_CONTRACT" | "B5_INVALID_BLOB" | "B5_INVALID_RECEIPT"
  | "B5_INVALID_STREAM" | "B5_INVALID_WRITER" | "B5_INVALID_CHAIN" | "B5_INVALID_ULID"
  | "B5_MISSING_CHILD_STREAM" | "B5_MISSING_CHILD_DELIVERY" | "B5_MISSING_CHILD_VERIFICATION"
  | "B5_CHILD_SOD_VIOLATION" | "B5_MISSING_CHILD_ACCEPTANCE" | "B5_CHILD_NOT_ACCEPTED"
  | "B5_CHILD_ACCEPTANCE_ORDER" | "B5_PREMATURE_PARENT_CONSUMPTION" | "B5_INVALID_CLOCK_DELTA";

export class B5BarrierError extends Error {
  constructor(readonly code: Code, readonly subject: string, options?: ErrorOptions) {
    super(code + ": " + subject, options);
    this.name = "B5BarrierError";
  }
}

function requireThat(condition: unknown, code: Code, subject: string): asserts condition {
  if (!condition) throw new B5BarrierError(code, subject);
}

interface Source {
  path: string;
  source_blob: string;
  source_commit: string;
}

interface Receipt {
  corpus_id: string;
  motion_id: string;
  program_code: string;
  program_id: string;
  program_slug: string;
  lane_coordinate: string;
  writer_role: WriterRole;
  principal_id: string;
  actor_id: string;
  event_id: string;
  timestamp: string;
  receipt_class: string;
  lane_status: string;
  contract_source: Source;
  evidence: Source[];
  prev_ledger_entry_hash: string | null;
  observed_founder_minutes: number;
}

interface Contract {
  path: string;
  blob: string;
  corpus_id: string;
  motion_id: string;
  program_code: string;
  program_id: string;
  lane_coordinate: string;
  depends_on: string[];
  writers: Partial<Record<WriterRole, string>>;
}

interface TreeEntry {
  path: string;
  mode: string;
  blob: string;
}

/** The caller supplies one trusted, immutable snapshot. The repository entry point uses a full commit SHA. */
export interface B5Snapshot {
  list(path: string): readonly TreeEntry[];
  readBlob(blob: string): Buffer;
  bindsSource(source: Source): boolean;
}

export interface B5FounderDelta {
  started_at: string;
  completed_at: string;
  excluded_idle_minutes: number;
  observed_active_founder_minutes: number;
}

interface BarrierOptions {
  parentContractPath: string;
  expectedParentContractBlob: string;
  founderDelta?: B5FounderDelta;
}

function readBlob(snapshot: B5Snapshot, entry: TreeEntry) {
  requireThat(entry.mode === "100644" && sha.test(entry.blob), "B5_INVALID_BLOB", entry.path);
  const bytes = snapshot.readBlob(entry.blob);
  const hash = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
  requireThat(hash === entry.blob, "B5_INVALID_BLOB", entry.path);
  return bytes;
}

function readContract(snapshot: B5Snapshot, path: string, expectedBlob?: string): Contract {
  const identity = contractPathPattern.exec(path);
  requireThat(identity, "B5_INVALID_CONTRACT", path);
  const [, corpus_id, motion_id, program_id, lane_coordinate] = identity;
  const entries = snapshot.list(path);
  const entry = entries[0];
  requireThat(entries.length === 1 && entry.path === path && (!expectedBlob || entry.blob === expectedBlob),
    "B5_INVALID_CONTRACT", path);
  const bytes = readBlob(snapshot, entry);
  const document = parseDocument(bytes.toString("utf8"));
  requireThat(document.errors.length === 0, "B5_INVALID_CONTRACT", path);
  let value;
  try {
    value = document.toJS({ maxAliasCount: 0 });
  } catch (cause) {
    throw new B5BarrierError("B5_INVALID_CONTRACT", path, { cause });
  }
  requireThat(value?.document_kind === "lane_contract" && value.package_format === 2 &&
    value.corpus_id === corpus_id && value.motion_id === motion_id &&
    value.program_id === program_id && value.program_slug === program_id && value.lane_coordinate === lane_coordinate &&
    typeof value.program_code === "string" && /^Q[1-4]M(?:[1-9]|1[0-2])Y[0-9]{2}-P[1-9][0-9]*$/.test(value.program_code) &&
    Array.isArray(value.depends_on) && value.depends_on.every((child: unknown) =>
      typeof child === "string" && coordinate.test(child) && child !== lane_coordinate) &&
    new Set(value.depends_on).size === value.depends_on.length &&
    value.writers && typeof value.writers === "object" && !Array.isArray(value.writers) &&
    Object.entries(value.writers).every(([role, principal]) => roles.includes(role as WriterRole) &&
      typeof principal === "string" && principal.trim().length > 0),
  "B5_INVALID_CONTRACT", path);
  return { path, blob: entry.blob, corpus_id, motion_id, program_id, lane_coordinate,
    program_code: value.program_code, depends_on: value.depends_on, writers: value.writers };
}

function parseReceipt(snapshot: B5Snapshot, entry: TreeEntry): Receipt {
  const bytes = readBlob(snapshot, entry);
  let event: Receipt;
  let path: string;
  try {
    event = JSON.parse(bytes.toString("utf8"));
    path = ledgerEventPath(event); // B1's Ajv ledger_event validation.
    requireThat(bytes.equals(Buffer.from(canonicalJson(event) + "\n")), "B5_INVALID_RECEIPT", entry.path);
  } catch (cause) {
    throw new B5BarrierError("B5_INVALID_RECEIPT", entry.path, { cause });
  }
  requireThat(path === entry.path && roles.includes(event.writer_role), "B5_INVALID_STREAM", entry.path);
  return event;
}

interface VerifiedReceipt {
  path: string;
  blob_sha: string;
  event: Receipt;
  receipt_hash: string;
}

function siblingContract(parent: Contract, lane: string) {
  return parent.path.replace(/\/[^/]+\/contract\.yaml$/, "/" + lane + "/contract.yaml");
}

function verifyLedger(snapshot: B5Snapshot, parent: Contract, root: string, entries: readonly TreeEntry[]) {
  const contracts = new Map([[parent.lane_coordinate, parent]]);
  const streams = new Map<string, VerifiedReceipt>();
  const ids = new Set<string>();
  const boundSources = new Set<string>();
  const receiptsByLane = new Map<string, VerifiedReceipt[]>();
  for (const entry of entries) {
    const event = parseReceipt(snapshot, entry);
    requireThat(entry.path.startsWith(root + "/") && event.program_id === parent.program_id &&
      event.program_code === parent.program_code && event.program_slug === parent.program_id &&
      event.corpus_id === parent.corpus_id && event.motion_id === parent.motion_id,
    "B5_INVALID_STREAM", entry.path);

    const lane = event.lane_coordinate;
    let contract = contracts.get(lane);
    if (!contract) {
      contract = readContract(snapshot, siblingContract(parent, lane));
      requireThat(contract.program_code === parent.program_code, "B5_INVALID_CONTRACT", contract.path);
      contracts.set(lane, contract);
    }
    const source = event.contract_source;
    requireThat(source.path === contract.path && source.source_blob === contract.blob, "B5_INVALID_CONTRACT", entry.path);
    for (const ref of [source, ...event.evidence]) {
      const sourceKey = ref.source_commit + ":" + ref.path + ":" + ref.source_blob;
      if (!boundSources.has(sourceKey)) {
        requireThat(!ref.path.toLowerCase().startsWith(".nexus/conjectures/") && snapshot.bindsSource(ref),
          ref === source ? "B5_INVALID_CONTRACT" : "B5_INVALID_RECEIPT", entry.path);
        boundSources.add(sourceKey);
      }
    }

    requireThat(Object.hasOwn(contract.writers, event.writer_role) && contract.writers[event.writer_role] === event.principal_id &&
      (event.writer_role === "control-thread" || event.actor_id !== contract.writers["control-thread"]) &&
      (!isClass(event, "006") || event.writer_role === "verifier"),
    "B5_INVALID_WRITER", entry.path);
    try {
      assertWriterIdentity(event);
    } catch (cause) {
      throw new B5BarrierError("B5_INVALID_WRITER", entry.path, { cause });
    }

    const stream = lane + "/" + event.writer_role;
    const previous = streams.get(stream);
    const time = [...event.event_id.slice(0, 10)].reduce((value, char) => value * 32 + alphabet.indexOf(char), 0);
    requireThat(time === Date.parse(event.timestamp) && !ids.has(event.event_id) &&
      (!previous || event.event_id > previous.event.event_id), "B5_INVALID_ULID", entry.path);
    requireThat(event.prev_ledger_entry_hash === (previous?.receipt_hash ?? null), "B5_INVALID_CHAIN", entry.path);

    const verified = { path: entry.path, blob_sha: entry.blob, event, receipt_hash: receiptHash(event) };
    ids.add(event.event_id);
    streams.set(stream, verified);
    const receipts = receiptsByLane.get(lane) ?? [];
    receipts.push(verified);
    receiptsByLane.set(lane, receipts);
  }
  return { receiptsByLane, receiptCount: ids.size, streamCount: streams.size };
}

function isClass(event: Receipt, code: string) {
  return event.receipt_class.startsWith("B9-CLASS-" + code + " / ");
}

// Match the model field families used by B1's validator. Unknown models cannot establish SOD-001.
function modelFamily(actorId: string) {
  const model = actorId.split("::")[3];
  if (/^(?:OPENAI|GPT|CHATGPT|CODEX|ASTRA|O[134])(?:[._-]|$)/.test(model)) return "OpenAI";
  if (/^(?:ANTHROPIC|CLAUDE|OPUS|SONNET|HAIKU|FABLE)(?:[._-]|$)/.test(model)) return "Anthropic";
  if (/^(?:GOOGLE|GEMINI)(?:[._-]|$)/.test(model)) return "Google";
  return undefined;
}

function strictlyAfter(event: Receipt, prerequisite: Receipt) {
  // Cross-stream ULID entropy does not establish precedence at the same UTC millisecond.
  return event.timestamp > prerequisite.timestamp && event.event_id > prerequisite.event_id;
}

function acceptChild(lane: string, receipts: VerifiedReceipt[]) {
  requireThat(receipts.length > 0, "B5_MISSING_CHILD_STREAM", lane);
  const ordered = [...receipts].sort((a, b) => a.event.event_id < b.event.event_id ? -1 : 1);
  const builders = ordered.filter(({ event }) => event.writer_role === "builder");
  const delivery = builders.filter(({ event }) => isClass(event, "004")).at(-1);
  const verifications = ordered.filter(({ event }) => event.writer_role === "verifier" && isClass(event, "006"));
  const verification = verifications.at(-1);
  const acceptance = ordered.filter(({ event }) => event.writer_role === "control-thread" && isClass(event, "007")).at(-1);

  requireThat(delivery?.event.lane_status === "DELIVERED", "B5_MISSING_CHILD_DELIVERY", lane);
  requireThat(verification?.event.lane_status === "VERIFIED", "B5_MISSING_CHILD_VERIFICATION", lane);
  const builderFamilies = new Set(builders.map(({ event }) => modelFamily(event.actor_id)));
  for (const { event } of verifications) {
    const family = modelFamily(event.actor_id);
    requireThat(family && !builderFamilies.has(undefined) && !builderFamilies.has(family) &&
      builders.every(({ event: builder }) => builder.principal_id !== event.principal_id),
    "B5_CHILD_SOD_VIOLATION", lane);
  }

  requireThat(acceptance, "B5_MISSING_CHILD_ACCEPTANCE", lane);
  requireThat(acceptance.event.lane_status === "ACCEPTED" && ordered.at(-1)?.event.lane_status === "ACCEPTED",
    "B5_CHILD_NOT_ACCEPTED", lane);
  requireThat(strictlyAfter(acceptance.event, delivery.event) && strictlyAfter(acceptance.event, verification.event),
    "B5_CHILD_ACCEPTANCE_ORDER", lane);
  return { lane_coordinate: lane, lane_status: "ACCEPTED" as const, delivery, verification, acceptance };
}

function utcMillis(value: string) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return NaN;
  const time = Date.parse(value);
  const canonical = value.includes(".") ? value : value.replace("Z", ".000Z");
  return Number.isFinite(time) && new Date(time).toISOString() === canonical ? time : NaN;
}

function measuredDelta(delta: B5FounderDelta) {
  const started = utcMillis(delta.started_at);
  const completed = utcMillis(delta.completed_at);
  const elapsed = (completed - started) / 60_000;
  const { excluded_idle_minutes: idle, observed_active_founder_minutes: active } = delta;
  requireThat(Number.isFinite(elapsed) && elapsed >= 0 && Number.isFinite(idle) && idle >= 0 &&
    Number.isFinite(active) && active >= 0 && idle <= elapsed &&
    Math.abs(elapsed - idle - active) <= 1 / 60_000, "B5_INVALID_CLOCK_DELTA", "founder window");
  return { ...delta, elapsed_minutes: elapsed };
}

function founderClock(parent: Contract, receiptsByLane: Map<string, VerifiedReceipt[]>, delta?: B5FounderDelta) {
  const knownHistoricalLanes = parent.path === b5ContractPath && parent.program_code === "Q4M11Y26-P2"
    ? ["B2", "B3", "B4"] : [];
  const childClocks = parent.depends_on.map(lane => {
    const receipts = receiptsByLane.get(lane) ?? [];
    const unmeasured = knownHistoricalLanes.includes(lane) &&
      receipts.some(({ event }) => event.observed_founder_minutes === 0);
    return { lane_coordinate: lane, historical_unmeasured: unmeasured, observed_founder_minutes: unmeasured ? null :
      receipts.reduce((total, { event }) => total + event.observed_founder_minutes, 0) };
  });
  const historical = childClocks.some(child => child.historical_unmeasured);
  const parentReceipts = receiptsByLane.get(parent.lane_coordinate) ?? [];
  const window = delta === undefined ? null : measuredDelta(delta);
  return {
    historical_child_clock_status: historical ? "HISTORICAL_UNMEASURED_CRED1" : "NO_CRED1_PLACEHOLDERS_OBSERVED",
    aggregate_45m_target_status: historical ? "UNEVALUABLE_HISTORICAL_UNMEASURED" : "NOT_EVALUATED",
    child_clocks: childClocks,
    parent_receipt_observed_founder_minutes: parentReceipts.length ? parentReceipts.reduce(
      (total, { event }) => total + event.observed_founder_minutes, 0) : null,
    parent_measured_delta: window,
  } as const;
}

export function verifyB5Snapshot(snapshot: B5Snapshot, options: BarrierOptions) {
  const { parentContractPath, expectedParentContractBlob, founderDelta } = options;
  requireThat(sha.test(expectedParentContractBlob), "B5_INVALID_CONTRACT", parentContractPath);
  const parent = readContract(snapshot, parentContractPath, expectedParentContractBlob);
  requireThat(parent.depends_on.length > 0, "B5_INVALID_CONTRACT", parent.path);
  const root = [".nexus/ledger", parent.corpus_id, parent.motion_id, parent.program_id].join("/");
  const entries = [...snapshot.list(root)].sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  const hasParentEntries = entries.some(entry => roles.some(role =>
    entry.path.startsWith(root + "/" + parent.lane_coordinate + "/" + role + "/")));
  let ledger;
  try {
    ledger = verifyLedger(snapshot, parent, root, entries);
  } catch (cause) {
    if (hasParentEntries && cause instanceof B5BarrierError) {
      const child = parent.depends_on.find(lane =>
        cause.subject.startsWith(root + "/" + lane + "/") || cause.subject === siblingContract(parent, lane));
      if (child) throw new B5BarrierError("B5_PREMATURE_PARENT_CONSUMPTION", child, { cause });
    }
    throw cause;
  }
  const { receiptsByLane, receiptCount, streamCount } = ledger;
  const parentReceipts = receiptsByLane.get(parent.lane_coordinate) ?? [];
  const children = parent.depends_on.map(lane => {
    let child;
    try {
      child = acceptChild(lane, receiptsByLane.get(lane) ?? []);
    } catch (cause) {
      if (parentReceipts.length && cause instanceof B5BarrierError)
        throw new B5BarrierError("B5_PREMATURE_PARENT_CONSUMPTION", lane, { cause });
      throw cause;
    }
    for (const receipt of parentReceipts) {
      requireThat(strictlyAfter(receipt.event, child.acceptance.event), "B5_PREMATURE_PARENT_CONSUMPTION",
        lane + " / " + receipt.event.event_id);
    }
    return child;
  });

  return {
    parent_contract_blob: parent.blob,
    depends_on: parent.depends_on,
    children,
    ledger_receipt_count: receiptCount,
    ledger_stream_count: streamCount,
    parent_receipt_count: parentReceipts.length,
    ready_for_parent_receipts: parentReceipts.length === 0,
    parent_consumption_valid: parentReceipts.length > 0,
    founder_clock: founderClock(parent, receiptsByLane, founderDelta),
  };
}

/** Check committed Git objects only. Git replacement objects, lazy fetches and optional locks are disabled. */
export function verifyB5Consumption(repository: string, commit: string, options: BarrierOptions) {
  requireThat(sha.test(commit), "B5_INVALID_SNAPSHOT", commit);
  const git = (...args: string[]) => execFileSync("git", ["--no-replace-objects", "--literal-pathspecs", ...args], {
    cwd: repository, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "file", GIT_OPTIONAL_LOCKS: "0" },
  });
  function list(revision: string, path: string) {
    return git("ls-tree", "-rz", revision, "--", path).toString().split("\0").filter(Boolean).map(line => {
      const tab = line.indexOf("\t");
      const [mode, , blob] = line.slice(0, tab).split(" ");
      return { mode, blob, path: line.slice(tab + 1) };
    });
  }

  try {
    requireThat(git("cat-file", "-t", commit).toString().trim() === "commit", "B5_INVALID_SNAPSHOT", commit);
    return verifyB5Snapshot({
      list: path => list(commit, path),
      readBlob: blob => git("cat-file", "blob", blob),
      bindsSource(source) {
        try {
          git("merge-base", "--is-ancestor", source.source_commit, commit);
        } catch (error) {
          if (error && typeof error === "object" && "status" in error && error.status === 1) return false;
          throw error;
        }
        const entries = list(source.source_commit, source.path);
        return entries.length === 1 && ["100644", "100755"].includes(entries[0].mode) &&
          entries[0].path === source.path && entries[0].blob === source.source_blob;
      },
    }, options);
  } catch (cause) {
    if (cause instanceof B5BarrierError) throw cause;
    throw new B5BarrierError("B5_INVALID_SNAPSHOT", commit, { cause });
  }
}
