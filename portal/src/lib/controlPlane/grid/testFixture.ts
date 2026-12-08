import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { fileLimit } from "./containedFiles";
import { branch } from "./worktree";

export const protectedFiles = [
  ".nexus/ledger/receipt.json", "config/identity/registry.json", "config/quarantine/policy.json",
  "roles/rolemap.json", ".github/workflows/check.yml",
];

export function gitFixture(context: TestContext) {
  const area = mkdtempSync("/tmp/jai-grid-test-");
  const source = join(area, "source");
  const target = join(area, "target");
  mkdirSync(source);
  context.after(() => rmSync(area, { recursive: true, force: true }));

  const options = { env: { NODE_ENV: "test" as const, PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" }, stdio: "pipe" as const };
  function git(cwd: string, ...args: string[]) {
    return execFileSync("/usr/bin/git", ["-c", "user.email=fixture@example.test", "-c", "user.name=Fixture", ...args], { ...options, cwd })
      .toString().trimEnd();
  }

  git(source, "init", "-q", "-b", "main");
  for (const [path, value] of Object.entries({
    "notes.txt": "one\ntwo\nthree\n", "folder/inside.txt": "inside\n", "-notes.txt": "literal\n",
    "oversize.txt": "a".repeat(fileLimit + 1), "binary.txt": "\0binary", "run.txt": "line\n",
    ...Object.fromEntries(protectedFiles.map(path => [path, "reserved\n"])),
  })) {
    mkdirSync(dirname(join(source, path)), { recursive: true });
    writeFileSync(join(source, path), value, { mode: path === "run.txt" ? 0o775 : 0o644 });
  }
  symlinkSync("notes.txt", join(source, "link.txt"));
  git(source, "add", "--", ".");
  git(source, "commit", "-q", "-m", "Fixture");
  git(source, "worktree", "add", "-qb", branch, "--", target, "main");
  return { area, source, target, git, head: git(source, "rev-parse", "HEAD") };
}
