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

async function main(args: string[]) {
  const env = process.env;
  const startup = gridStartup(env, args);
  const source = fileURLToPath(new URL("../../../../../", import.meta.url)).replace(/\/$/u, "");
  if (startup.mode === "launch") {
    await launchIde(source, startup.target, env, Boolean(process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY));
    return;
  }

  const registration = registerGridWorktree(source, startup);
  process.once("SIGINT", () => process.exit(130));
  process.once("SIGTERM", () => process.exit(143));
  await runGridServer(env, {
    source, registration, createServer,
    async createNext(options) {
      const { default: next } = await import("next");
      return next(options);
    },
    onExit: cleanup => { process.once("exit", cleanup); },
  });
}

if (isDirectExecution(process.argv[1])) {
  void main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
