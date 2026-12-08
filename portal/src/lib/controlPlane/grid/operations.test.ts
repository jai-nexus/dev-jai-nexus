import assert from "node:assert/strict";
import fs, { readFileSync, readdirSync, renameSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { gridOrigin, peerHeader, socketProof } from "./localAccess";
import { handleGridOperation } from "./operations";
import { gitFixture, protectedFiles } from "./testFixture";
import { prepareRegistration } from "./terminal";
import { branch, launchCommand, sha256 } from "./worktree";

const secret = "2".repeat(64);
const env = {
  NODE_ENV: "development",
  JAI_LOCAL_DEV_ONLY: "1",
  JAI_GRID_PEER_SECRET: secret,
  JAI_GRID_CONTROL_THREAD_EMAIL: "control@example.test",
  NEXTAUTH_SECRET: "nextauth-fixture",
  NEXTAUTH_URL: "http://127.0.0.1:3214",
};
const admin = async () => ({ user: { role: "ADMIN", email: "control@example.test" } });

function request(body: unknown, options: { raw?: boolean; origin?: string; header?: string; proof?: string; method?: string } = {}) {
  return new Request(gridOrigin + "/operator/grid/worktree", {
    method: options.method ?? "POST",
    headers: {
      "content-type": options.header ?? "application/json",
      origin: options.origin ?? gridOrigin,
      [peerHeader]: options.proof ?? socketProof(secret, "operation"),
    },
    body: body === undefined ? undefined : options.raw ? String(body) : JSON.stringify(body),
  });
}

test("B4 operation guard runs before parsing or accessing local files", async () => {
  const invalidBody = request("{", { raw: true });
  assert.equal((await handleGridOperation(invalidBody, { ...env, NODE_ENV: "production" }, admin)).status, 404);
  assert.equal(invalidBody.bodyUsed, false);
  assert.equal((await handleGridOperation(invalidBody, env, async () => null)).status, 401);
  assert.equal(invalidBody.bodyUsed, false);
  assert.equal((await handleGridOperation(invalidBody, env, async () => ({ user: { role: "AGENT", email: "control@example.test" } }))).status, 403);
  assert.equal(invalidBody.bodyUsed, false);
  assert.equal((await handleGridOperation(request({}, { origin: "https://invalid.example" }), env, admin)).status, 403);
  assert.equal((await handleGridOperation(request({}, { proof: "0".repeat(64) }), env, admin)).status, 404);
});

test("B4 operation rejects invalid payloads, methods and authority verbs", async () => {
  assert.equal((await handleGridOperation(request(undefined, { method: "GET" }), env, admin)).status, 405);
  for (const data of [
    null, [], "read", {}, { operation: "push" }, { operation: "merge" }, { operation: "approve" },
    { operation: "sign" }, { operation: "launch", command: "something else" },
    { operation: "different", path: "notes.txt" },
    { operation: "different", path: "notes.txt", draft: "text", version: "1".repeat(64) },
    { operation: "read", path: "notes.txt", root: "/other" }, { operation: "read", path: 1 },
    { operation: "save", path: "notes.txt", draft: "text", version: "no" },
    { operation: "save", path: "notes.txt", draft: "text", version: 1 },
    { operation: "save", path: "notes.txt", draft: "text", version: ["1".repeat(64)] },
    { operation: "save", path: "notes.txt", draft: 2, version: "1".repeat(64) },
    { operation: "save", path: 2, draft: "text", version: "1".repeat(64) },
    { operation: "save", path: "notes.txt", draft: "text", version: "1".repeat(64), branch: "main" },
  ]) {
    const response = await handleGridOperation(request(data), env, admin);
    assert.equal(response.status, 400, JSON.stringify(data));
  }
  assert.equal((await handleGridOperation(request("{", { raw: true }), env, admin)).status, 400);
  assert.equal((await handleGridOperation(request({ operation: "launch" }, { header: "text/plain" }), env, admin)).status, 400);
  assert.equal((await handleGridOperation(request(undefined), env, admin)).status, 400);
  assert.equal((await handleGridOperation(request({ operation: "launch" }), env, admin)).status, 404);
});

test("B4 reports invalid JSON, literal request byte limits and unexpected errors", async () => {
  const messages = [
    [request("{}".padEnd(397312, " "), { raw: true }), 400, "Unknown or malformed worktree operation."],
    [request("{}".padEnd(397313, " "), { raw: true }), 413, "Draft exceeds the request size limit."],
    [new Request(gridOrigin, { method: "POST", headers: request({}).headers, body: Uint8Array.of(0xc0, 0xaf) }), 400, "Invalid JSON operation."],
    [request(null), 400, "Expected a JSON operation object."],
    [request([]), 400, "Expected a JSON operation object."],
    [request("text"), 400, "Expected a JSON operation object."],
    [request(undefined), 400, "Send a JSON operation."],
    [request(undefined, { method: "GET" }), 405, "Use POST for Grid operations."],
  ] as const;
  for (const [input, status, error] of messages) {
    const result = await handleGridOperation(input, env, admin);
    assert.equal(result.status, status);
    assert.deepEqual(await result.json(), { error });
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.equal(input.body?.locked ?? false, false);
  }
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(397313)); },
    cancel() { cancelled = true; },
  });
  const init = { method: "POST", headers: request({}).headers, body: stream, duplex: "half" };
  assert.equal((await handleGridOperation(new Request(gridOrigin, init), env, admin)).status, 413);
  assert.equal(cancelled, true);
  assert.equal(stream.locked, false);
  const result = await handleGridOperation(request({}), env, async () => { throw new Error("private details"); });
  assert.equal(result.status, 500);
  assert.deepEqual(await result.json(), { error: "The registered worktree or file is unavailable." });
  const denied = await handleGridOperation(request({}, { proof: "a".repeat(63) }), env, admin);
  assert.equal(denied.status, 404);
  assert.deepEqual(await denied.json(), { error: "Grid worktree access denied." });
});

test("B4 operation reads, saves and hands off only the registered branch without signing, staging or spawning", async context => {
  const { area, source, target, git, head } = gitFixture(context);
  const registration = prepareRegistration(source, target, ["notes.txt"]);
  const bytes = JSON.stringify(registration);
  const manifest = join(area, "registration.json");
  writeFileSync(manifest, bytes);
  const active = { ...env, JAI_GRID_REGISTRATION: manifest, JAI_GRID_REGISTRATION_SHA256: sha256(bytes) };
  const run = (body: unknown) => handleGridOperation(request(body), active, admin);
  const read = await run({ operation: "read", path: "notes.txt" });
  assert.equal(read.status, 200);
  assert.equal(read.headers.get("cache-control"), "no-store");
  const before = await read.json();
  const save = await run({ operation: "save", path: "notes.txt", draft: "changed\n", version: before.version });
  assert.equal(save.status, 200);
  assert.match((await save.json()).diff, /\+changed/);
  assert.equal(readFileSync(join(target, "notes.txt"), "utf8"), "changed\n");
  assert.equal(git(target, "diff", "--cached", "--", "notes.txt"), "");
  assert.equal(git(target, "rev-parse", "HEAD"), head);

  const launch = await run({ operation: "launch" });
  assert.deepEqual(await launch.json(), { branch, command: launchCommand });
  for (const [name, original] of [["commondir", "../..\n"], ["gitdir", `${target}/.git\n`]]) {
    const metadata = join(registration.worktree.metadata, name);
    writeFileSync(metadata, "incorrect\n");
    const conflict = await run({ operation: "launch" });
    assert.equal(conflict.status, 409);
    assert.deepEqual(await conflict.json(), { error: "The B4 worktree must be on its registered build branch." });
    writeFileSync(metadata, original);
  }
  git(target, "switch", "-q", "--detach");
  assert.equal((await run({ operation: "launch" })).status, 409);
  assert.equal((await run({ operation: "read", path: "notes.txt" })).status, 409);
  git(target, "switch", "-q", branch);
  writeFileSync(manifest, bytes + "\n");
  assert.equal((await run({ operation: "launch" })).status, 409);
  writeFileSync(manifest, bytes);
  assert.equal((await run({ operation: "launch" })).status, 200);
});

test("B4 saves enforce governance, UTF-8 limits and linked gitfile identity at the HTTP boundary", async context => {
  const { area, source, target } = gitFixture(context);
  const config = prepareRegistration(source, target, ["notes.txt", ...protectedFiles]);
  const manifest = join(area, "registration.json");
  const bytes = JSON.stringify(config);
  writeFileSync(manifest, bytes);
  const active = { ...env, JAI_GRID_REGISTRATION: manifest, JAI_GRID_REGISTRATION_SHA256: sha256(bytes) };
  const save = (path: string, draft: string, version: string) => handleGridOperation(request({ operation: "save", path, draft, version }), active, admin);
  for (const path of protectedFiles) {
    const result = await save(path, "changed", sha256("reserved\n"));
    assert.equal(result.status, 400, path);
    assert.deepEqual(await result.json(), { error: "This path is protected from Grid writes." });
    assert.equal(readFileSync(join(target, path), "utf8"), "reserved\n");
  }
  const file = join(target, "notes.txt");
  const before = readFileSync(file);
  for (const draft of ["\uD800", "\uDC00", "before\uDFFFafter"]) {
    const result = await save("notes.txt", draft, sha256(before));
    assert.equal(result.status, 400);
    assert.deepEqual(await result.json(), { error: "Invalid JSON operation." });
  }
  assert.equal((await save("notes\uD800.txt", "draft", sha256(before))).status, 400);
  const exact = "é".repeat(32766) + "😀";
  assert.equal(Buffer.byteLength(exact), 65536);
  const oversize = await save("notes.txt", exact + "a", sha256(before));
  assert.equal(oversize.status, 413);
  assert.deepEqual(await oversize.json(), { error: "File exceeds the size limit." });
  assert.deepEqual(readFileSync(file), before);
  assert.equal((await save("notes.txt", exact, sha256(before))).status, 200);
  assert.equal(readFileSync(file, "utf8"), exact);
  writeFileSync(join(target, ".git"), `gitdir: ${join(source, ".git")}\n`);
  const wrongGitfile = await save("notes.txt", "changed", sha256(exact));
  assert.equal(wrongGitfile.status, 409);
  assert.deepEqual(await wrongGitfile.json(), { error: "Registered worktree changed." });
  assert.equal(readFileSync(file, "utf8"), exact);
});

for (const race of ["branch switch", "target edit", "same-size edit with restored mtime", "moved parent"] as const) {
  test(`B4 returns 409 and cleans up a temporary file after ${race}`, async context => {
    const { area, source, target, git } = gitFixture(context);
    const path = "folder/inside.txt";
    const directory = join(target, "folder");
    const file = join(target, path);
    const config = prepareRegistration(source, target, [path]);
    const manifest = join(area, "registration.json");
    const bytes = JSON.stringify(config);
    writeFileSync(manifest, bytes);
    const active = { ...env, JAI_GRID_REGISTRATION: manifest, JAI_GRID_REGISTRATION_SHA256: sha256(bytes) };
    const before = readFileSync(file, "utf8");
    const moved = join(area, "moved");
    const mtime = new Date("2020-01-01T00:00:00Z");
    utimesSync(file, mtime, mtime);
    let expected = before;
    let expectedPath = file;
    let expectedDirectory = directory;
    let changes = 0;
    const fsync = fs.fsyncSync;
    context.mock.method(fs, "fsyncSync", (fd: number) => {
      fsync(fd);
      if (changes++ !== 0) return;
      assert.ok(readdirSync(directory).some(name => /^\.jai-grid-.*\.tmp$/u.test(name)));
      if (race === "branch switch") {
        git(source, "switch", "-qc", "source-holding");
        git(target, "switch", "-q", "main");
      } else if (race === "moved parent") {
        renameSync(directory, moved);
        expectedDirectory = moved;
        expectedPath = join(moved, "inside.txt");
      } else {
        expected = race === "target edit" ? "concurrent edit\n" : "edited\n";
        writeFileSync(file, expected);
        if (race === "same-size edit with restored mtime") {
          utimesSync(file, mtime, mtime);
          assert.equal(statSync(file).mtimeMs, mtime.getTime());
          assert.equal(statSync(file).size, Buffer.byteLength(before));
        }
      }
    });
    syncBuiltinESMExports();
    let result;
    try {
      result = await handleGridOperation(request({ operation: "save", path, draft: "save draft", version: sha256(before) }), active, admin);
    } finally {
      context.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.equal(changes, 1);
    assert.equal(result.status, 409);
    assert.deepEqual(await result.json(), { error: race === "branch switch" ?
      "The B4 worktree must be on its registered build branch." : "File changed before saving." });
    assert.equal(readFileSync(expectedPath, "utf8"), expected);
    assert.deepEqual(readdirSync(expectedDirectory), ["inside.txt"]);
  });
}
