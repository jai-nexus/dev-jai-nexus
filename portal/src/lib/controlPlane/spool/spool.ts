import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { canonicalJson } from "../../../../scripts/validate-package-format-2.mjs";
import { parseAddress, validatePacket, type Packet } from "../receiptLedger/packetContract";
import { atomicWrite, flushDirectory, type AtomicPhase } from "./atomic";

const journalName = "mailbox.jsonl";
const ownerName = ".writer.lock";
const reclaimName = ".writer.reclaim";
const haltName = "HALTED";
const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ledgerCli = fileURLToPath(new URL("../../../../scripts/jai-receipt.mjs", import.meta.url));
const hexSha = /^[a-f0-9]{40}(?![\s\S])/;
const hashPattern = /^[a-f0-9]{64}(?![\s\S])/;

type PacketContext = Parameters<typeof validatePacket>[1];
type Disposition = "queued" | "opened" | "decided" | "dead-letter";
type Entry = { packet: Packet; digest: string; disposition: Disposition; opened?: string; decided?: string; reason?: string };
type Event =
  | { kind: "enqueued"; at: string; packet: Packet }
  | { kind: "opened" | "decided"; at: string; packetId: string }
  | { kind: "dead-letter"; at: string; packetId: string; reason: string };
type Journal = { lines: string[]; head: string | null; entries: Map<string, Entry> };
type Owner = { host: string; pid: number; ulid: string };
type Options = { mode?: string; env?: Readonly<Record<string, string | undefined>>; checkpoint?: (phase: AtomicPhase) => void };
type ReceiptRequest = { packetId: string; repository: string; branch: string; base: string; head: string;
  role: string; principal: string; actor: string; filename: string };

export class MailboxBusy extends Error {}

function digest(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function stat(path: string) {
  try { return lstatSync(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function readRegular(path: string): string {
  const file = lstatSync(path);
  if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1) throw new Error("Expected a regular spool file: " + path);
  return readFileSync(path, "utf8");
}

function directory(path: string, create: boolean) {
  for (let current = path; ; current = dirname(current)) {
    const info = stat(current);
    if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new Error("Unsafe spool directory: " + current);
    if (current === dirname(current)) break;
  }
  if (!create) return;
  mkdirSync(path, { recursive: true, mode: 0o700 });
  directory(path, false);
}

function gitEnvironment() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(?:GIT_|NODE_OPTIONS$)/i.test(key)) delete env[key];
  return env;
}

function setLocation(root: string) {
  const path = resolve(root);
  if (/(?:^|[\\/])(?:\.git|\.nexus)(?:[\\/]|$)/i.test(path)) throw new Error("Spool cannot use Git or ledger metadata paths");
  directory(path, false);
  for (let worktree = path; ; worktree = dirname(worktree)) {
    if (stat(join(worktree, ".git"))) {
      const ignored = relative(worktree, path);
      if (!ignored) throw new Error("Spool root cannot be a working tree root");
      try {
        const options = { env: gitEnvironment(), encoding: "utf8" as const, stdio: "pipe" as const };
        execFileSync("git", ["-C", worktree, "check-ignore", "-q", "--no-index", "--", ignored + "/"], options);
        if (execFileSync("git", ["-C", worktree, "ls-files", "--", ignored + "/"], options)) {
          throw new Error("Tracked files in spool");
        }
      } catch {
        throw new Error("Spool inside a working tree must be git-ignored");
      }
      break;
    }
    if (worktree === dirname(worktree)) break;
  }
  return path;
}

function mailboxName(name: string) {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}(?![\s\S])/.test(name) ||
      /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(name)) throw new Error("Invalid mailbox name");
  return name;
}

function freshOwner(): Owner {
  let time = Date.now(), stamp = "";
  for (let i = 0; i < 10; ++i) {
    stamp = alphabet[time % 32] + stamp;
    time = Math.floor(time / 32);
  }
  return { host: hostname(), pid: process.pid, ulid: stamp + Array.from(randomBytes(16), byte => alphabet[byte & 31]).join("") };
}

function exclusive(path: string, bytes: string) {
  const fd = openSync(path, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, bytes, "utf8");
      fsyncSync(fd);
    } finally { closeSync(fd); }
  } catch (error) {
    unlinkSync(path);
    throw error;
  }
}

function isHeld(error: unknown): boolean { return (error as NodeJS.ErrnoException).code === "EEXIST"; }

function vanishedOwner(file: string) {
  let owner: Owner;
  try { owner = JSON.parse(readRegular(file)) as Owner; } catch { return false; }
  if (!owner || owner.host !== hostname() || !Number.isSafeInteger(owner.pid) || owner.pid < 1 ||
      typeof owner.ulid !== "string" || !/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(owner.ulid)) return false;
  try { process.kill(owner.pid, 0); }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH"; }
  return false;
}

function writer(directoryPath: string) {
  const lock = join(directoryPath, ownerName);
  const reclaim = join(directoryPath, reclaimName);
  const own = canonicalJson(freshOwner()) + "\n";
  try {
    exclusive(lock, own);
  } catch (error) {
    if (!isHeld(error)) throw error;
    try { exclusive(reclaim, own); }
    catch (error) {
      if (!isHeld(error)) throw error;
      throw new MailboxBusy("Mailbox recovery is locked");
    }
    try {
      if (stat(lock)) {
        if (!vanishedOwner(lock)) throw new MailboxBusy("Mailbox has a live or unverifiable writer");
        unlinkSync(lock);
      }
      try { exclusive(lock, own); }
      catch (error) {
        if (!isHeld(error)) throw error;
        throw new MailboxBusy("Mailbox already has a writer");
      }
    } finally { unlinkSync(reclaim); }
  }
  return () => {
    if (readRegular(lock) !== own) throw new Error("Mailbox lock ownership changed");
    unlinkSync(lock);
  };
}

function projection(entries: Map<string, Entry>, event: Event) {
  if (new Date(event.at).toISOString() !== event.at) throw new Error("Invalid journal UTC timestamp");
  if (event.kind === "enqueued") {
    const id = event.packet.packet_id;
    if (entries.has(id)) throw new Error("Repeated enqueue in journal");
    entries.set(id, { packet: event.packet, digest: digest(event.packet), disposition: "queued" });
    return;
  }
  const entry = entries.get(event.packetId);
  if (!entry) throw new Error("Unknown packet in journal");
  if (event.kind === "opened" && entry.disposition === "queued") entry.opened = event.at;
  else if (event.kind === "decided" && entry.disposition === "opened" && entry.opened && event.at > entry.opened) {
    entry.decided = event.at;
  } else if (event.kind === "dead-letter" && entry.disposition === "queued" && event.reason) entry.reason = event.reason;
  else throw new Error("Invalid journal transition");
  entry.disposition = event.kind;
}

function frame(head: string | null, count: number) {
  return canonicalJson({ count, head, kind: "checkpoint" });
}

function readJournal(file: string): Journal {
  const result: Journal = { lines: [], head: null, entries: new Map() };
  const lines = readRegular(file).split("\n");
  if (lines.pop() !== "") throw new Error("Incomplete journal");
  const checkpoint = lines.pop();
  for (const line of lines) {
    const { event, prev, hash } = JSON.parse(line);
    if (prev !== result.head || !hashPattern.test(hash) || hash !== digest({ event, prev }) ||
        line !== canonicalJson({ event, prev, hash })) throw new Error("Journal chain mismatch");
    projection(result.entries, event);
    result.head = hash;
  }
  if (checkpoint !== frame(result.head, lines.length)) throw new Error("Journal checkpoint mismatch");
  result.lines = lines;
  return result;
}

function childResult(output: string) {
  const result = JSON.parse(output) as { head: string; path: string; hash: string; appended: boolean };
  if (!result || !hexSha.test(result.head) || !hashPattern.test(result.hash) ||
      typeof result.path !== "string" || !/^\.nexus\/ledger\/[a-zA-Z0-9_/-]+\.json(?![\s\S])/.test(result.path) ||
      typeof result.appended !== "boolean") throw new Error("Invalid ledger writer result");
  return { head: result.head, path: result.path, hash: result.hash, appended: result.appended };
}

export class LocalSpool {
  readonly root: string;
  private readonly env: Readonly<Record<string, string | undefined>>;

  constructor(root: string, private readonly options: Options = {}) {
    if ((options.mode ?? "T0") !== "T0") throw new Error("Only T0 is available");
    this.root = setLocation(root);
    this.env = options.env ?? process.env;
  }

  private mailbox(name: string) { return join(this.root, mailboxName(name)); }

  private ensureAvailable() {
    if ((this.env.JAI_MANUAL_INFERENCE_KILL_SWITCH ?? "ON").trim().toUpperCase() !== "OFF")
      throw new Error("Manual inference kill switch is active");
    if (stat(join(this.root, haltName))) throw new Error("Spool is halted");
  }

  async init(name: string) {
    const path = this.mailbox(name);
    setLocation(this.root);
    directory(this.root, true);
    directory(path, false);
    try { mkdirSync(path, { mode: 0o700 }); }
    catch (error) {
      if (!isHeld(error)) throw error;
      readJournal(join(path, journalName));
      return;
    }
    await atomicWrite(path, journalName, frame(null, 0) + "\n");
    await flushDirectory(this.root);
    await flushDirectory(dirname(this.root));
  }

  async halt() {
    setLocation(this.root);
    directory(this.root, false);
    await atomicWrite(this.root, haltName, "HALTED\n");
  }

  inspect(name: string, expectedHead?: string | null) {
    const path = this.mailbox(name);
    setLocation(this.root);
    directory(path, false);
    const journal = readJournal(join(path, journalName));
    if (expectedHead !== undefined && journal.head !== expectedHead) throw new Error("Journal differs from the expected head");
    return { head: journal.head, count: journal.lines.length, entries: [...journal.entries].map(([packetId, entry]) => ({
      packetId, disposition: entry.disposition, opened: entry.opened, decided: entry.decided, reason: entry.reason,
    })) };
  }

  private async withWriter<T>(name: string, run: (journal: Journal, directoryPath: string) => Promise<T>) {
    this.ensureAvailable();
    setLocation(this.root);
    const path = this.mailbox(name);
    directory(path, false);
    const release = writer(path);
    try {
      this.ensureAvailable();
      for (const file of readdirSync(path)) {
        if (/^\.[0-9a-f-]{36}\.(?:tmp|receipt)$/.test(file)) unlinkSync(join(path, file));
      }
      return await run(readJournal(join(path, journalName)), path);
    } finally { release(); }
  }

  private async append(directoryPath: string, journal: Journal, event: Event) {
    projection(journal.entries, event);
    const prev = journal.head;
    const hash = digest({ event, prev });
    const lines = [...journal.lines, canonicalJson({ event, prev, hash }),
      frame(hash, journal.lines.length + 1)];
    await atomicWrite(directoryPath, journalName, lines.join("\n") + "\n", phase => {
      this.options.checkpoint?.(phase);
      if (phase === "file-flushed") this.ensureAvailable();
    });
  }

  async enqueue(name: string, packet: unknown, context: PacketContext) {
    return this.withWriter(name, async (journal, path) => {
      validatePacket(packet, context);
      const previous = journal.entries.get(packet.packet_id);
      if (previous) {
        if (previous.digest !== digest(packet)) throw new Error("Conflicting packet ID");
        return { enqueued: false, packetId: packet.packet_id };
      }
      await this.append(path, journal, { kind: "enqueued", at: new Date().toISOString(), packet });
      return { enqueued: true, packetId: packet.packet_id };
    });
  }

  async claim(name: string, context: PacketContext) {
    if (!hexSha.test(context.currentBaseSha)) throw new Error("Expected exact current base SHA");
    return this.withWriter(name, async (journal, path) => {
      for (const [packetId, entry] of journal.entries) {
        if (entry.disposition !== "queued") continue;
        const at = new Date().toISOString();
        try {
          validatePacket(entry.packet, context);
        } catch {
          const reason = entry.packet.expected_base_sha !== context.currentBaseSha ? "STALE_BASE" : "INVALID_PACKET";
          await this.append(path, journal, { kind: "dead-letter", at, packetId, reason });
          return { status: "dead-letter" as const, packetId, reason };
        }
        await this.append(path, journal, { kind: "opened", at, packetId });
        return { status: "opened" as const, packet: entry.packet, opened: at };
      }
      return { status: "empty" as const };
    });
  }

  async decide(name: string, packetId: string) {
    return this.withWriter(name, async (journal, path) => {
      const entry = journal.entries.get(packetId);
      if (!entry || entry.disposition !== "opened" || !entry.opened) throw new Error("Packet is not open");
      if (new Date().toISOString() <= entry.opened) await delay(2);
      const at = new Date().toISOString();
      await this.append(path, journal, { kind: "decided", at, packetId });
      return { packetId, founder_clock: { start: entry.opened, stop: at, excluded_idle_seconds: 0,
        source: "SPOOL_INSTRUMENTED" as const } };
    });
  }

  async emitReceipt(name: string, request: ReceiptRequest) {
    return this.withWriter(name, async (journal, path) => {
      const entry = journal.entries.get(request.packetId);
      if (!entry || entry.disposition !== "decided") throw new Error("Receipt requires a decided packet");
      const role = request.role;
      if (role !== "builder" && role !== "verifier") throw new Error("Receipt bridge only accepts agent writer roles");
      if (!entry.packet.repo_mutations_authorized || entry.packet.expected_base_sha !== request.base ||
          parseAddress(entry.packet.to).seat !== "JAI::DEV::" + role.toUpperCase())
        throw new Error("Receipt does not match the packet scope and base");
      const seat = parseAddress(request.actor).seat;
      if (seat !== "JAI::DEV::" + role.toUpperCase()) throw new Error("Receipt actor does not match the writer seat");
      const receipt = JSON.parse(readRegular(resolve(request.filename)));
      const receiptClass = role === "builder" ? "B9-CLASS-004 / DELIVERY_RECEIPT" : "B9-CLASS-006 / INDEPENDENT_VERIFICATION_RECEIPT";
      if (!receipt || receipt.format_revision !== "2.1" || receipt.receipt_class !== receiptClass ||
          receipt.writer_role !== role || receipt.authority_granted !== false || "human_attestation" in receipt)
        throw new Error("Receipt must be the unsigned Format 2.1 delivery or verification class for that seat");
      const event = join(path, "." + randomUUID() + ".receipt");
      exclusive(event, canonicalJson(receipt) + "\n");
      try {
        this.ensureAvailable();
        const output = execFileSync(process.execPath, [ledgerCli, "append", resolve(request.repository), request.branch,
          request.base, request.head, role, request.principal, request.actor, event], { encoding: "utf8", stdio: "pipe",
          env: { ...gitEnvironment(), GIT_ALLOW_PROTOCOL: "file", GIT_NO_LAZY_FETCH: "1" } });
        return childResult(output);
      } finally { unlinkSync(event); }
    });
  }
}
