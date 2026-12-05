import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { parse } from "yaml";
import { assertWriterIdentity, ledgerEventPath, receiptHash } from "../../../../scripts/validate-package-format-2.mjs";
import { appendReceipt, type AppendRequest, type WriterContext } from "../receiptLedger/receiptLedger";
import { acceptanceClass, assertApprovalPrerequisites, deliveryClass, evidencePath, exactBase, laneContract, programPath, verificationClass,
  type ApprovalPrerequisites, type Decision, type Previous, type Source, type StageReceipt } from "./approval";

export function requireTerminal(streams: readonly { isTTY?: boolean }[]) {
  if (streams.length !== 3 || streams.some(stream => stream.isTTY !== true))
    throw new Error("CONTROL_THREAD approval requires an interactive terminal");
}

export function requireConfirmation(input: string, challenge: string) {
  if (input !== challenge) throw new Error("Approval cancelled");
}

export function localPath(path: string) {
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path) || /(?:^|[\\/])\.ssh(?:[\\/]|$)/i.test(path))
    throw new Error("Expected a local absolute path outside SSH directories");
  return resolve(path);
}

export function readClockFile(path: string) {
  const file = localPath(path);
  const stat = lstatSync(file);
  localPath(realpathSync(file));
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 32768)
    throw new Error("Expected a bounded, regular spool clock file");
  return JSON.parse(readFileSync(file, "utf8"));
}

function git(root: string, ...args: string[]) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  return execFileSync("git", ["--no-replace-objects", ...args], {
    env: { ...env, GIT_ALLOW_PROTOCOL: "file", GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0" },
    cwd: root, encoding: "utf8", stdio: "pipe", windowsHide: true, timeout: 15_000,
  });
}

export function readProposal(root: string, branch: string, base: string, head: string) {
  const repository = localPath(root);
  localPath(realpathSync(repository));
  exactBase(base);
  exactBase(head);
  const ref = "refs/heads/" + branch;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]*(?![\s\S])/.test(branch) || branch.toLowerCase() === "main")
    throw new Error("Expected a proposal branch");
  git(repository, "check-ref-format", ref);
  if (git(repository, "rev-parse", "--is-bare-repository").trim() !== "true" ||
      git(repository, "worktree", "list", "--porcelain").split(/\r?\n/).includes("branch " + ref))
    throw new Error("Expected an isolated bare proposal");
  if (git(repository, "rev-parse", "refs/heads/main").trim() !== base ||
      git(repository, "rev-parse", ref).trim() !== head) throw new Error("Stale proposal base or head");
  git(repository, "merge-base", "--is-ancestor", base, head);
  return { repository, branch, expectedBaseSha: base, expectedHeadSha: head };
}

export function bindEvidence(root: string, base: string, path: string): Source {
  evidencePath(path);
  exactBase(base);
  const entry = git(root, "ls-tree", "-z", base, "--", path);
  const match = /^100(?:644|755) blob ([a-f0-9]{40})\t([^\0]+)\0(?![\s\S])/.exec(entry);
  if (!match || match[2] !== path) throw new Error("Evidence is not a regular blob on pinned main");
  return { path, source_commit: base, source_blob: match[1] };
}

export function readPlan(root: string, source: Source) {
  if (Number(git(root, "cat-file", "-s", exactBase(source.source_blob))) > 1_000_000)
    throw new Error("C1 plan exceeds the fixture size limit");
  return JSON.parse(git(root, "cat-file", "blob", source.source_blob));
}

function latestReceipt(root: string, head: string, lane: string, role: string, receiptClass?: string) {
  laneContract(lane);
  const stream = ".nexus/ledger/" + programPath + "/" + lane + "/" + role + "/";
  const files = git(root, "ls-tree", "-r", "--name-only", "-z", head, "--", stream).split("\0").filter(Boolean);
  for (const file of files.reverse()) {
    const record = JSON.parse(git(root, "show", head + ":" + file));
    if (ledgerEventPath(record) !== file) throw new Error("Invalid prior control-thread record path");
    assertWriterIdentity(record);
    if (receiptClass === undefined || record.receipt_class === receiptClass) return record as StageReceipt & { event_id: string };
  }
}

function readPrerequisites(root: string, head: string, lane: string): ApprovalPrerequisites {
  const contract = bindEvidence(root, head, laneContract(lane));
  const dependsOn: unknown = parse(git(root, "cat-file", "blob", contract.source_blob))?.depends_on;
  if (!Array.isArray(dependsOn)) throw new Error("Expected depends_on array in the approval contract at proposal head");
  return {
    contractBlob: contract.source_blob,
    delivery: latestReceipt(root, head, lane, "builder", deliveryClass),
    verification: latestReceipt(root, head, lane, "verifier", verificationClass),
    dependencies: dependsOn.map((dependency: string) => ({
      lane: dependency, latest: latestReceipt(root, head, dependency, "control-thread"),
    })),
  };
}

export function readLane(root: string, base: string, head: string, lane: string, decision?: Decision) {
  exactBase(head);
  const contract = bindEvidence(root, base, laneContract(lane));
  const contractCommittedAt = new Date(Number(git(root, "show", "-s", "--format=%ct", base)) * 1000).toISOString();
  const record = latestReceipt(root, head, lane, "control-thread");
  const previous: Previous | undefined = record &&
    { timestamp: record.timestamp, event_id: record.event_id, hash: receiptHash(record) };
  const prerequisites = decision === "APPROVE" ? readPrerequisites(root, head, lane) : undefined;
  return { contract, contractCommittedAt, previous, prerequisites };
}

export async function appendApproval(request: Omit<AppendRequest, "event"> & { event: StageReceipt }, writer: WriterContext) {
  const { event, repository, expectedBaseSha, expectedHeadSha } = request;
  const isAcceptance = event.receipt_class === acceptanceClass;
  if (isAcceptance !== (event.lane_status === "ACCEPTED"))
    throw new Error("Control acceptance receipt class and ACCEPTED status must agree");
  if (isAcceptance) {
    const { prerequisites, previous } = readLane(repository, expectedBaseSha, expectedHeadSha, event.lane_coordinate, "APPROVE");
    assertApprovalPrerequisites(event.lane_coordinate, event.timestamp, prerequisites, previous);
  }
  // The ledger validates the full merged snapshot and atomically checks this same head before updating a ref.
  return appendReceipt(request, writer);
}
