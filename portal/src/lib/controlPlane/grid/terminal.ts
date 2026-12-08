import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { constants } from "node:fs";
import { basename, dirname, join } from "node:path";
import { LocalSpool } from "../spool/spool";
import { localDevelopment } from "./localAccess";
import { absoluteLocalPath, fileLimit, fileParts, GridFault, localExecutableMode, readLocalFile, withDirectory } from "./containedFiles";
import { assertWorktree, maxFiles, readText, type Registration, type Worktree, worktreeFile } from "./worktree";

export function gitEnvironment() {
  return {
    PATH: "/usr/bin:/bin",
    NODE_ENV: "development" as const,
    LC_ALL: "C",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_ALLOW_PROTOCOL: "",
    GIT_NO_LAZY_FETCH: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
  };
}

function git(cwd: string, ...args: string[]) {
  return execFileSync("/usr/bin/git", [
    "--no-replace-objects", "--literal-pathspecs", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null",
    ...args,
  ], {
    cwd, env: gitEnvironment(), shell: false, timeout: 10_000, maxBuffer: fileLimit + 1, stdio: "pipe",
  });
}

export function resolveWorktree(source: string, target: string): Worktree {
  const repo = absoluteLocalPath(source);
  const root = absoluteLocalPath(target);
  if (root === repo || root.startsWith(repo + "/") || repo.startsWith(root + "/")) {
    throw new GridFault(400, "Register a separate linked worktree.");
  }
  const { dev: device, ino: inode } = withDirectory(root, (_, stats) => stats);
  withDirectory(repo, () => undefined);

  const mainGitDir = join(repo, ".git");
  withDirectory(mainGitDir, () => undefined);
  if (git(repo, "rev-parse", "--show-toplevel").toString() !== repo + "\n") {
    throw new GridFault(400, "Source must be a repository root.");
  }
  const gitfile = readLocalFile(join(root, ".git"), 4096).bytes.toString();
  const metadata = /^gitdir: ([^\n]+)\n$/u.exec(gitfile)?.[1];
  if (!metadata || dirname(metadata) !== join(mainGitDir, "worktrees") || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/u.test(basename(metadata))) {
    throw new GridFault(400, "Expected a linked worktree in this repository.");
  }
  const worktree = { root, metadata, device, inode };
  assertWorktree(worktree);
  const actual = git(root, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir", "--show-toplevel").toString();
  if (actual !== `${metadata}\n${mainGitDir}\n${root}\n`) {
    throw new GridFault(400, "Git did not resolve the registered worktree.");
  }
  return worktree;
}

export function prepareRegistration(source: string, target: string, paths: string[]): Registration {
  if (!paths.length || paths.length > maxFiles || new Set(paths).size !== paths.length) {
    throw new GridFault(400, `Register 1 to ${maxFiles} distinct branch files.`);
  }
  const worktree = resolveWorktree(source, target);
  const head = git(worktree.root, "rev-parse", "--verify", "HEAD^{commit}").toString().trim();
  if (!/^[a-f0-9]{40}$/u.test(head)) throw new GridFault(400, "Expected a SHA-1 Git commit.");

  const files = paths.map(path => {
    fileParts(path);
    const entry = /^100(?:644|755) blob ([a-f0-9]{40})\t([^\0]+)\0$/u.exec(
      git(worktree.root, "ls-tree", "-z", head, "--", path).toString(),
    );
    if (!entry || entry[2] !== path) throw new GridFault(400, "Registered files must be regular blobs tracked at branch HEAD.");
    const size = git(worktree.root, "cat-file", "-s", entry[1]).toString().trim();
    if (!/^\d+$/u.test(size) || Number(size) > fileLimit) throw new GridFault(413, "Git blob exceeds the size limit.");
    return { path, base: readText(git(worktree.root, "cat-file", "blob", entry[1])) };
  });

  const config = { worktree, head, files };
  for (const { path } of files) worktreeFile(config, path);
  if (git(worktree.root, "rev-parse", "--verify", "HEAD^{commit}").toString().trim() !== head) {
    throw new GridFault(409, "Branch HEAD changed during registration.");
  }
  return config;
}

export function inspectSpool(root: string, mailbox: string): NonNullable<Registration["spool"]> {
  absoluteLocalPath(root);
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/u.test(mailbox)) throw new GridFault(400, "Invalid spool mailbox.");
  readLocalFile(join(root, mailbox, "mailbox.jsonl"), 1024 * 1024);
  const { count, head, entries } = new LocalSpool(root).inspect(mailbox);
  return { count, head, entries: entries.slice(0, 50).map(({ packetId, disposition }) => ({ packetId, disposition })) };
}

function launcher(worktree: Worktree, binary: string) {
  absoluteLocalPath(binary);
  const { root, metadata } = worktree;
  const repo = dirname(dirname(dirname(metadata)));
  if (basename(binary) !== "jai-ide" || binary.startsWith(root + "/") || binary.startsWith(repo + "/") ||
      !(localExecutableMode(binary) & (constants.S_IXUSR | constants.S_IXGRP | constants.S_IXOTH))) {
    throw new GridFault(400, "Configure an installed jai-ide executable outside the checkout.");
  }
  assertWorktree(worktree);
  return { file: binary, args: ["--", root], cwd: root };
}

export async function launchIde(source: string, target: string, env: Readonly<Record<string, string | undefined>>, terminal: boolean) {
  if (!localDevelopment(env) || !terminal || !env.JAI_GRID_IDE) throw new GridFault(400, "JAI-IDE launch requires a local terminal and JAI_GRID_IDE.");
  const { file, args, cwd } = launcher(resolveWorktree(source, target), env.JAI_GRID_IDE);
  // The installed executable receives only the worktree path and desktop environment.
  const { DISPLAY, WAYLAND_DISPLAY, XAUTHORITY, XDG_RUNTIME_DIR, DBUS_SESSION_BUS_ADDRESS, HOME, LANG } = env;
  const child = spawn(file, args, {
    cwd, shell: false, stdio: "ignore", detached: true,
    env: { NODE_ENV: "development", PATH: "/usr/local/bin:/usr/bin:/bin", DISPLAY, WAYLAND_DISPLAY, XAUTHORITY, XDG_RUNTIME_DIR, DBUS_SESSION_BUS_ADDRESS, HOME, LANG },
  });
  await once(child, "spawn");
  child.unref();
}
