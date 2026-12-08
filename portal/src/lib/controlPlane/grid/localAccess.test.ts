import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import test from "node:test";
import { attestLocalRequest, gridAccess, gridAuthority, gridEndpoint, gridOrigin, gridPage, peerHeader, socketProof } from "./localAccess";

const secret = "a".repeat(64);
const env = {
  NODE_ENV: "development",
  JAI_LOCAL_DEV_ONLY: "1",
  JAI_GRID_PEER_SECRET: secret,
  JAI_GRID_CONTROL_THREAD_EMAIL: "control@example.test",
};
const admin = { user: { role: "ADMIN", email: "control@example.test" } };
const operation = () => new Headers({ origin: gridOrigin, [peerHeader]: socketProof(secret, "operation") });

test("B4 denies hosted, ordinary dev, test, and unsigned requests before reading a session", async () => {
  const shouldNotRead = async () => { assert.fail("Unexpected session read"); };
  for (const changes of [
    { NODE_ENV: "production" }, { NODE_ENV: "test" }, { NODE_ENV: undefined }, { VERCEL: "1" },
    { JAI_LOCAL_DEV_ONLY: undefined }, { JAI_LOCAL_DEV_ONLY: "true" },
    { JAI_GRID_PEER_SECRET: undefined }, { JAI_GRID_PEER_SECRET: "short" },
    { JAI_GRID_CONTROL_THREAD_EMAIL: undefined }, { JAI_GRID_CONTROL_THREAD_EMAIL: "wrong address" },
  ]) {
    assert.equal(await gridAccess({ ...env, ...changes }, operation(), "operation", shouldNotRead), 404);
  }

  const withShortKey = operation();
  withShortKey.set(peerHeader, socketProof("short", "operation"));
  assert.equal(await gridAccess({ ...env, JAI_GRID_PEER_SECRET: "short" }, withShortKey, "operation", shouldNotRead), 404);

  for (const invalid of [null, "f".repeat(64), "z".repeat(64), socketProof(secret, "page")]) {
    const headers = operation();
    if (invalid === null) headers.delete(peerHeader);
    else headers.set(peerHeader, invalid);
    headers.set("x-forwarded-for", "127.0.0.1");
    assert.equal(await gridAccess(env, headers, "operation", shouldNotRead), 404);
  }
});

test("B4 authenticates the configured CONTROL_THREAD account and role on both entries", async () => {
  assert.equal(await gridAccess(env, operation(), "operation", async () => admin), 200);
  assert.equal(await gridAccess(env, operation(), "operation", async () => ({ user: { role: "OPERATOR", email: "CONTROL@example.test" } })), 200);
  for (const session of [null, {}]) {
    assert.equal(await gridAccess(env, operation(), "operation", async () => session), 401);
  }
  for (const user of [
    { ...admin.user, role: "AGENT" }, { ...admin.user, role: undefined },
    { ...admin.user, email: "another-admin@example.test" }, { ...admin.user, email: undefined },
  ]) {
    assert.equal(await gridAccess(env, operation(), "operation", async () => ({ user })), 403);
  }
  const headers = new Headers({ [peerHeader]: socketProof(secret, "page") });
  assert.equal(await gridAccess(env, headers, "page", async () => admin), 200);
  assert.equal(await gridAccess(env, headers, "page", async () => null), 401);
  headers.set("origin", "http://different.example");
  assert.equal(await gridAccess(env, headers, "page", async () => admin), 403);
});

test("B4 requires the fixed origin on operations regardless of Host", async () => {
  for (const origin of [null, "null", "http://different.example", "http://localhost:3214"]) {
    const headers = operation();
    if (origin === null) headers.delete("origin");
    else {
      headers.set("origin", origin);
      headers.set("host", new URL(origin === "null" ? "http://different.example" : origin).host);
    }
    assert.equal(await gridAccess(env, headers, "operation", async () => admin), 403);
  }
  const headers = operation();
  headers.set("host", "different.example");
  assert.equal(await gridAccess(env, headers, "operation", async () => admin), 200);
});

function request(address = "127.0.0.1", host: string = gridAuthority, method = "GET", url: string = gridPage) {
  return { headers: { host, [peerHeader]: "user-supplied" }, method, url,
    socket: { remoteAddress: address } as IncomingMessage["socket"] };
}

test("only the bound loopback socket can attest a matching Grid entry", () => {
  for (const input of [
    request("10.0.0.1"), request("::1"), request("127.0.0.1", "different.example"),
    { ...request(), headers: { host: gridAuthority, forwarded: "for=127.0.0.1" } },
    { ...request(), headers: { host: gridAuthority, "x-forwarded-for": "127.0.0.1" } },
    { ...request(), headers: {} },
  ]) {
    assert.equal(attestLocalRequest(input, secret), false);
    assert.equal((input.headers as IncomingMessage["headers"])[peerHeader], undefined);
  }
  const page = request("127.0.0.1", gridAuthority, "GET", gridPage + "?_rsc=1");
  const post = request("127.0.0.1", gridAuthority, "POST", gridEndpoint);
  assert.equal(attestLocalRequest(page, secret), true);
  assert.equal(page.headers[peerHeader], socketProof(secret, "page"));
  assert.equal(attestLocalRequest(post, secret), true);
  assert.equal(post.headers[peerHeader], socketProof(secret, "operation"));

  for (const input of [
    request("127.0.0.1", gridAuthority, "GET", gridEndpoint),
    request("127.0.0.1", gridAuthority, "POST", gridPage),
    request("127.0.0.1", gridAuthority, "GET", "/elsewhere"),
  ]) {
    assert.equal(attestLocalRequest(input, secret), true);
    assert.equal(input.headers[peerHeader], undefined);
  }
});
