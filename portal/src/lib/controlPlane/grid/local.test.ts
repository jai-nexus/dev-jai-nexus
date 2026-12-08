import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { LocalSpool } from "../spool/spool";
import { filterGridRequests, filterGridUpgrades, gridListener, gridStartup, isDirectExecution, registerGridWorktree, removeRegistrationArea, runGridServer } from "./local";
import { peerHeader, socketProof } from "./localAccess";
import { gitFixture } from "./testFixture";
import { sha256 } from "./worktree";

const secret = "a".repeat(64);
const env = {
  NODE_ENV: "development", JAI_LOCAL_DEV_ONLY: "1", JAI_GRID_WORKTREE: "/tmp/worktree",
  JAI_GRID_CONTROL_THREAD_EMAIL: "control@example.test", NEXTAUTH_SECRET: "fixture", NEXTAUTH_URL: "http://127.0.0.1:3214",
} as const;

test("B4 startup validates its mode, loopback config, auth environment and optional spool pair", () => {
  assert.deepEqual(gridListener, { host: "127.0.0.1", port: 3214, requestTimeout: 15000 });
  for (const changes of [{ NODE_ENV: "production" }, { JAI_LOCAL_DEV_ONLY: "false" }, { VERCEL: "1" }, { JAI_GRID_WORKTREE: "" }]) {
    assert.throws(() => gridStartup({ ...env, ...changes }, ["serve"]), /Enable the B4 local development environment/);
  }
  for (const changes of [
    { NEXTAUTH_SECRET: undefined }, { NEXTAUTH_SECRET: "" }, { NEXTAUTH_SECRET: " \t\n" },
    { NEXTAUTH_URL: undefined }, { NEXTAUTH_URL: "http://localhost:3214" }, { JAI_GRID_CONTROL_THREAD_EMAIL: "invalid" },
  ]) {
    assert.throws(() => gridStartup({ ...env, ...changes }, ["serve"]), /Use serve with a CONTROL_THREAD email/);
  }
  for (const args of [[], ["different"], ["launch", "extra"]]) {
    assert.throws(() => gridStartup(env, args), /Use serve/);
  }
  for (const config of [{ JAI_GRID_SPOOL_ROOT: "/tmp/spool" }, { JAI_GRID_MAILBOX: "control" }]) {
    assert.throws(() => gridStartup({ ...env, ...config }, ["serve"]), /Set both B1 spool settings/);
  }
  assert.deepEqual(gridStartup({ ...env, NEXTAUTH_SECRET: undefined }, ["launch"]), { mode: "launch", target: "/tmp/worktree" });
  assert.deepEqual(gridStartup(env, ["serve", "x"]), { mode: "serve", target: "/tmp/worktree", paths: ["x"] });
  assert.deepEqual(gridStartup({ ...env, JAI_GRID_SPOOL_ROOT: "/tmp/spool", JAI_GRID_MAILBOX: "control" }, ["serve", "x"]).spool,
    { root: "/tmp/spool", mailbox: "control" });
  assert.equal(isDirectExecution(undefined), false);
  assert.equal(isDirectExecution(fileURLToPath(import.meta.url)), false);
  assert.equal(isDirectExecution(fileURLToPath(new URL("./local.ts", import.meta.url))), true);
});

test("B4 registers the optional spool snapshot at startup", async context => {
  const { area, source, target, head } = gitFixture(context);
  const root = join(area, "spool");
  await new LocalSpool(root).init("control");
  const data = gridStartup({ ...env, JAI_GRID_WORKTREE: target }, ["serve", "notes.txt"]);
  assert.equal(data.mode, "serve");
  const config = registerGridWorktree(source, data);
  assert.equal(config.head, head);
  assert.equal(config.spool, undefined);
  const withSpool = registerGridWorktree(source, { ...data, spool: { root, mailbox: "control" } });
  assert.deepEqual(withSpool.spool, { head: null, count: 0, entries: [] });
  const sshRoot = join(area, ".ssh", "spool");
  mkdirSync(sshRoot, { recursive: true });
  assert.throws(() => registerGridWorktree(source, { ...data, spool: { root: sshRoot, mailbox: "control" } }), {
    status: 400, message: "Use a contained worktree-relative file path.",
  });
});

test("B4 direct execution selects the requested launch or serve path without opening a listener", () => {
  const entry = fileURLToPath(new URL("./local.ts", import.meta.url));
  for (const [mode, message] of [
    ["launch", "JAI-IDE launch requires a local terminal and JAI_GRID_IDE."],
    ["serve", "Use an absolute local path."],
  ] as const) {
    const result = spawnSync(process.execPath, ["--import", "tsx", entry, mode, ...(mode === "serve" ? ["notes.txt"] : [])], {
      env: { ...process.env, ...env, JAI_GRID_WORKTREE: "relative" }, encoding: "utf8", timeout: 15000, stdio: "pipe",
    });
    assert.equal(result.status, 1, result.error?.message);
    assert.equal(result.stderr.trim(), message);
  }
});

test("B4 removes the complete private registration area and tolerates repeated cleanup", () => {
  const area = mkdtempSync(join(tmpdir(), "jai-grid-cleanup-test-"));
  try {
    mkdirSync(join(area, "nested"));
    writeFileSync(join(area, "nested", "registration.json"), "{}");
    removeRegistrationArea(area);
    assert.equal(existsSync(area), false);
    removeRegistrationArea(area);
  } finally {
    if (existsSync(area)) removeRegistrationArea(area);
  }
});

function request(peer: string, host: string, proxyHeaders = {}) {
  const socket = new Socket();
  Object.defineProperty(socket, "remoteAddress", { value: peer });
  const incoming = new IncomingMessage(socket);
  incoming.method = "GET";
  incoming.url = "/operator/grid";
  incoming.headers = { host, [peerHeader]: "untrusted", ...proxyHeaders };
  return incoming;
}

test("B4 wires Next, the loopback listener, and exit cleanup through injected server primitives", async context => {
  const { source, target } = gitFixture(context);
  const startup = gridStartup({ ...env, JAI_GRID_WORKTREE: target }, ["serve", "notes.txt"]);
  assert.equal(startup.mode, "serve");
  const registration = registerGridWorktree(source, startup);
  const active: NodeJS.ProcessEnv = { ...env };
  const steps: string[] = [];
  let cleanup!: () => void;
  const consoleLog = context.mock.method(console, "log", () => {});
  await runGridServer(active, {
    source, registration,
    onExit(handler) {
      steps.push("exit cleanup registered");
      cleanup = handler;
      context.after(handler);
    },
    async createNext(options) {
      steps.push("Next created");
      assert.deepEqual(options, { dev: true, hostname: "127.0.0.1", port: 3214, dir: join(source, "portal") });
      assert.ok(active.JAI_GRID_REGISTRATION);
      assert.ok(active.JAI_GRID_PEER_SECRET);
      assert.match(active.JAI_GRID_PEER_SECRET, /^[a-f0-9]{64}$/u);
      const manifest = readFileSync(active.JAI_GRID_REGISTRATION);
      assert.equal(active.JAI_GRID_REGISTRATION_SHA256, sha256(manifest));
      assert.deepEqual(JSON.parse(manifest.toString()), registration);
      assert.equal(statSync(dirname(active.JAI_GRID_REGISTRATION)).mode & 0o777, 0o700);
      assert.equal(statSync(active.JAI_GRID_REGISTRATION).mode & 0o777, 0o600);
      return {
        async prepare() { steps.push("Next prepared"); },
        getRequestHandler: () => () => { steps.push("HTTP forwarded"); },
        getUpgradeHandler: () => () => { steps.push("upgrade forwarded"); },
      };
    },
    createServer(handle) {
      steps.push("HTTP wired");
      const incoming = request("127.0.0.1", "127.0.0.1:3214");
      handle(incoming, new ServerResponse(incoming));
      incoming.socket.destroy();
      return {
        requestTimeout: 0,
        on(event, upgrade) {
          assert.equal(event, "upgrade");
          const incoming = request("127.0.0.1", "127.0.0.1:3214");
          upgrade(incoming, incoming.socket, Buffer.alloc(0));
          incoming.socket.destroy();
        },
        listen(port, host, ready) {
          steps.push("loopback bind requested");
          assert.equal(this.requestTimeout, 15000);
          assert.equal(port, 3214);
          assert.equal(host, "127.0.0.1");
          ready();
        },
      };
    },
  });
  assert.deepEqual(steps, ["exit cleanup registered", "Next created", "Next prepared", "HTTP wired", "HTTP forwarded", "upgrade forwarded", "loopback bind requested"]);
  assert.deepEqual(consoleLog.mock.calls.map(call => call.arguments), [["B4 Grid listening on 127.0.0.1:3214/operator/grid"]]);
  const manifest = active.JAI_GRID_REGISTRATION;
  assert.ok(manifest);
  cleanup();
  assert.equal(existsSync(dirname(manifest)), false);
});

test("B4 HTTP and upgrade filters enforce the same boundary with unconnected sockets", () => {
  const authority = "127.0.0.1:3214";
  for (const incoming of [
    request("192.0.2.1", authority), request("127.0.0.1", "localhost:3214"),
    request("127.0.0.1", authority, { forwarded: "for=127.0.0.1" }),
    request("127.0.0.1", authority, { "x-forwarded-proto": "http" }),
  ]) {
    const response = new ServerResponse(incoming);
    filterGridRequests(secret, () => assert.fail("Rejected request reached Next"))(incoming, response);
    assert.equal(response.statusCode, 403);
    assert.equal(response.writableEnded, true);
    assert.equal(incoming.headers[peerHeader], undefined);
    filterGridUpgrades(secret, () => assert.fail("Rejected upgrade reached Next"))(incoming, incoming.socket, Buffer.alloc(0));
    assert.equal(incoming.socket.destroyed, true);
  }
  const accepted = request("127.0.0.1", authority);
  const response = new ServerResponse(accepted);
  let handled = 0;
  filterGridRequests(secret, (input, output) => {
    assert.equal(input, accepted);
    assert.equal(output, response);
    assert.equal(input.headers[peerHeader], socketProof(secret, "page"));
    handled++;
  })(accepted, response);
  const buffered = Buffer.from("upgrade");
  filterGridUpgrades(secret, (input, socket, head) => {
    assert.equal(input, accepted);
    assert.equal(socket, accepted.socket);
    assert.equal(head, buffered);
    handled++;
  })(accepted, accepted.socket, buffered);
  assert.equal(handled, 2);
  assert.equal(accepted.socket.destroyed, false);
  accepted.socket.destroy();
});
