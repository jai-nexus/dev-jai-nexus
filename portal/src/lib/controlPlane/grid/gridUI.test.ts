import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInThisContext } from "node:vm";
import type { ReactElement } from "react";
import ts from "typescript";
import * as containedFiles from "./containedFiles";
import * as localAccess from "./localAccess";
import * as operations from "./operations";
import { prepareRegistration } from "./terminal";
import { gitFixture, protectedFiles } from "./testFixture";
import * as worktree from "./worktree";

const secret = "d".repeat(64);
const env = {
  NODE_ENV: "development", JAI_LOCAL_DEV_ONLY: "1", NEXTAUTH_SECRET: "fixture", NEXTAUTH_URL: "http://127.0.0.1:3214",
  JAI_GRID_PEER_SECRET: secret, JAI_GRID_CONTROL_THREAD_EMAIL: "control@example.test",
};
const admin = async () => ({ user: { role: "ADMIN", email: "control@example.test" } });
const require = createRequire(import.meta.url);

// Exercise each actual Next entry point with its framework dependencies supplied in-process.
function loadEntry<T>(name: string, imports: Record<string, unknown>, globals: Record<string, unknown>) {
  const path = new URL(`../../../app/operator/grid/${name}`, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(path, "utf8"), {
    fileName: name, compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  const evaluate = runInThisContext(`(function(exports, require, ${Object.keys(globals).join(", ")}) {\n${outputText}\n})`, { filename: name });
  const load = (id: string) => id === "react/jsx-runtime" ? require(id) : imports[id] ?? assert.fail(`Unexpected import ${id}`);
  evaluate(exports, load, ...Object.values(globals));
  return exports as T;
}

test("B4 page exposes worktree data and writable flags only after page access allows it", async context => {
  const { area, source, target, head } = gitFixture(context);
  const config = prepareRegistration(source, target, ["notes.txt", ...protectedFiles]);
  config.spool = { count: 1, head: "spool-head", entries: [{ packetId: "private-packet", disposition: "accepted" }] };
  const bytes = JSON.stringify(config);
  const manifest = join(area, "registration.json");
  writeFileSync(manifest, bytes);
  const active: Record<string, string | undefined> = { ...env, JAI_GRID_REGISTRATION: manifest, JAI_GRID_REGISTRATION_SHA256: worktree.sha256(bytes) };
  const headers = new Headers();
  let authReads = 0;
  let headerReads = 0;
  let manifestReads = 0;
  const LocalWorktree = () => null;
  const GridView = () => null;
  const { default: Page } = loadEntry<{ default: () => ReactElement<{ children: [ReactElement, ReactElement] }> }>("page.tsx", {
    "next/headers": { headers: async () => { headerReads++; return headers; } },
    "@/auth": { getServerAuthSession: () => { authReads++; return admin(); } },
    "@/lib/controlPlane/grid/containedFiles": containedFiles,
    "@/lib/controlPlane/grid/localAccess": localAccess,
    "@/lib/controlPlane/grid/worktree": {
      ...worktree, registration: (candidate: typeof active) => { manifestReads++; return worktree.registration(candidate); },
    },
    "@/lib/grid/gridConfig": { loadGridConfig: () => ({}) },
    "./GridView": { GridView }, "./LocalWorktree": { LocalWorktree },
  }, { process: { env: active } });
  async function panel() {
    const [local, topology] = Page().props.children;
    assert.equal(topology.type, GridView);
    return (local.type as () => Promise<ReactElement<{ role?: string }> | null>)();
  }
  active.NODE_ENV = "production";
  assert.equal(await panel(), null);
  assert.equal(headerReads, 0);
  active.NODE_ENV = "development";
  assert.equal(await panel(), null);
  headers.set(localAccess.peerHeader, localAccess.socketProof(secret, "page"));
  active.NEXTAUTH_SECRET = " ";
  assert.equal(await panel(), null);
  active.NEXTAUTH_SECRET = env.NEXTAUTH_SECRET;
  active.NEXTAUTH_URL = "http://localhost:3214";
  assert.equal(await panel(), null);
  assert.equal(authReads, 0);
  assert.equal(manifestReads, 0);
  active.NEXTAUTH_URL = env.NEXTAUTH_URL;
  const result = await panel();
  assert.equal(result?.type, LocalWorktree);
  assert.deepEqual(JSON.parse(JSON.stringify(result?.props)), {
    branch: worktree.branch, head,
    files: [{ path: "notes.txt", writable: true }, ...protectedFiles.map(path => ({ path, writable: false }))], spool: config.spool,
  });
  active.JAI_GRID_REGISTRATION_SHA256 = "wrong";
  assert.equal((await panel())?.props.role, "status");
  active.JAI_GRID_REGISTRATION_SHA256 = worktree.sha256(bytes);
  writeFileSync(join(target, ".git"), `gitdir: ${join(source, ".git")}\n`);
  assert.equal((await panel())?.props.role, "status");
});

test("B4 POST route passes the incoming request and enforces auth environment before the session", async () => {
  const active = { ...env, NEXTAUTH_SECRET: " " };
  let authReads = 0;
  const { POST, runtime } = loadEntry<{ POST: (request: Request) => Promise<Response>; runtime: string }>("worktree/route.ts", {
    "@/auth": { getServerAuthSession: () => { authReads++; return admin(); } },
    "@/lib/controlPlane/grid/operations": operations,
  }, { process: { env: active } });
  const request = new Request("http://127.0.0.1:3214/operator/grid/worktree", {
    method: "POST", body: "{}",
    headers: { "content-type": "application/json", origin: active.NEXTAUTH_URL, [localAccess.peerHeader]: localAccess.socketProof(secret, "operation") },
  });
  assert.equal(runtime, "nodejs");
  assert.equal((await POST(request)).status, 404);
  active.NEXTAUTH_SECRET = "fixture";
  active.NEXTAUTH_URL = "http://localhost:3214";
  assert.equal((await POST(request)).status, 404);
  assert.equal(authReads, 0);
  assert.equal(request.bodyUsed, false);
  active.NEXTAUTH_URL = env.NEXTAUTH_URL;
  const response = await POST(request);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Unknown or malformed worktree operation." });
  assert.equal(authReads, 1);
  assert.equal(request.bodyUsed, true);
});

type UIProps = {
  children?: unknown; disabled?: boolean; readOnly?: boolean; maxLength?: number; role?: string; value?: string;
  onClick?: () => void; onChange?: (event: { target: { value: string } }) => void; onFocus?: (event: { target: { select: () => void } }) => void;
};
type Element = ReactElement<UIProps>;

function elements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (node === null || typeof node !== "object" || !("props" in node)) return [];
  const element = node as Element;
  return [element, ...elements(element.props.children)];
}

test("B4 worktree controls retain dirty edits on errors and show saved state after a successful operation", async () => {
  const state: unknown[] = [];
  let cursor = 0;
  const calls: { url: string; options: RequestInit }[] = [];
  let reply: () => Response | Promise<Response> = () => assert.fail("Unexpected request");
  const { LocalWorktree } = loadEntry<typeof import("../../../app/operator/grid/LocalWorktree")>("LocalWorktree.tsx", {
    react: { useState(initial: unknown) {
      const slot = cursor++;
      if (slot === state.length) state.push(initial);
      return [state[slot], (value: unknown) => { state[slot] = value; }];
    } },
  }, { fetch: (url: string, options: RequestInit) => { calls.push({ url, options }); return reply(); } });
  type Props = Parameters<typeof LocalWorktree>[0];
  const props: Props = {
    branch: "build", head: "1234567890abcdef", files: [{ path: "note", writable: true }, { path: "config/agency.yaml", writable: false }],
    spool: { count: 1, head: null, entries: [{ packetId: "packet", disposition: "accepted" }] },
  };
  const view = (input = props) => { cursor = 0; return elements(LocalWorktree(input)); };
  const get = (type: string, label?: string) => {
    const found = view().find(element => element.type === type && (label === undefined || element.props.children === label));
    assert.ok(found, label ?? type);
    return found.props;
  };
  const status = (role: string) => view().find(element => element.props.role === role)?.props.children;
  const button = (name: string) => get("button", name);
  const click = async (name: string) => { button(name).onClick!(); await setImmediate(); };
  const set = (type: string, value: string) => get(type).onChange!({ target: { value } });
  assert.equal(view({ ...props, files: [], spool: undefined }).find(element => element.type === "button")?.props.disabled, true);
  state.length = 0;
  assert.equal(button("Load file").disabled, false);
  assert.equal(view().some(element => element.type === "input"), false);
  assert.ok(view().some(element => element.type === "code" && element.props.children === "packet"));
  let complete!: (value: Response) => void;
  reply = () => new Promise(resolve => { complete = resolve; });
  button("Load file").onClick!();
  assert.equal(status("status"), "Working…");
  assert.equal(button("Load file").disabled, true);
  assert.equal(button("Prepare JAI-IDE launch").disabled, true);
  assert.equal(get("select").disabled, true);
  complete(Response.json({ text: "initial", version: "old", diff: "" }));
  await setImmediate();
  assert.equal(status("status"), "File loaded.");
  assert.deepEqual(calls[0], { url: "/operator/grid/worktree", options: {
    method: "POST", headers: { "Content-Type": "application/json" }, body: '{"operation":"read","path":"note"}', cache: "no-store",
  } });
  assert.equal(get("textarea").maxLength, 65536);
  assert.equal(get("textarea").readOnly, false);
  assert.ok(view().some(element => element.type === "label" && Array.isArray(element.props.children) && element.props.children[0] === "Draft"));
  assert.equal(button("Save draft").disabled, true);
  set("textarea", "draft");
  assert.equal(button("Save draft").disabled, false);
  assert.equal(button("Load file").disabled, true);
  assert.equal(get("select").disabled, true);
  for (const [response, message] of [
    [Response.json({ error: "Stale file." }, { status: 409 }), "Stale file."],
    [Response.json({ error: "Server did not save." }), "Server did not save."],
    [new Response("failed", { status: 500 }), "Worktree operation failed."],
    [new Response("failed"), "Worktree operation failed."],
    [Response.json({ text: "draft", version: "new", diff: "" }, { status: 500 }), "Worktree operation failed."],
    [Response.json({ version: "new", diff: "" }), "Worktree operation failed."],
    [Response.json({ text: "draft", diff: "" }), "Worktree operation failed."],
    [Response.json({ text: "draft", version: "new" }), "Worktree operation failed."],
  ] as const) {
    reply = () => response;
    await click("Save draft");
    assert.equal(status("alert"), message);
    assert.equal(status("status"), undefined);
    assert.equal(get("textarea").value, "draft");
    assert.equal(button("Save draft").disabled, false);
  }
  reply = () => { throw "network"; };
  await click("Save draft");
  assert.equal(status("alert"), "Worktree operation failed.");
  const last = calls.at(-1);
  assert.deepEqual(JSON.parse(String(last?.options.body)), { operation: "save", path: "note", draft: "draft", version: "old" });
  button("Discard changes").onClick!();
  assert.equal(get("textarea").value, "initial");
  assert.equal(button("Discard changes").disabled, true);
  set("textarea", "updated");
  reply = () => new Promise(resolve => { complete = resolve; });
  button("Save draft").onClick!();
  assert.equal(status("status"), "Working…");
  assert.equal(button("Save draft").disabled, true);
  assert.equal(button("Discard changes").disabled, true);
  assert.equal(get("textarea").disabled, true);
  complete(Response.json({ text: "updated", version: "new", diff: "+updated" }));
  await setImmediate();
  assert.equal(status("status"), "Saved to the worktree.");
  assert.equal(status("alert"), undefined);
  assert.equal(button("Save draft").disabled, true);
  assert.equal(get("pre").children, "+updated");
  set("select", "config/agency.yaml");
  assert.equal(view().some(element => element.type === "textarea"), false);
  assert.equal(status("status"), undefined);
  reply = () => Response.json({ text: "protected", version: "protected", diff: "" });
  await click("Load file");
  assert.equal(get("textarea").readOnly, true);
  assert.ok(view().some(element => element.type === "label" && Array.isArray(element.props.children) && element.props.children[0] === "Read-only file"));
  assert.equal(view().some(element => element.props.children === "Save draft"), false);
  assert.equal(get("pre").children, "No changes from the diff base.");
  reply = () => Response.json({});
  await click("Prepare JAI-IDE launch");
  assert.equal(status("alert"), "Worktree operation failed.");
  reply = () => Response.json({ command: worktree.launchCommand });
  await click("Prepare JAI-IDE launch");
  assert.equal(get("input").value, worktree.launchCommand);
  assert.deepEqual(JSON.parse(String(calls.at(-1)?.options.body)), { operation: "launch" });
  let selections = 0;
  get("input").onFocus!({ target: { select: () => selections++ } });
  assert.equal(selections, 1);
});
