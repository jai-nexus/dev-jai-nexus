import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs, {
  chmodSync, constants, linkSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, statSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { absoluteLocalPath, assertWritablePath, fileParts, readAt, replaceAt, sameFile, withDirectory } from "./containedFiles";
import { gitFixture, protectedFiles } from "./testFixture";
import { prepareRegistration } from "./terminal";
import { assertWorktree, fileDiff, readText, registration, sha256, worktreeFile } from "./worktree";

test("B4 rejects path traversal, metadata, SSH paths and unregistered files on both read and save", context => {
  const { source, target } = gitFixture(context);
  const config = prepareRegistration(source, target, ["notes.txt"]);
  const draft = { draft: "replacement", version: sha256("one\ntwo\nthree\n") };
  for (const path of [
    "", ".", "..", "/notes.txt", "//server/notes.txt", "\\\\server\\notes.txt", "C:notes.txt", "dir\\notes.txt",
    "dir/../notes.txt", "dir/./notes.txt", "dir//notes.txt", "notes.txt/", ".git", "folder/.Git/config",
    ".ssh/id_ed25519", "folder/.SSH/key", "notes.txt\0suffix", "a".repeat(513),
  ]) {
    assert.throws(() => worktreeFile(config, path), /contained worktree-relative/);
    assert.throws(() => worktreeFile(config, path, draft), /contained worktree-relative/);
  }
  assert.throws(() => worktreeFile(config, "-notes.txt"), /registered branch file/);
  assert.throws(() => worktreeFile(config, "-notes.txt", draft), /registered branch file/);
});

test("B4 edits only the registered worktree and displays the pinned branch diff", context => {
  const { source, target, head, git } = gitFixture(context);
  const config = prepareRegistration(source, target, ["notes.txt", "-notes.txt", "run.txt"]);
  assert.equal(config.head, head);
  assert.equal(worktreeFile(config, "-notes.txt").text, "literal\n");
  const original = worktreeFile(config, "notes.txt");
  assert.equal(original.diff, "");
  const edit = { draft: "one\nchanged\nthree\n", version: original.version };
  const updated = worktreeFile(config, "notes.txt", edit);
  assert.equal(updated.diff, "@@ -2,1 +2,1 @@\n-two\n+changed\n");
  assert.equal(updated.version, sha256(edit.draft));
  assert.deepEqual(worktreeFile(config, "notes.txt"), updated);
  assert.equal(readFileSync(join(source, "notes.txt"), "utf8"), original.text);
  assert.equal(git(target, "rev-parse", "HEAD"), head);
  assert.equal(git(target, "diff", "--cached", "--", "notes.txt"), "");
  assert.throws(() => worktreeFile(config, "notes.txt", edit), /File changed/);
  assert.equal(readFileSync(join(target, "notes.txt"), "utf8"), edit.draft);

  const file = join(target, "run.txt");
  chmodSync(file, 0o6774);
  assert.equal(statSync(file).mode & 0o7777, 0o6774);
  const run = worktreeFile(config, "run.txt");
  worktreeFile(config, "run.txt", { version: run.version, draft: "other\n" });
  assert.equal(statSync(file).mode & 0o7777, 0o774);
  assert.equal(readdirSync(target).some(name => name.startsWith(".jai-grid-")), false);
  assert.equal(fileDiff("", "added"), "@@ -0,0 +1,1 @@\n+added\n\\ No newline at end of file\n");
  assert.equal(fileDiff("old\n", ""), "@@ -1,1 +0,0 @@\n-old\n");
  assert.equal(fileDiff("a\n", "a\nx\na\n"), "@@ -1,0 +2,2 @@\n+x\n+a\n");
  assert.equal(fileDiff("a\nx\na\n", "a\n"), "@@ -2,2 +1,0 @@\n-x\n-a\n");
});

test("B4 protected paths are read-only, including the exact directory names and case variants", context => {
  const { source, target } = gitFixture(context);
  const config = prepareRegistration(source, target, protectedFiles);
  for (const path of protectedFiles) {
    const file = worktreeFile(config, path);
    assert.throws(() => worktreeFile(config, path, { draft: "rejected", version: file.version }), /protected/);
    assert.equal(readFileSync(join(target, path), "utf8"), "reserved\n");
  }
  for (const path of [".nexus/ledger", "config/identity", "config/quarantine", "roles", ".github"]) {
    assert.throws(() => assertWritablePath(path), /protected/);
  }
  const path = ".NEXUS/LEDGER/case.json";
  assert.throws(() => worktreeFile({ ...config, files: [{ path, base: "" }] }, path,
    { draft: "rejected", version: sha256("") }), /protected/);
});

test("B4 denies symlink leaves or parents, hardlinks, FIFOs, directories and oversized or binary files", context => {
  const { area, source, target } = gitFixture(context);
  const config = prepareRegistration(source, target, ["notes.txt", "folder/inside.txt"]);
  const draft = { draft: "anything", version: worktreeFile(config, "notes.txt").version };
  const file = join(target, "notes.txt");
  const outsider = join(area, "outside.txt");
  writeFileSync(outsider, "outside");
  unlinkSync(file);

  const rejected = (pattern: RegExp) => {
    assert.throws(() => worktreeFile(config, "notes.txt"), pattern);
    assert.throws(() => worktreeFile(config, "notes.txt", draft), pattern);
  };
  symlinkSync(outsider, file);
  rejected(/regular file/);
  unlinkSync(file);
  symlinkSync(join(target, "-notes.txt"), file);
  rejected(/regular file/);
  unlinkSync(file);
  linkSync(outsider, file);
  rejected(/one link/);
  unlinkSync(file);
  execFileSync("/usr/bin/mkfifo", ["--", file]);
  rejected(/regular file/);
  unlinkSync(file);
  mkdirSync(file);
  rejected(/regular file/);
  renameSync(file, join(target, "unused-dir"));
  writeFileSync(file, Buffer.alloc(65537, 65));
  rejected(/size limit/);
  writeFileSync(file, Buffer.from([0xc0, 0xaf]));
  rejected(/UTF-8/);
  writeFileSync(file, "\0invalid");
  rejected(/UTF-8/);
  assert.equal(readFileSync(outsider, "utf8"), "outside");

  renameSync(join(target, "folder"), join(area, "moved-folder"));
  symlinkSync(join(area, "moved-folder"), join(target, "folder"));
  assert.throws(() => worktreeFile(config, "folder/inside.txt"), /Unsafe worktree directory/);
  assert.throws(() => worktreeFile(config, "folder/inside.txt", draft), /Unsafe worktree directory/);
});

test("B4 rejects oversized UTF-8 drafts and does not create or mutate files on invalid input", context => {
  const { source, target } = gitFixture(context);
  const config = prepareRegistration(source, target, ["notes.txt"]);
  const { version, text } = worktreeFile(config, "notes.txt");
  assert.throws(() => worktreeFile(config, "notes.txt", { version, draft: "é".repeat(32768) + "a" }), /size limit/);
  assert.throws(() => worktreeFile(config, "notes.txt", { version, draft: "\uD800" }), /invalid text/);
  assert.equal(readFileSync(join(target, "notes.txt"), "utf8"), text);
  unlinkSync(join(target, "notes.txt"));
  assert.throws(() => worktreeFile(config, "notes.txt", { version, draft: text }), /ENOENT/);
  assert.equal(readText(Buffer.from([0xef, 0xbb, 0xbf, 65])), "\uFEFFA");
  assert.equal(readText(Buffer.alloc(65536, 65)).length, 65536);
  assert.throws(() => readText(Buffer.alloc(65537, 65)), /size limit/);
  withDirectory(target, fd => assert.throws(() => readAt(fd, target, "-notes.txt", 1), /size limit/));
});

test("B4 checks the worktree identity and branch for each operation", context => {
  const { source, target, git } = gitFixture(context);
  const config = prepareRegistration(source, target, ["notes.txt"]);
  const draft = { draft: "changed", version: worktreeFile(config, "notes.txt").version };
  assert.throws(() => worktreeFile({ ...config, worktree: { ...config.worktree, inode: -1 } }, "notes.txt"), /worktree changed/);
  assert.throws(() => worktreeFile({ ...config, worktree: { ...config.worktree, device: -1 } }, "notes.txt"), /worktree changed/);
  git(target, "switch", "-q", "--detach", "main");
  assert.throws(() => worktreeFile(config, "notes.txt"), /registered build branch/);
  assert.throws(() => worktreeFile(config, "notes.txt", draft), /registered build branch/);
  assert.throws(() => worktreeFile(config, "notes.txt", { ...draft, draft: "one\ntwo\nthree\n" }), /registered build branch/);
  git(source, "switch", "-q", "-c", "source-holding");
  git(target, "switch", "-q", "main");
  assert.throws(() => worktreeFile(config, "notes.txt", draft), /registered build branch/);
  assert.equal(readFileSync(join(target, "notes.txt"), "utf8"), "one\ntwo\nthree\n");
});

test("B4 cleans up failed atomic saves and rejects a substituted target at commit", context => {
  const { area, target } = gitFixture(context);
  withDirectory(target, fd => {
    const file = readAt(fd, target, "notes.txt", 65536);
    assert.throws(() => replaceAt(fd, target, "notes.txt", file.stats, Buffer.from("new"), () => {
      throw new Error("branch changed");
    }), /branch changed/);
    assert.equal(readFileSync(join(target, "notes.txt"), "utf8"), file.bytes.toString());

    const outsider = join(area, "outsider");
    writeFileSync(outsider, "untouched");
    assert.throws(() => replaceAt(fd, target, "notes.txt", file.stats, Buffer.from("new"), () => {
      unlinkSync(join(target, "notes.txt"));
      symlinkSync(outsider, join(target, "notes.txt"));
    }), /regular file/);
    assert.equal(readFileSync(outsider, "utf8"), "untouched");
    assert.equal(readdirSync(target).some(path => path.startsWith(".jai-grid-")), false);
  });
});

test("B4 validates configured path segments and the literal path and metadata limits", context => {
  const exactPath = "a".repeat(255) + "/" + "b".repeat(256);
  assert.equal(fileParts(exactPath).join("/"), exactPath);
  assert.throws(() => fileParts(exactPath + "b"), /contained worktree-relative/);
  assert.equal(absoluteLocalPath("/tmp/a $ (b)/file"), "/tmp/a $ (b)/file");
  for (const path of ["relative/path", "/tmp/.GiT/file", "/tmp/.SsH/file", "/tmp/.git", "/tmp/.ssh", "/tmp/x//y", "/tmp/../y"]) {
    assert.throws(() => absoluteLocalPath(path), /absolute local path|contained worktree-relative/);
  }
  assert.doesNotThrow(() => assertWritablePath("src/config/file"));

  const { area, source, target } = gitFixture(context);
  const config = prepareRegistration(source, target, ["exactly-64k.txt"]);
  assert.equal(worktreeFile(config, "exactly-64k.txt").text.length, 65536);
  const manifest = join(area, "registration.json");
  const exact = JSON.stringify(config).padEnd(16777216, " ");
  writeFileSync(manifest, exact);
  const env = { JAI_GRID_REGISTRATION: manifest, JAI_GRID_REGISTRATION_SHA256: sha256(exact) };
  assert.deepEqual(registration(env), config);
  assert.throws(() => registration({ ...env, JAI_GRID_REGISTRATION: undefined }), { status: 404 });
  assert.throws(() => registration({ ...env, JAI_GRID_REGISTRATION_SHA256: undefined }), { status: 404 });
  writeFileSync(manifest, exact + " ");
  assert.throws(() => registration(env), { status: 413 });
  const gitfile = join(target, ".git");
  const property = "gitdir: /unexpected/";
  writeFileSync(gitfile, property.padEnd(4096, "x"));
  assert.throws(() => assertWorktree(config.worktree), { status: 409, message: "Registered worktree changed." });
  writeFileSync(gitfile, property.padEnd(4097, "x"));
  assert.throws(() => assertWorktree(config.worktree), { status: 413 });
});

test("B4 opens a FIFO substituted immediately before open without blocking", context => {
  const { target } = gitFixture(context);
  const path = join(target, "notes.txt");
  const open = fs.openSync;
  let swapped = false;
  const start = performance.now();
  withDirectory(target, fd => {
    context.mock.method(fs, "openSync", ((candidate: string, flags: number, mode?: number) => {
      if (candidate === `/proc/self/fd/${fd}/notes.txt`) {
        // Stop the test before open if a regression would block on the FIFO.
        assert.equal(flags & constants.O_NONBLOCK, constants.O_NONBLOCK);
        unlinkSync(path);
        execFileSync("/usr/bin/mkfifo", ["--", path]);
        swapped = true;
      }
      return open(candidate, flags, mode);
    }) as typeof fs.openSync);
    syncBuiltinESMExports();
    try {
      assert.throws(() => readAt(fd, target, "notes.txt", 65536), { status: 400, message: "A regular file with one link is required." });
    } finally {
      context.mock.restoreAll();
      syncBuiltinESMExports();
    }
  });
  assert.equal(swapped, true);
  assert.ok(performance.now() - start < 1500, "FIFO rejection should complete promptly");
});

test("B4 requires an absolute directory and checks descriptor identity and location", context => {
  const { target } = gitFixture(context);
  for (const [path, message] of [
    ["relative", "Invalid local directory."], [target + "/../target", "Invalid local directory."],
    [target + "/./notes.txt", "Invalid local directory."], [target + "//notes.txt", "Invalid local directory."],
    [target + "/unsafe:segment", "Invalid local directory."],
    [target + "/notes.txt", "Unsafe worktree directory."],
  ]) {
    assert.throws(() => withDirectory(path, () => assert.fail("Unsafe directory opened")), { status: 400, message });
  }
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  try {
    assert.throws(() => withDirectory(target, () => assert.fail("Unsupported platform")), { status: 404 });
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
  const stats = statSync(target);
  assert.equal(sameFile(stats, stats), true);
  assert.equal(sameFile(stats, { ...stats, dev: stats.dev + 1 } as fs.Stats), false);
  assert.equal(sameFile(stats, { ...stats, ino: stats.ino + 1 } as fs.Stats), false);
  for (const race of ["directory descriptor", "directory path"]) {
    const { fstatSync, realpathSync } = fs;
    context.mock.method(fs, "fstatSync", ((fd: number) => {
      const actual = fstatSync(fd);
      return race === "directory descriptor" && readlinkSync(`/proc/self/fd/${fd}`) === target ?
        Object.assign(actual, { ino: actual.ino + 1 }) : actual;
    }) as typeof fs.fstatSync);
    context.mock.method(fs, "realpathSync", ((path: string) => {
      const actual = realpathSync(path);
      return race === "directory path" && actual === target ? target + "-moved" : actual;
    }) as typeof fs.realpathSync);
    syncBuiltinESMExports();
    try {
      assert.throws(() => withDirectory(target, () => assert.fail(race)), { status: 409, message: "Worktree directory changed." });
    } finally {
      context.mock.restoreAll();
      syncBuiltinESMExports();
    }
  }
});

test("B4 detects file identity, data length, time and path changes during opening and reading", context => {
  const { target } = gitFixture(context);
  const name = "notes.txt";
  const path = join(target, name);
  withDirectory(target, fd => {
    for (const variant of ["open inode", "open path", "short read", "extra byte", "read size", "read mtime", "read ctime", "read inode", "read path"] as const) {
      const { fstatSync, lstatSync, readSync, realpathSync } = fs;
      let fileStats = 0;
      let pathStats = 0;
      let pathChecks = 0;
      let reads = 0;
      context.mock.method(fs, "fstatSync", ((file: number) => {
        const actual = fstatSync(file);
        fileStats++;
        if (fileStats === 1 && variant === "open inode") actual.ino++;
        if (fileStats === 2 && variant === "read size") actual.size++;
        if (fileStats === 2 && variant === "read mtime") actual.mtimeMs++;
        if (fileStats === 2 && variant === "read ctime") actual.ctimeMs++;
        return actual;
      }) as typeof fs.fstatSync);
      context.mock.method(fs, "lstatSync", ((candidate: string) => {
        const actual = lstatSync(candidate);
        if (++pathStats === 2) {
          if (variant === "read inode") actual.ino++;
          if (variant === "read size") actual.size++;
          if (variant === "read mtime") actual.mtimeMs++;
          if (variant === "read ctime") actual.ctimeMs++;
        }
        return actual;
      }) as typeof fs.lstatSync);
      context.mock.method(fs, "realpathSync", ((candidate: string) => {
        const actual = realpathSync(candidate);
        pathChecks++;
        if ((pathChecks === 1 && variant === "open path") || (pathChecks === 2 && variant === "read path")) return path + "-moved";
        return actual;
      }) as typeof fs.realpathSync);
      context.mock.method(fs, "readSync", ((file: number, bytes: Buffer, offset: number, length: number, position: number) => {
        reads++;
        if (variant === "short read") return 0;
        if (variant === "extra byte") return length;
        return readSync(file, bytes, offset, length, position);
      }) as typeof fs.readSync);
      syncBuiltinESMExports();
      try {
        assert.throws(() => readAt(fd, target, name, 65536), {
          status: 409, message: variant.startsWith("open") ? "File changed while opening it." : "File changed while reading it.",
        }, variant);
        if (variant === "extra byte") assert.equal(reads, 1);
      } finally {
        context.mock.restoreAll();
        syncBuiltinESMExports();
      }
    }
  });
});

test("B4 rechecks the registered branch after reading a file", context => {
  const { source, target } = gitFixture(context);
  const config = prepareRegistration(source, target, ["notes.txt"]);
  const read = fs.readSync;
  let switched = false;
  context.mock.method(fs, "readSync", ((fd: number, bytes: Buffer, offset: number, length: number, position: number) => {
    if (!switched && readlinkSync(`/proc/self/fd/${fd}`) === join(target, "notes.txt")) {
      writeFileSync(join(config.worktree.metadata, "HEAD"), "ref: refs/heads/main\n");
      switched = true;
    }
    return read(fd, bytes, offset, length, position);
  }) as typeof fs.readSync);
  syncBuiltinESMExports();
  try {
    assert.throws(() => worktreeFile(config, "notes.txt"), { status: 409, message: "The B4 worktree must be on its registered build branch." });
    assert.equal(switched, true);
  } finally {
    context.mock.restoreAll();
    syncBuiltinESMExports();
  }
});
