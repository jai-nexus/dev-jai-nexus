import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { ledgerEventPath, receiptHash } from "../../../../scripts/validate-package-format-2.mjs";
import { evidencePath, exactBase, laneContract, programPath, type Previous, type Source } from "./approval";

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

export function readLane(root: string, base: string, head: string, lane: string) {
  const contract = bindEvidence(root, base, laneContract(lane));
  const contractCommittedAt = new Date(Number(git(root, "show", "-s", "--format=%ct", base)) * 1000).toISOString();
  const stream = ".nexus/ledger/" + programPath + "/" + lane + "/control-thread/";
  const files = git(root, "ls-tree", "-r", "--name-only", "-z", head, "--", stream).split("\0").filter(Boolean);
  const file = files.at(-1);
  let previous: Previous | undefined;
  if (file) {
    const record = JSON.parse(git(root, "show", head + ":" + file));
    if (ledgerEventPath(record) !== file) throw new Error("Invalid prior control-thread record path");
    previous = { timestamp: record.timestamp, event_id: record.event_id, hash: receiptHash(record) };
  }
  return { contract, contractCommittedAt, previous };
}
