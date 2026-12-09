import { createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";
import {
  absoluteLocalPath, assertWritablePath, fileLimit, fileParts, GridFault, readAt, readLocalFile, replaceAt, withDirectory,
} from "./containedFiles";

export const branch = "jai/Q4M12Y26-P3/B4/build";
export const branchRef = `refs/heads/${branch}`;
export const maxFiles = 32;
export const launchCommand = "pnpm --dir portal exec tsx src/lib/controlPlane/grid/local.ts launch";
const metadataLimit = 4096;
const manifestLimit = 16 * 1024 * 1024;

export type Worktree = {
  root: string;
  metadata: string;
  device: number;
  inode: number;
};

export type Registration = {
  worktree: Worktree;
  head: string;
  files: { path: string; base: string }[];
  spool?: { count: number; head: string | null; entries: { packetId: string; disposition: string }[] };
};

export function sha256(bytes: Buffer | string) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function readText(bytes: Buffer) {
  if (bytes.length > fileLimit) throw new GridFault(413, "File exceeds the size limit.");
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (text.includes("\0")) throw new Error("Binary file");
    return text;
  } catch {
    throw new GridFault(422, "The editor accepts UTF-8 text files.");
  }
}

export function assertWorktree(worktree: Worktree) {
  const { root, metadata, device, inode } = worktree;
  absoluteLocalPath(root);
  withDirectory(root, (fd, stat) => {
    if (stat.dev !== device || stat.ino !== inode ||
        readAt(fd, root, ".git", metadataLimit).bytes.toString() !== `gitdir: ${metadata}\n`) {
      throw new GridFault(409, "Registered worktree changed.");
    }
  });
  withDirectory(metadata, fd => {
    if (readAt(fd, metadata, "commondir", metadataLimit).bytes.toString() !== "../..\n" ||
        readAt(fd, metadata, "gitdir", metadataLimit).bytes.toString() !== `${root}/.git\n` ||
        readAt(fd, metadata, "HEAD", metadataLimit).bytes.toString() !== `ref: ${branchRef}\n`) {
      throw new GridFault(409, "The B4 worktree must be on its registered build branch.");
    }
  });
}

export function registration(env: Readonly<Record<string, string | undefined>>) {
  const path = env.JAI_GRID_REGISTRATION;
  const digest = env.JAI_GRID_REGISTRATION_SHA256;
  if (!path || !digest) throw new GridFault(404, "No B4 worktree is registered.");
  const { bytes } = readLocalFile(absoluteLocalPath(path), manifestLimit);
  if (sha256(bytes) !== digest) throw new GridFault(409, "Worktree registration changed.");
  return JSON.parse(bytes.toString()) as Registration;
}

// A bounded replacement hunk. Common leading and trailing lines are omitted.
export function fileDiff(before: string, after: string) {
  if (before === after) return "";
  const oldLines = before.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
  const newLines = after.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start++;
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  const oldCount = oldEnd - start;
  const newCount = newEnd - start;
  const lines = (items: string[], prefix: string) => items.map(line =>
    line.endsWith("\n") ? prefix + line : prefix + line + "\n\\ No newline at end of file\n",
  ).join("");
  return `@@ -${start + Number(oldCount > 0)},${oldCount} +${start + Number(newCount > 0)},${newCount} @@\n` +
    lines(oldLines.slice(start, oldEnd), "-") + lines(newLines.slice(start, newEnd), "+");
}

export function worktreeFile(
  config: Registration,
  path: string,
  edit?: { draft: string; version: string },
) {
  const parts = fileParts(path);
  const entry = config.files.find(file => file.path === path);
  if (!entry) throw new GridFault(404, "Choose a registered branch file.");
  if (edit) assertWritablePath(path);
  assertWorktree(config.worktree);

  const directory = dirname(join(config.worktree.root, ...parts));
  const name = basename(path);
  return withDirectory(directory, fd => {
    const current = readAt(fd, directory, name, fileLimit);
    const text = readText(current.bytes);
    const version = sha256(current.bytes);
    if (!edit) {
      assertWorktree(config.worktree);
      return { text, version, diff: fileDiff(entry.base, text) };
    }
    if (version !== edit.version) throw new GridFault(409, "File changed. Reload it before saving.");
    const updated = Buffer.from(edit.draft, "utf8");
    if (updated.toString("utf8") !== edit.draft) throw new GridFault(400, "Draft contains invalid text.");
    readText(updated);
    if (!updated.equals(current.bytes)) {
      replaceAt(fd, directory, name, current.stats, updated, () => assertWorktree(config.worktree));
    }
    return { text: edit.draft, version: sha256(updated), diff: fileDiff(entry.base, edit.draft) };
  });
}
