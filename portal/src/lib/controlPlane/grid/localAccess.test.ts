import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { IncomingMessage } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import test from "node:test";
import { attestLocalRequest, gridAccess, gridAuthority, gridEndpoint, gridOrigin, gridPage, peerHeader, socketProof } from "./localAccess";

const secret = "a".repeat(64);
const env = {
  NODE_ENV: "development",
  JAI_LOCAL_DEV_ONLY: "1",
  JAI_GRID_PEER_SECRET: secret,
  JAI_GRID_CONTROL_THREAD_EMAIL: "control@example.test",
  NEXTAUTH_SECRET: "nextauth-fixture",
  NEXTAUTH_URL: "http://127.0.0.1:3214",
};
const admin = { user: { role: "ADMIN", email: "control@example.test" } };
const operation = () => new Headers({ origin: gridOrigin, [peerHeader]: socketProof(secret, "operation") });

test("B4 rejects absent or malformed peer secrets before consulting headers and rejects malformed account email", async () => {
  const noSession = async () => assert.fail("Unexpected session read");
  const zeroSecret = "0".repeat(64);
  const headers = operation();
  headers.set(peerHeader, socketProof(zeroSecret, "operation"));
  for (const key of [undefined, "", "z" + zeroSecret, zeroSecret + "\n"]) {
    assert.equal(await gridAccess({ ...env, JAI_GRID_PEER_SECRET: key }, headers, "operation", noSession), 404);
    assert.equal(await gridAccess({ ...env, JAI_GRID_PEER_SECRET: key }, {
      get: () => assert.fail("Unexpected header read"),
    }, "operation", noSession), 404);
  }
  headers.set(peerHeader, socketProof("ab", "operation"));
  assert.equal(await gridAccess({ ...env, JAI_GRID_PEER_SECRET: "ab" }, headers, "operation", noSession), 404);
  for (const email of ["control@example.test trailing", "control@example.test\n", "prefix control@example.test"]) {
    assert.equal(await gridAccess({ ...env, JAI_GRID_CONTROL_THREAD_EMAIL: email }, operation(), "operation", noSession), 404);
  }
});

test("B4 denies hosted, ordinary dev, test, and unsigned requests before reading a session", async () => {
  const shouldNotRead = async () => { assert.fail("Unexpected session read"); };
  for (const changes of [
    { NODE_ENV: "production" }, { NODE_ENV: "test" }, { NODE_ENV: undefined }, { VERCEL: "1" },
    { JAI_LOCAL_DEV_ONLY: undefined }, { JAI_LOCAL_DEV_ONLY: "true" },
    { JAI_GRID_PEER_SECRET: undefined }, { JAI_GRID_PEER_SECRET: "short" },
    { JAI_GRID_CONTROL_THREAD_EMAIL: undefined }, { JAI_GRID_CONTROL_THREAD_EMAIL: "wrong address" },
    { NEXTAUTH_SECRET: undefined }, { NEXTAUTH_SECRET: "" }, { NEXTAUTH_SECRET: " \t\n" },
    { NEXTAUTH_SECRET: 1 as unknown as string },
    { NEXTAUTH_URL: undefined }, { NEXTAUTH_URL: "http://localhost:3214" }, { NEXTAUTH_URL: gridOrigin + "/" },
  ]) {
    assert.equal(await gridAccess({ ...env, ...changes }, operation(), "operation", shouldNotRead), 404);
  }

  const withShortKey = operation();
  withShortKey.set(peerHeader, socketProof("short", "operation"));
  assert.equal(await gridAccess({ ...env, JAI_GRID_PEER_SECRET: "short" }, withShortKey, "operation", shouldNotRead), 404);

  for (const invalid of [null, "", "f".repeat(63), "f".repeat(65), "é".repeat(32), "F".repeat(64), "f".repeat(64), "z".repeat(64), socketProof(secret, "page")]) {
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
  headers.set("origin", gridOrigin);
  assert.equal(await gridAccess(env, headers, "page", async () => admin), 200);
  assert.equal(await gridAccess({ ...env, JAI_GRID_CONTROL_THREAD_EMAIL: "CONTROL@example.test" }, operation(), "operation", async () => admin), 200);
});

test("B4 verifies proof syntax and byte length before the constant-time comparison", async context => {
  const compare = crypto.timingSafeEqual;
  const compared = context.mock.method(crypto, "timingSafeEqual", compare);
  syncBuiltinESMExports();
  try {
    for (const invalid of ["f".repeat(63), "f".repeat(65), "z".repeat(64), "é".repeat(32)]) {
      const headers = operation();
      headers.set(peerHeader, invalid);
      assert.equal(await gridAccess(env, headers, "operation", async () => admin), 404);
      assert.equal(compared.mock.callCount(), 0);
    }
    assert.equal(await gridAccess(env, operation(), "operation", async () => admin), 200);
    assert.equal(compared.mock.callCount(), 1);
  } finally {
    context.mock.restoreAll();
    syncBuiltinESMExports();
  }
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
    { ...request(), socket: {} as IncomingMessage["socket"] },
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
    { ...request(), url: undefined },
  ]) {
    assert.equal(attestLocalRequest(input, secret), true);
    assert.equal(input.headers[peerHeader], undefined);
  }
});
