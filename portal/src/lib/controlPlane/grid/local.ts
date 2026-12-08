// Explicit local terminal entry point for the B4 Grid. Test imports never start it.
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  attestLocalRequest, controlThreadEmail, gridAuthority, gridHost, gridOrigin,
  gridPage, gridPort, localDevelopment,
} from "./localAccess";
import { inspectSpool, launchIde, prepareRegistration } from "./terminal";
import { sha256 } from "./worktree";

async function main([mode, ...paths]: string[]) {
  const env = process.env;
  const target = env.JAI_GRID_WORKTREE;
  if (!localDevelopment(env) || !target) throw new Error("Enable the B4 local development environment first.");
  const source = fileURLToPath(new URL("../../../../../", import.meta.url)).replace(/\/$/u, "");
  if (mode === "launch" && paths.length === 0) {
    await launchIde(source, target, env, Boolean(process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY));
    return;
  }
  if (mode !== "serve" || !controlThreadEmail(env) || env.NEXTAUTH_URL !== gridOrigin || !env.NEXTAUTH_SECRET) {
    throw new Error(`Use serve with a CONTROL_THREAD email, a NextAuth secret and NEXTAUTH_URL=${gridOrigin}.`);
  }

  const config = prepareRegistration(source, target, paths);
  if (env.JAI_GRID_SPOOL_ROOT || env.JAI_GRID_MAILBOX) {
    if (!env.JAI_GRID_SPOOL_ROOT || !env.JAI_GRID_MAILBOX) throw new Error("Set both B1 spool settings.");
    config.spool = inspectSpool(env.JAI_GRID_SPOOL_ROOT, env.JAI_GRID_MAILBOX);
  }

  const area = mkdtempSync(join(tmpdir(), "jai-grid-"));
  process.once("exit", () => rmSync(area, { recursive: true, force: true }));
  process.once("SIGINT", () => process.exit(130));
  process.once("SIGTERM", () => process.exit(143));
  const manifest = join(area, "registration.json");
  const bytes = JSON.stringify(config);
  writeFileSync(manifest, bytes, { flag: "wx", mode: 0o600 });
  const secret = randomBytes(32).toString("hex");
  env.JAI_GRID_PEER_SECRET = secret;
  env.JAI_GRID_REGISTRATION = manifest;
  env.JAI_GRID_REGISTRATION_SHA256 = sha256(bytes);

  const { default: next } = await import("next");
  const app = next({ dev: true, hostname: gridHost, port: gridPort, dir: join(source, "portal") });
  await app.prepare();
  const handle = app.getRequestHandler();
  const upgrade = app.getUpgradeHandler();
  const server = createServer({ requestTimeout: 15_000 }, (request, response) => {
    if (!attestLocalRequest(request, secret)) {
      response.writeHead(403).end();
      return;
    }
    void handle(request, response);
  });
  server.on("upgrade", (request, socket, head) => {
    if (!attestLocalRequest(request, secret)) socket.destroy();
    else void upgrade(request, socket, head);
  });
  server.listen(gridPort, gridHost, () => console.log(`B4 Grid listening on ${gridAuthority}${gridPage}`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
