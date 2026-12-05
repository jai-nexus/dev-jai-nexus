import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, readWriterRegistryAt, receiptHash, registryWriterContext } from "../../../../scripts/validate-package-format-2.mjs";
import { evaluatePreflight, type PreflightContext } from "./preflight";
import { mockSeatEnvironment, readMockSeatOutput } from "./seatPolicy";

const baseline = "2a6fbfc7828e20c41fb4fcc8d0ff949b4f62aab8";
const exactSha = /^[a-f0-9]{40}(?![\s\S])/;
const sha256 = /^[a-f0-9]{64}(?![\s\S])/;
const coordinate = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}(?![\s\S])/;
const receiptBranch = "fixture-receipts";
const receiptCli = fileURLToPath(new URL("../../../../scripts/jai-receipt.mjs", import.meta.url));
const mockInference = new URL("../motionKernel/mock-inference.ts", import.meta.url).href;
const tsxLoader = new URL("../../../../node_modules/tsx/dist/loader.mjs", import.meta.url).href;
const mockCode = [
  'import { createHash } from "node:crypto";',
  'const { runManualMotionKernelInference } = await import(process.argv[1]);',
  'const { routeId, seat, verdict, head } = JSON.parse(process.argv[2]);',
  'const inference = runManualMotionKernelInference({ motionId: "motion-0248", roleSlotId: "JAI_DEV_JAI_NEXUS",',
  '  modelSlotId: "model-slot-mock-deliberator", operatorPrompt: "B2 fixture " + seat });',
  'const evidenceSha256 = createHash("sha256").update(JSON.stringify({ routeId, seat, head, inference })).digest("hex");',
  'process.stdout.write(JSON.stringify({ seat, verdict, head, evidenceSha256 }));',
].join("\n");
type Role = "builder" | "verifier";

interface MockReceipt {
  writer_role: Role;
  principal_id: string;
  actor_id: string;
  receipt_class: string;
  authority_granted: false;
  format_revision: "2.1";
}

interface PairRequest {
  stateRoot: string;
  localSource: string;
  localHistorySource?: string;
  evidence: unknown;
  receipts: Record<Role, unknown>;
}

function localDirectory(value: string): string {
  if (!isAbsolute(value) || /^[\\/]{2}/.test(value)) throw new Error("Expected a local absolute path");
  const path = resolve(value);
  if (/(?:^|[\\/])\.ssh(?:[\\/]|$)/i.test(path)) throw new Error("SSH directory is out of scope");
  const stat = lstatSync(path);
  const resolved = realpathSync(path);
  if (stat.isSymbolicLink() || !stat.isDirectory() ||
      /(?:^|[\\/])\.ssh(?:[\\/]|$)/i.test(resolved)) throw new Error("Expected a real local directory");
  return resolved;
}

function fixtureRoot(value: string) {
  const root = localDirectory(value);
  for (let dir = root; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git")) || (existsSync(join(dir, "HEAD")) && existsSync(join(dir, "objects")))) {
      throw new Error("Fixture state must be outside Git repositories");
    }
    if (dir === dirname(dir)) return root;
  }
}

function readReceipt(value: unknown, role: Role): MockReceipt {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected a fixture receipt");
  const receipt = value as Record<string, unknown>;
  const receiptClass = role === "builder" ? "B9-CLASS-004 / DELIVERY_RECEIPT" : "B9-CLASS-006 / INDEPENDENT_VERIFICATION_RECEIPT";
  if (receipt.writer_role !== role || receipt.receipt_class !== receiptClass ||
      receipt.authority_granted !== false || receipt.format_revision !== "2.1" ||
      Object.hasOwn(receipt, "human_attestation") ||
      typeof receipt.actor_id !== "string" || typeof receipt.principal_id !== "string") {
    throw new Error("Expected an unsigned, role-bound 2.1 fixture receipt");
  }
  return value as MockReceipt;
}

function localGit(home: NodeJS.ProcessEnv, cwd: string, ...args: string[]) {
  return execFileSync("git", ["--no-replace-objects", "-c", "core.hooksPath=/dev/null",
    "-c", "credential.helper=", "-c", "protocol.file.allow=always", ...args],
  { cwd, env: home, encoding: "utf8", stdio: "pipe", windowsHide: true, timeout: 30_000 }).trimEnd();
}

function checkHalt(root: string) {
  if (existsSync(join(root, "HALTED"))) throw new Error("Runner is halted");
}

export function haltRunner(stateRoot: string) {
  const root = fixtureRoot(stateRoot);
  try { writeFileSync(join(root, "HALTED"), "HALTED\n", { flag: "wx", mode: 0o600 }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

function receiptResult(raw: string, expected: MockReceipt) {
  const receipt = JSON.parse(raw) as { head: string; path: string; hash: string; appended: boolean };
  if (!receipt || receipt.appended !== true || !exactSha.test(receipt.head) ||
      typeof receipt.path !== "string" || !/^\.nexus\/ledger\/[a-zA-Z0-9_/-]+\.json(?![\s\S])/.test(receipt.path) ||
      !sha256.test(receipt.hash) || receipt.hash !== receiptHash(expected)) throw new Error("Unverified receipt append");
  return { head: receipt.head, path: receipt.path, hash: receipt.hash };
}

function idOf(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

export function runMockPair(request: PairRequest, trusted: PreflightContext, parentEnv: Readonly<Record<string, string | undefined>> = process.env) {
  const root = fixtureRoot(request.stateRoot);
  checkHalt(root);
  if (!coordinate.test(trusted.program) || !coordinate.test(trusted.lane)) throw new Error("Invalid worktree coordinates");
  const check = () => {
    checkHalt(root);
    const decision = evaluatePreflight(request.evidence, trusted, parentEnv);
    if (!decision.allowed) throw new Error("Preflight blocked: " + decision.gates.filter(gate => !gate.passed).map(gate => gate.id).join(", "));
  };
  check();
  const source = localDirectory(request.localSource);
  const history = request.localHistorySource === undefined ? source : localDirectory(request.localHistorySource);
  const builderReceipt = readReceipt(request.receipts.builder, "builder");
  const verifierReceipt = readReceipt(request.receipts.verifier, "verifier");
  const confirmation = join(root, "used-" + idOf(trusted.confirmationId));
  writeFileSync(confirmation, trusted.routeId + "\n", { flag: "wx", mode: 0o600 });
  const area = mkdtempSync(join(root, "b2-fixture-"));
  try {
    const store = join(area, "store.git");
    const builder = join(area, "builder"), verifier = join(area, "verifier");
    const buildBranch = "jai/" + trusted.program + "/" + trusted.lane + "/build";
    function seatEnv(seat: Role) {
      const home = join(area, seat + "-home");
      mkdirSync(home, { mode: 0o700 });
      const toolPath = (parentEnv.PATH ?? parentEnv.Path ?? "").split(delimiter)
        .filter(path => isAbsolute(path) && !/(?:^|[\\/])\.ssh(?:[\\/]|$)/i.test(path)).join(delimiter);
      return { ...mockSeatEnvironment(parentEnv, home), PATH: toolPath, TMPDIR: home, TEMP: home, TMP: home,
        GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.longpaths", GIT_CONFIG_VALUE_0: "true" };
    }
    const builderEnv = seatEnv("builder"), verifierEnv = seatEnv("verifier");
    const git = (...args: string[]) => localGit(builderEnv, store, ...args);
    localGit(builderEnv, area, "init", "--quiet", "--bare", store);
    git("fetch", "--quiet", "--no-tags", source, trusted.base + ":refs/heads/main");
    if (git("rev-parse", "--is-shallow-repository") === "true") {
      git("fetch", "--quiet", "--unshallow", "--no-tags", history, trusted.base);
    }
    if (git("rev-parse", "--is-shallow-repository") !== "false") throw new Error("Full fixture history required");
    git("merge-base", "--is-ancestor", baseline, trusted.base);
    if (git("rev-parse", "refs/heads/main") !== trusted.base) throw new Error("Fixture main differs from the preflight base");

    const registry = readWriterRegistryAt(store, trusted.base);
    registryWriterContext(registry, "builder", builderReceipt.principal_id, builderReceipt.actor_id);
    registryWriterContext(registry, "verifier", verifierReceipt.principal_id, verifierReceipt.actor_id);
    if (registry.get(builderReceipt.principal_id)?.model_family === registry.get(verifierReceipt.principal_id)?.model_family)
      throw new Error("SOD-001 requires different model families");

    git("branch", receiptBranch, trusted.base);
    git("worktree", "add", "--quiet", "-b", buildBranch, builder, trusted.base);
    const timeout = (request.evidence as { bounds: { timeoutMs: number } }).bounds.timeoutMs;

    function mock(seat: Role, cwd: string, environment: NodeJS.ProcessEnv, head: string) {
      check();
      const input = { routeId: trusted.routeId, seat, verdict: seat === "builder" ? "DELIVERED" : "VERIFIED", head };
      const raw = execFileSync(process.execPath, ["--import", tsxLoader, "--input-type=module", "--eval", mockCode,
        mockInference, JSON.stringify(input)],
        { cwd, env: environment, encoding: "utf8", stdio: "pipe", windowsHide: true, timeout, maxBuffer: 65536 });
      return readMockSeatOutput(JSON.parse(raw), seat, head);
    }
    function append(seat: Role, receipt: MockReceipt, head: string, environment: NodeJS.ProcessEnv) {
      const file = join(area, seat + ".json");
      writeFileSync(file, canonicalJson(receipt) + "\n", { flag: "wx", mode: 0o600 });
      check();
      const raw = execFileSync(process.execPath, [receiptCli, "append", store, receiptBranch, trusted.base,
        head, seat, receipt.principal_id, receipt.actor_id, file], {
        env: { ...environment, ...(process.platform === "win32" ? {
          WINDIR: parentEnv.windir ?? parentEnv.SystemRoot, ProgramData: parentEnv.ProgramData,
        } : {}) }, cwd: area, encoding: "utf8", stdio: "pipe", windowsHide: true, timeout: 180_000,
      });
      const result = receiptResult(raw, receipt);
      if (git("rev-parse", "refs/heads/" + receiptBranch) !== result.head ||
          git("rev-parse", result.head + "^") !== head ||
          receiptHash(JSON.parse(git("show", result.head + ":" + result.path))) !== result.hash)
        throw new Error("Fixture ledger append does not match the result");
      return result;
    }

    const deliveredHead = git("rev-parse", "refs/heads/" + buildBranch);
    const buildOutput = mock("builder", builder, builderEnv, deliveredHead);
    const delivery = append("builder", builderReceipt, trusted.base, builderEnv);
    check();
    git("worktree", "add", "--quiet", "--detach", verifier, deliveredHead);
    const verifyOutput = mock("verifier", verifier, verifierEnv, deliveredHead);
    const verification = append("verifier", verifierReceipt, delivery.head, verifierEnv);
    return { buildOutput, verifyOutput, delivery, verification, liveCapabilities: "CLOSED", authorityGranted: false } as const;
  } finally {
    rmSync(area, { recursive: true, force: true, maxRetries: 3 });
  }
}

export function runPinnedPlan(stateRoot: string, expectedDigest: string) {
  if (!sha256.test(expectedDigest)) throw new Error("Expected an independently supplied plan SHA-256");
  const root = fixtureRoot(stateRoot);
  const file = join(root, "plan.json");
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 1_000_000)
    throw new Error("Expected a bounded, regular fixture plan");
  const bytes = readFileSync(file);
  if (createHash("sha256").update(bytes).digest("hex") !== expectedDigest) throw new Error("Fixture plan digest mismatch");
  const plan = JSON.parse(bytes.toString("utf8")) as { request: Omit<PairRequest, "stateRoot">; trusted: PreflightContext };
  return runMockPair({ ...plan.request, stateRoot: root }, {
    ...plan.trusted, usedConfirmations: new Set<string>(), nowUtc: new Date().toISOString(),
  });
}
