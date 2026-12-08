import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { assertWritablePath, fileLimit, readAt, replaceAt, withDirectory } from "./containedFiles";
import { gitFixture, protectedFiles } from "./testFixture";
import { prepareRegistration } from "./terminal";
import { fileDiff, readText, sha256, worktreeFile } from "./worktree";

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
  chmodSync(file, 0o774);
  const run = worktreeFile(config, "run.txt");
  worktreeFile(config, "run.txt", { version: run.version, draft: "other\n" });
  assert.equal(statSync(file).mode & 0o777, 0o774);
  assert.equal(readdirSync(target).some(name => name.startsWith(".jai-grid-")), false);
  assert.equal(fileDiff("", "added"), "@@ -0,0 +1,1 @@\n+added\n\\ No newline at end of file\n");
  assert.equal(fileDiff("old\n", ""), "@@ -1,1 +0,0 @@\n-old\n");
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
  writeFileSync(file, Buffer.alloc(fileLimit + 1, 65));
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
  assert.throws(() => worktreeFile(config, "notes.txt", { version, draft: "é".repeat(fileLimit) }), /size limit/);
  assert.throws(() => worktreeFile(config, "notes.txt", { version, draft: "\uD800" }), /invalid text/);
  assert.equal(readFileSync(join(target, "notes.txt"), "utf8"), text);
  unlinkSync(join(target, "notes.txt"));
  assert.throws(() => worktreeFile(config, "notes.txt", { version, draft: text }), /ENOENT/);
  assert.equal(readText(Buffer.from([0xef, 0xbb, 0xbf, 65])), "\uFEFFA");
  assert.throws(() => readText(Buffer.alloc(fileLimit + 1, 65)), /size limit/);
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
    const file = readAt(fd, target, "notes.txt", fileLimit);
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
