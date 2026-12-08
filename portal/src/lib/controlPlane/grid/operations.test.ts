import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileLimit } from "./containedFiles";
import { gridOrigin, peerHeader, socketProof } from "./localAccess";
import { handleGridOperation } from "./operations";
import { gitFixture } from "./testFixture";
import { prepareRegistration } from "./terminal";
import { branch, launchCommand, sha256 } from "./worktree";

const secret = "2".repeat(64);
const env = {
  NODE_ENV: "development",
  JAI_LOCAL_DEV_ONLY: "1",
  JAI_GRID_PEER_SECRET: secret,
  JAI_GRID_CONTROL_THREAD_EMAIL: "control@example.test",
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
    { operation: "read", path: "notes.txt", root: "/other" }, { operation: "read", path: 1 },
    { operation: "save", path: "notes.txt", draft: "text", version: "no" },
    { operation: "save", path: "notes.txt", draft: "text", version: 1 },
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
  assert.equal((await handleGridOperation(request("a".repeat(7 * fileLimit), { raw: true }), env, admin)).status, 413);
  assert.equal((await handleGridOperation(request({ operation: "launch" }), env, admin)).status, 404);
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
  git(target, "switch", "-q", "--detach");
  assert.equal((await run({ operation: "launch" })).status, 409);
  assert.equal((await run({ operation: "read", path: "notes.txt" })).status, 409);
  git(target, "switch", "-q", branch);
  writeFileSync(manifest, bytes + "\n");
  assert.equal((await run({ operation: "launch" })).status, 409);
  writeFileSync(manifest, bytes);
  assert.equal((await run({ operation: "launch" })).status, 200);
});
