// Explicit local terminal entry point for the B4 Grid. Test imports never start it.
import { createServer, type IncomingMessage, type RequestListener } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  attestLocalRequest, controlThreadEmail, gridAuthority, gridHost, gridOrigin,
  gridPage, gridPort, localAuthConfigured, localDevelopment,
} from "./localAccess";
import { inspectSpool, launchIde, prepareRegistration } from "./terminal";
import { sha256, type Registration } from "./worktree";

type Environment = Readonly<Record<string, string | undefined>>;
type UpgradeHandler = (request: IncomingMessage, socket: Duplex, head: Buffer) => unknown;
type GridServerDependencies = {
  source: string;
  registration: Registration;
  createNext(options: { dev: true; hostname: string; port: number; dir: string }): Promise<{
    prepare(): Promise<void>;
    getRequestHandler(): RequestListener;
    getUpgradeHandler(): UpgradeHandler;
  }>;
  createServer(handle: RequestListener): {
    requestTimeout: number;
    on(event: "upgrade", handle: UpgradeHandler): void;
    listen(port: number, host: string, ready: () => void): void;
  };
  onExit(cleanup: () => void): void;
};
type GridProcess = {
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
  stdin: { isTTY?: boolean };
  stdout: { isTTY?: boolean };
  on(event: "exit" | "SIGINT" | "SIGTERM", listener: () => void): void;
  exit(code: number): void;
};
type GridMainDependencies = Omit<GridServerDependencies, "registration" | "onExit">;

const defaultGridDependencies: GridMainDependencies = {
  source: fileURLToPath(new URL("../../../../../", import.meta.url)).replace(/\/$/u, ""),
  createServer,
  async createNext(options) {
    const { default: next } = await import("next");
    return next(options);
  },
};

export const gridListener = { host: gridHost, port: gridPort, requestTimeout: 15_000 } as const;

export function gridStartup(env: Environment, [mode, ...paths]: string[]) {
  const target = env.JAI_GRID_WORKTREE;
  if (!localDevelopment(env) || !target) throw new Error("Enable the B4 local development environment first.");
  if (mode === "launch" && paths.length === 0) return { mode, target } as const;
  if (mode !== "serve" || !controlThreadEmail(env) || !localAuthConfigured(env)) {
    throw new Error(`Use serve with a CONTROL_THREAD email, a NextAuth secret and NEXTAUTH_URL=${gridOrigin}.`);
  }

  const { JAI_GRID_SPOOL_ROOT: root, JAI_GRID_MAILBOX: mailbox } = env;
  if (!root && !mailbox) return { mode, target, paths } as const;
  if (!root || !mailbox) throw new Error("Set both B1 spool settings.");
  return { mode, target, paths, spool: { root, mailbox } } as const;
}

export function registerGridWorktree(source: string, startup: Extract<ReturnType<typeof gridStartup>, { mode: "serve" }>) {
  const config = prepareRegistration(source, startup.target, startup.paths);
  if (startup.spool) config.spool = inspectSpool(startup.spool.root, startup.spool.mailbox);
  return config;
}

export function removeRegistrationArea(area: string) {
  rmSync(area, { recursive: true, force: true });
}

export function filterGridRequests(secret: string, handle: RequestListener): RequestListener {
  return (request, response) => {
    if (!attestLocalRequest(request, secret)) {
      response.writeHead(403).end();
      return;
    }
    void handle(request, response);
  };
}

export function filterGridUpgrades(secret: string, handle: UpgradeHandler): UpgradeHandler {
  return (request, socket, head) => {
    if (!attestLocalRequest(request, secret)) socket.destroy();
    else void handle(request, socket, head);
  };
}

export function isDirectExecution(entry: string | undefined) {
  return Boolean(entry && import.meta.url === pathToFileURL(entry).href);
}

export async function runGridServer(env: NodeJS.ProcessEnv, deps: GridServerDependencies) {
  const area = mkdtempSync(join(tmpdir(), "jai-grid-"));
  deps.onExit(() => removeRegistrationArea(area));
  const manifest = join(area, "registration.json");
  const bytes = JSON.stringify(deps.registration);
  writeFileSync(manifest, bytes, { flag: "wx", mode: 0o600 });
  const secret = randomBytes(32).toString("hex");
  env.JAI_GRID_PEER_SECRET = secret;
  env.JAI_GRID_REGISTRATION = manifest;
  env.JAI_GRID_REGISTRATION_SHA256 = sha256(bytes);

  const { host, port, requestTimeout } = gridListener;
  const app = await deps.createNext({ dev: true, hostname: host, port, dir: join(deps.source, "portal") });
  await app.prepare();
  const server = deps.createServer(filterGridRequests(secret, app.getRequestHandler()));
  server.requestTimeout = requestTimeout;
  server.on("upgrade", filterGridUpgrades(secret, app.getUpgradeHandler()));
  server.listen(port, host, () => console.log(`B4 Grid listening on ${gridAuthority}${gridPage}`));
}

export async function runGridMain(proc: GridProcess, serverDeps: GridMainDependencies = defaultGridDependencies) {
  try {
    const startup = gridStartup(proc.env, proc.argv.slice(2));
    if (startup.mode === "launch") {
      await launchIde(serverDeps.source, startup.target, proc.env, Boolean(proc.stdin.isTTY && proc.stdout.isTTY));
      return;
    }

    const registration = registerGridWorktree(serverDeps.source, startup);
    await runGridServer(proc.env, {
      ...serverDeps, registration,
      onExit(cleanup) {
        proc.on("exit", cleanup);
        proc.on("SIGINT", () => { cleanup(); proc.exit(130); });
        proc.on("SIGTERM", () => { cleanup(); proc.exit(143); });
      },
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    proc.exit(1);
  }
}

if (isDirectExecution(process.argv[1])) await runGridMain(process);
