import assert from "node:assert/strict";
import subprocess, { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { IncomingMessage, ServerResponse, type RequestListener } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { LocalSpool } from "../spool/spool";
import { filterGridRequests, filterGridUpgrades, gridListener, gridStartup, isDirectExecution, registerGridWorktree, removeRegistrationArea, runGridMain, runGridServer } from "./local";
import { gridAccess, peerHeader, socketProof } from "./localAccess";
import { gitFixture } from "./testFixture";
import { sha256 } from "./worktree";

const secret = "a".repeat(64);
const env = {
  NODE_ENV: "development", JAI_LOCAL_DEV_ONLY: "1", JAI_GRID_WORKTREE: "/tmp/worktree",
  JAI_GRID_CONTROL_THREAD_EMAIL: "control@example.test", NEXTAUTH_SECRET: "fixture", NEXTAUTH_URL: "http://127.0.0.1:3214",
} as const;
const cliEntry = fileURLToPath(new URL("./local.ts", import.meta.url));

type CliProcess = Parameters<typeof runGridMain>[0];
type CliDependencies = NonNullable<Parameters<typeof runGridMain>[1]>;

function cliProcess(args: string[], active: NodeJS.ProcessEnv, stdin: boolean, stdout: boolean) {
  const handlers = new Map<Parameters<CliProcess["on"]>[0], () => void>();
  const exits: number[] = [];
  const proc: CliProcess = {
    argv: [process.execPath, cliEntry, ...args], env: active, stdin: { isTTY: stdin }, stdout: { isTTY: stdout },
    on(event, handler) {
      assert.equal(handlers.has(event), false);
      handlers.set(event, handler);
    },
    exit: code => { exits.push(code); },
  };
  return { proc, handlers, exits };
}

function launchDeps(source: string): CliDependencies {
  return {
    source,
    createNext: () => assert.fail("Launch entered the server path"),
    createServer: () => assert.fail("Launch created an HTTP server"),
  };
}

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
  for (const [mode, message] of [
    ["launch", "JAI-IDE launch requires a local terminal and JAI_GRID_IDE."],
    ["serve", "Use an absolute local path."],
  ] as const) {
    const result = spawnSync(process.execPath, ["--import", "tsx", cliEntry, mode, ...(mode === "serve" ? ["notes.txt"] : [])], {
      env: { ...process.env, ...env, JAI_GRID_WORKTREE: "relative" }, encoding: "utf8", timeout: 15000, stdio: "pipe",
    });
    assert.equal(result.status, 1, result.error?.message);
    assert.equal(result.stderr.trim(), message);
  }
});

test("B4 CLI refuses to launch JAI-IDE unless stdin and stdout are both terminals", async context => {
  const { area, source, target } = gitFixture(context);
  const binary = join(area, "jai-ide");
  writeFileSync(binary, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  const errors = context.mock.method(console, "error", () => {});
  const spawn = context.mock.method(subprocess, "spawn", () => assert.fail("Launched JAI-IDE outside a terminal"));
  syncBuiltinESMExports();
  try {
    for (const [stdin, stdout] of [[false, false], [true, false], [false, true]]) {
      const { proc, handlers, exits } = cliProcess(["launch"], { ...env, JAI_GRID_WORKTREE: target, JAI_GRID_IDE: binary }, stdin, stdout);
      await runGridMain(proc, launchDeps(source));
      assert.deepEqual(exits, [1]);
      assert.equal(handlers.size, 0);
    }
    assert.equal(spawn.mock.callCount(), 0);
    assert.deepEqual(errors.mock.calls.map(call => call.arguments),
      Array.from({ length: 3 }, () => ["JAI-IDE launch requires a local terminal and JAI_GRID_IDE."]));
  } finally {
    context.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("B4 CLI launches the fixture JAI-IDE and returns while it continues running", async context => {
  const { area, source, target } = gitFixture(context);
  const binary = join(area, "jai-ide");
  const proof = join(area, "launch.json");
  const release = join(area, "release");
  const finished = join(area, "finished");
  writeFileSync(binary, `#!${process.execPath}
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(proof + ".tmp")}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));
fs.renameSync(${JSON.stringify(proof + ".tmp")}, ${JSON.stringify(proof)});
const interval = setInterval(() => {
  if (!fs.existsSync(${JSON.stringify(release)})) return;
  fs.writeFileSync(${JSON.stringify(finished)}, "released");
  clearInterval(interval);
  clearTimeout(deadline);
}, 10);
const deadline = setTimeout(() => {
  fs.writeFileSync(${JSON.stringify(finished)}, "timed out");
  clearInterval(interval);
}, 10000);
`, { mode: 0o700 });
  const { proc, handlers, exits } = cliProcess(["launch"], { ...env, JAI_GRID_WORKTREE: target, JAI_GRID_IDE: binary }, true, true);
  await runGridMain(proc, launchDeps(source));
  assert.deepEqual(exits, []);
  assert.equal(handlers.size, 0);
  try {
    for (let attempt = 0; attempt < 250 && !existsSync(proof); attempt++) await delay(20);
    assert.deepEqual(JSON.parse(readFileSync(proof, "utf8")), { args: ["--", target], cwd: target });
    assert.equal(existsSync(finished), false);
  } finally {
    writeFileSync(release, "");
    for (let attempt = 0; attempt < 250 && !existsSync(finished); attempt++) await delay(20);
  }
  assert.equal(readFileSync(finished, "utf8"), "released");
});

test("B4 CLI cleans up the registration before signal exit and on normal process exit", async context => {
  const { source, target } = gitFixture(context);
  const args = ["serve", "notes.txt"];
  const startup = gridStartup({ ...env, JAI_GRID_WORKTREE: target }, args);
  assert.equal(startup.mode, "serve");
  const registration = registerGridWorktree(source, startup);
  assert.deepEqual(registration.files, [{ path: "notes.txt", base: "one\ntwo\nthree\n" }]);
  const digest = sha256(JSON.stringify(registration));
  for (const [event, code] of [["SIGINT", 130], ["SIGTERM", 143], ["exit", undefined]] as const) {
    const active: NodeJS.ProcessEnv = { ...env, JAI_GRID_WORKTREE: target };
    const { proc, handlers, exits } = cliProcess(args, active, false, false);
    const exit = proc.exit;
    proc.exit = status => {
      assert.ok(active.JAI_GRID_REGISTRATION);
      assert.equal(existsSync(dirname(active.JAI_GRID_REGISTRATION)), false);
      exit(status);
    };
    let requestedBind = false;
    await runGridMain(proc, {
      source,
      async createNext() {
        return {
          async prepare() {},
          getRequestHandler: () => () => assert.fail("Unexpected HTTP request"),
          getUpgradeHandler: () => () => assert.fail("Unexpected upgrade request"),
        };
      },
      createServer: () => ({
        requestTimeout: 0,
        on() {},
        listen() { requestedBind = true; },
      }),
    });
    assert.deepEqual(exits, []);
    assert.equal(requestedBind, true);
    assert.ok(active.JAI_GRID_REGISTRATION);
    const directory = dirname(active.JAI_GRID_REGISTRATION);
    context.after(() => removeRegistrationArea(directory));
    assert.equal(existsSync(directory), true);
    const manifest = readFileSync(active.JAI_GRID_REGISTRATION, "utf8");
    assert.deepEqual(JSON.parse(manifest), registration);
    assert.equal(sha256(manifest), digest);
    assert.equal(active.JAI_GRID_REGISTRATION_SHA256, digest);
    assert.deepEqual([...handlers.keys()].sort(), ["SIGINT", "SIGTERM", "exit"]);
    const handler = handlers.get(event);
    assert.ok(handler);
    handler();
    assert.equal(existsSync(directory), false);
    assert.deepEqual(exits, code === undefined ? [] : [code]);
  }
});

test("B4 CLI logs a non-Error server rejection and cleans up on failure exit", async context => {
  const { source, target } = gitFixture(context);
  const active: NodeJS.ProcessEnv = { ...env, JAI_GRID_WORKTREE: target };
  const { proc, handlers, exits } = cliProcess(["serve", "notes.txt"], active, false, false);
  const exit = proc.exit;
  proc.exit = status => {
    exit(status);
    const cleanup = handlers.get("exit");
    assert.ok(cleanup);
    cleanup();
  };

  const logger = context.mock.method(console, "error", () => {});
  try {
    await runGridMain(proc, {
      source,
      async createNext() {
        assert.ok(active.JAI_GRID_REGISTRATION);
        const directory = dirname(active.JAI_GRID_REGISTRATION);
        context.after(() => removeRegistrationArea(directory));
        assert.equal(existsSync(directory), true);
        throw "grid-non-error-rejection";
      },
      createServer: () => assert.fail("Server created after Next rejected"),
    });
    assert.deepEqual(logger.mock.calls.map(call => call.arguments), [["grid-non-error-rejection"]]);
    assert.deepEqual(exits, [1]);
    assert.ok(active.JAI_GRID_REGISTRATION);
    assert.equal(existsSync(dirname(active.JAI_GRID_REGISTRATION)), false);
  } finally {
    logger.mock.restore();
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
  let handleRequest!: RequestListener;
  type UpgradeListener = (incoming: IncomingMessage, socket: Duplex, head: Buffer) => unknown;
  let handleUpgrade!: UpgradeListener;
  const nextHandle = context.mock.fn((incoming: IncomingMessage) => incoming.headers);
  const nextUpgrade = context.mock.fn<UpgradeListener>();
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
        getRequestHandler: () => nextHandle,
        getUpgradeHandler: () => nextUpgrade,
      };
    },
    createServer(handle) {
      steps.push("HTTP wired");
      handleRequest = handle;
      return {
        requestTimeout: 0,
        on(event, upgrade) {
          assert.equal(event, "upgrade");
          steps.push("upgrade wired");
          handleUpgrade = upgrade;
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
  assert.deepEqual(steps, ["exit cleanup registered", "Next created", "Next prepared", "HTTP wired", "upgrade wired", "loopback bind requested"]);
  assert.deepEqual(consoleLog.mock.calls.map(call => call.arguments), [["B4 Grid listening on 127.0.0.1:3214/operator/grid"]]);
  const invalidPeers = [
    () => request("127.0.0.1", "unlisted.example.test:3214"),
    () => request("127.0.0.1", "127.0.0.1:3214", { "x-forwarded-for": "127.0.0.1" }),
    () => request("192.0.2.10", "127.0.0.1:3214"),
  ];
  for (const invalidRequest of invalidPeers) {
    const incoming = invalidRequest();
    const response = new ServerResponse(incoming);
    handleRequest(incoming, response);
    assert.equal(response.statusCode, 403);
    assert.equal(response.writableEnded, true);
    assert.equal(nextHandle.mock.callCount(), 0);
    incoming.socket.destroy();

    const upgrade = invalidRequest();
    handleUpgrade(upgrade, upgrade.socket, Buffer.alloc(0));
    assert.equal(upgrade.socket.destroyed, true);
    assert.equal(nextUpgrade.mock.callCount(), 0);
  }

  const accepted = request("127.0.0.1", "127.0.0.1:3214");
  assert.equal(accepted.headers[peerHeader], "untrusted");
  handleRequest(accepted, new ServerResponse(accepted));
  assert.equal(nextHandle.mock.callCount(), 1);
  const [forwarded] = nextHandle.mock.calls[0].arguments;
  const issuedSecret = active.JAI_GRID_PEER_SECRET;
  assert.ok(issuedSecret);
  assert.match(issuedSecret, /^[a-f0-9]{64}$/u);
  const zeroSecret = "0".repeat(64);
  assert.notEqual(issuedSecret, zeroSecret);
  const stamped = forwarded.headers[peerHeader];
  assert.equal(typeof stamped, "string");
  assert.equal(stamped, socketProof(issuedSecret, "page"));
  assert.notEqual(stamped, "untrusted");
  const headers = new Headers();
  for (const [name, value] of Object.entries(forwarded.headers)) {
    assert.ok(typeof value === "string");
    headers.set(name, value);
  }
  const admin = async () => ({ user: { email: "control@example.test", role: "ADMIN" } });
  assert.equal(await gridAccess(active, headers, "page", admin), 200);
  assert.equal(await gridAccess({ ...active, JAI_GRID_PEER_SECRET: zeroSecret }, headers, "page", admin), 404);
  accepted.socket.destroy();

  const validUpgrade = request("127.0.0.1", "127.0.0.1:3214");
  const head = Buffer.from("upgrade");
  handleUpgrade(validUpgrade, validUpgrade.socket, head);
  assert.equal(validUpgrade.socket.destroyed, false);
  assert.deepEqual(nextUpgrade.mock.calls[0].arguments, [validUpgrade, validUpgrade.socket, head]);
  validUpgrade.socket.destroy();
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
