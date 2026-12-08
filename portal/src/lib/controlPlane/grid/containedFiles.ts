import {
  closeSync, constants, fchmodSync, fstatSync, fsyncSync, lstatSync, openSync, readSync,
  realpathSync, renameSync, unlinkSync, writeFileSync, type Stats,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join } from "node:path";

export const fileLimit = 64 * 1024;
const unsafeCharacters = /[\\:\x00-\x1f\x7f]/u;

export class GridFault extends Error {
  constructor(readonly status: 400 | 404 | 409 | 413 | 422, message: string) {
    super(message);
  }
}

export function fileParts(path: string) {
  const parts = path.split("/");
  if (path.length > 512 || unsafeCharacters.test(path) ||
      parts.some(part => !part || [".", "..", ".git", ".ssh"].includes(part.toLowerCase()))) {
    throw new GridFault(400, "Use a contained worktree-relative file path.");
  }
  return parts;
}

export function assertWritablePath(path: string) {
  const parts = fileParts(path).map(part => part.toLowerCase());
  const [first, second] = parts;
  if ((first === ".nexus" && second === "ledger") ||
      (first === "config" && (second === "identity" || second === "quarantine")) ||
      first === "roles" || first === ".github") {
    throw new GridFault(400, "This path is protected from Grid writes.");
  }
}

export function absoluteLocalPath(path: string) {
  if (!path.startsWith("/")) throw new GridFault(400, "Use an absolute local path.");
  fileParts(path.slice(1));
  return path;
}

const fdPath = (fd: number) => `/proc/self/fd/${fd}`;

export function sameFile(a: Stats, b: Stats) {
  return a.dev === b.dev && a.ino === b.ino;
}

export function withDirectory<T>(path: string, run: (fd: number, stats: Stats) => T): T {
  if (process.platform !== "linux") throw new GridFault(404, "Grid worktree access requires Linux.");
  const segments = path === "/" ? [] : path.slice(1).split("/");
  if (!path.startsWith("/") || segments.some(part => !part || part === "." || part === ".." || unsafeCharacters.test(part))) {
    throw new GridFault(400, "Invalid local directory.");
  }

  let fd = openSync("/", constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    let current = "/";
    for (const part of segments) {
      const candidate = join(fdPath(fd), part);
      const before = lstatSync(candidate);
      if (!before.isDirectory() || before.isSymbolicLink()) throw new GridFault(400, "Unsafe worktree directory.");
      const next = openSync(candidate, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
      closeSync(fd);
      fd = next;
      current = join(current, part);
      if (!sameFile(before, fstatSync(fd)) || realpathSync(fdPath(fd)) !== current) {
        throw new GridFault(409, "Worktree directory changed.");
      }
    }
    return run(fd, fstatSync(fd));
  } finally {
    closeSync(fd);
  }
}

function regular(stats: Stats, limit: number) {
  if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1) {
    throw new GridFault(400, "A regular file with one link is required.");
  }
  if (stats.size > limit) throw new GridFault(413, "File exceeds the size limit.");
}

function unchanged(a: Stats, b: Stats) {
  return sameFile(a, b) && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

function withRegularFile<T>(
  fd: number, directory: string, name: string, limit: number, run: (file: number, opened: Stats) => T,
): T {
  const path = join(fdPath(fd), name);
  const expected = join(directory, name);
  const before = lstatSync(path);
  regular(before, limit);
  const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(file);
    regular(opened, limit);
    if (!unchanged(before, opened) || realpathSync(fdPath(file)) !== expected) {
      throw new GridFault(409, "File changed while opening it.");
    }
    return run(file, opened);
  } finally {
    closeSync(file);
  }
}

export function readAt(fd: number, directory: string, name: string, limit: number) {
  return withRegularFile(fd, directory, name, limit, (file, opened) => {
    const bytes = Buffer.alloc(opened.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const count = readSync(file, bytes, used, bytes.length - used, used);
      if (!count) break;
      used += count;
    }
    const after = fstatSync(file);
    regular(after, limit);
    if (used !== opened.size || !unchanged(opened, after) ||
        !unchanged(after, lstatSync(join(fdPath(fd), name))) || realpathSync(fdPath(file)) !== join(directory, name)) {
      throw new GridFault(409, "File changed while reading it.");
    }
    return { bytes: bytes.subarray(0, used), stats: after };
  });
}

export function readLocalFile(path: string, limit: number) {
  const directory = dirname(path);
  return withDirectory(directory, fd => readAt(fd, directory, basename(path), limit));
}

export function localExecutableMode(path: string) {
  const directory = dirname(path);
  return withDirectory(directory, fd => withRegularFile(fd, directory, basename(path), Infinity, (_, stats) => stats.mode));
}

export function replaceAt(
  fd: number, directory: string, name: string, previous: Stats, content: Buffer, checkWorktree: () => void,
) {
  const target = join(fdPath(fd), name);
  const temp = join(fdPath(fd), `.jai-grid-${randomUUID()}.tmp`);
  const file = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    writeFileSync(file, content);
    fchmodSync(file, previous.mode & 0o777);
    fsyncSync(file);
    checkWorktree();
    const temporary = lstatSync(temp);
    regular(temporary, fileLimit);
    if (!sameFile(temporary, fstatSync(file))) throw new GridFault(409, "Temporary file changed before saving.");
    const current = lstatSync(target);
    regular(current, fileLimit);
    if (!unchanged(previous, current) || realpathSync(fdPath(fd)) !== directory) {
      throw new GridFault(409, "File changed before saving.");
    }
    renameSync(temp, target);
    fsyncSync(fd);
  } finally {
    closeSync(file);
    try { unlinkSync(temp); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}
