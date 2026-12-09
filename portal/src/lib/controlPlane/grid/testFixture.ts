import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { branch } from "./worktree";

export const protectedFiles = [
  ".nexus/ledger/receipt.json", ".nexus/motions/motion.json", ".nexus/context/context.md", ".nexus/programs/program.md",
  "config/identity/registry.json", "config/quarantine/policy.json", "config/dispatch/seat.json", "config/agency.yaml",
  "roles/rolemap.json", ".github/workflows/check.yml", ".Nexus/mixed.md", "Config/mixed.md", "Roles/mixed.md", ".GitHub/mixed.md",
];

export function gitFixture(context: TestContext, targetName = "target", extraFiles: Record<string, string> = {}) {
  const area = mkdtempSync("/tmp/jai-grid-test-");
  const source = join(area, "source");
  const target = join(area, targetName);
  mkdirSync(source);
  mkdirSync(dirname(target), { recursive: true });
  context.after(() => rmSync(area, { recursive: true, force: true }));

  const options = { env: { NODE_ENV: "test" as const, PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" }, stdio: "pipe" as const };
  function git(cwd: string, ...args: string[]) {
    return execFileSync("/usr/bin/git", ["-c", "user.email=fixture@example.test", "-c", "user.name=Fixture", ...args], { ...options, cwd })
      .toString().trimEnd();
  }

  git(source, "init", "-q", "-b", "main");
  for (const [path, value] of Object.entries({
    "notes.txt": "one\ntwo\nthree\n", "folder/inside.txt": "inside\n", "-notes.txt": "literal\n",
    "oversize.txt": "a".repeat(65537), "exactly-64k.txt": "a".repeat(65536), "binary.txt": "\0binary", "run.txt": "line\n",
    ...Object.fromEntries(protectedFiles.map(path => [path, "reserved\n"])),
    ...extraFiles,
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
