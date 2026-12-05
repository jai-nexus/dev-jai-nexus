import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test, { type TestContext } from "node:test";
import { readWriterRegistryAt } from "../../../../scripts/validate-package-format-2.mjs";

const base = "a".repeat(40);
const root = fileURLToPath(new URL("../../../../../", import.meta.url));
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "jai-b3-term-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

test("B3 terminal CLI confirms before SSH, confines options and publishes only after append", t => {
  const dir = fixture(t);
  const cli = join(root, "portal", "scripts", "jai-gate.mjs");
  const hookSources = {
  "repo": "export function requireTerminal(streams){ if(!streams.every(x=>x.isTTY===true)) throw Error(\"interactive terminal required\"); }\nexport function requireConfirmation(value,expected){ if(value!==expected) throw Error(\"Approval cancelled\"); }\nexport function localPath(value){return value;}\nexport function readClockFile(){ console.log(\"clock-read\"); return {fixture:true}; }\nexport function readProposal(repository,branch,base,head){return {repository,branch,expectedBaseSha:base,expectedHeadSha:head};}\nexport function bindEvidence(repository,base,path){return {path,source_commit:base,source_blob:\"b\".repeat(40)};}\nexport function readPlan(){return {fixture:true};}\nexport function readLane(){return {contract:{path:\"fixture\"}};}",
  "approval": "export const principal=\"Jerry Ingram\", namespace=\"jai-receipt-v1\";\nexport function decisionOf(x){return x;}\nexport function signerFingerprint(x){return x;}\nexport function checkDryRunPlan(){console.log(\"plan-checked\");}\nexport function prepareApproval(x){return {lane_coordinate:x.lane,choice:x.decision,fixtureClock:x.clock?.fixture??false};}\nexport function digestBytes(x){return Buffer.from(x);}\nexport function attachSignature(e){return {...e,signed:true};}\nexport function signedDispatchPacket(){return {packet_id:\"fixture-packet\"};}",
  "spool": "export class LocalSpool{inspect(){console.log(\"spool-inspected\");} enqueue(name,packet,ctx){if(name!==\"fixture\"||packet.packet_id!==\"fixture-packet\"||ctx.currentBaseSha!==\"a\".repeat(40))throw Error(\"Bad packet\");console.log(\"enqueued\");}}",
  "append": "export async function appendReceipt(data,writer){\nif(data.event.signed!==true||writer.role!==\"control-thread\"||process.env.GIT_B3_CANARY)throw Error(\"Bad fixture append\");\nconsole.log(\"seat-appended\");\nreturn {appended:process.env.JAI_B3_FIXTURE!==\"replay\",head:\"a\".repeat(40)};\n}",
  "validator": "export function receiptHash(){return \"a\".repeat(64);}\nexport function readWriterRegistryAt(){return new Map([[\"Jerry Ingram\",{signer_fingerprints:process.env.JAI_B3_FIXTURE===\"unregistered\"?[]:[\"fixture-fingerprint\"]}]]);}\nexport function registryWriterContext(){return {role:\"control-thread\"};}",
  "ssh": "import {writeFileSync} from \"node:fs\";\nexport function spawnSync(binary,args,options){\nif(binary!==\"ssh-keygen\"||args.join(\"|\").indexOf(\"-Y|sign|-n|jai-receipt-v1|-f|\")!==0||options.stdio!==\"inherit\")throw Error(\"Bad OpenSSH invocation\");\nif(process.env.JAI_B3_FIXTURE===\"sign-fails\")return {status:2};\nwriteFileSync(args.at(-1)+\".sig\",\"signed\\n\");console.log(\"signed\");return {status:0};\n}",
  "prompt": "export function createInterface(){return {question:async prompt=>process.env.JAI_B3_FIXTURE===\"cancel\"?\"\":prompt.slice(5,-10),close(){}};}"
};
  const urls = Object.fromEntries(Object.entries(hookSources).map(([name, code]) => [name, "data:text/javascript," + encodeURIComponent(code)]));
  const tsImport = 'const urls=' + JSON.stringify(urls) + ';export async function tsImport(name){if(name.includes("repository.ts"))return {...await import(urls.repo),appendApproval:(await import(urls.append)).appendReceipt};return import(urls[name.includes("approval.ts")?"approval":name.includes("spool.ts")?"spool":"append"]);}';
  urls.ts = "data:text/javascript," + encodeURIComponent(tsImport);
  const hook = 'const modules=' + JSON.stringify(urls) + ';' + "export async function resolve(specifier,ctx,next) {\n if(!ctx.parentURL?.endsWith(\"/portal/scripts/jai-gate.mjs\"))return next(specifier,ctx);\n const id={\"tsx/esm/api\":\"ts\",\"./validate-package-format-2.mjs\":\"validator\",\"node:readline/promises\":\"prompt\",\"node:child_process\":\"ssh\"}[specifier];\n return id ? {url:modules[id],shortCircuit:true}:next(specifier,ctx);\n}";
  writeFileSync(join(dir, "fixture-hooks.mjs"), hook);
  writeFileSync(join(dir, "fixture-entry.mjs"), "import {register} from \"node:module\";\nfor(const stream of [process.stdin,process.stdout,process.stderr])\n  Object.defineProperty(stream,\"isTTY\",{value:process.env.JAI_B3_FIXTURE!==\"not-tty\",configurable:true});\nregister(new URL(\"./fixture-hooks.mjs\",import.meta.url));");
  const repo = join(dir, "proposal.git"), keys = join(dir, "keys"), spool = join(dir, "spool");
  const fixed = ["--repository", repo, "--branch", "proposal", "--base", base, "--head", base,
    "--key", join(keys, "operator"), "--fingerprint", "fixture-fingerprint", "--evidence", "docs/fixture.json"];
  function set(key: string, val: string) {
    return fixed.map((item, i) => fixed[i - 1] === key ? val : item);
  }
  function run(args: string[], scenario = "") {
    return spawnSync(process.execPath, ["--import", pathToFileURL(join(dir, "fixture-entry.mjs")).href, cli, ...args], {
      cwd: root, env: { ...process.env, JAI_B3_FIXTURE: scenario, GIT_B3_CANARY: "test-only" },
      encoding: "utf8", stdio: "pipe", windowsHide: true, timeout: 10_000,
    });
  }
  function reject(args: string[], pattern: RegExp, scenario = "") {
    const result = run(args, scenario);
    assert.equal(result.status, 1, result.stderr || String(result.error));
    assert.match(result.stderr, pattern);
    return result.stdout;
  }
  const verify = run(["B3", "HOLD", ...fixed, "--clock-file", join(dir, "clock")]);
  assert.equal(verify.status, 0, verify.stderr || String(verify.error));
  assert.match(verify.stdout, /clock-read/);
  assert.match(verify.stdout, /signed[\s\S]*seat-appended/);
  assert.match(verify.stdout, /"attested_payload_hash"/);
  const parentKey = run(["B3", "HOLD", ...set("--key", dir)]);
  assert.equal(parentKey.status, 0, parentKey.stderr || String(parentKey.error));
  if (process.platform === "win32") {
    const drive = repo.toUpperCase().startsWith("Z:") || root.toUpperCase().startsWith("Z:") ? "Y:" : "Z:";
    const otherDrive = run(["B3", "HOLD", ...set("--key", drive + "/fixture-key")]);
    assert.equal(otherDrive.status, 0, otherDrive.stderr || String(otherDrive.error));
  }
  const positivePlan = run(["C1", "APPROVE", ...fixed, "--plan", "docs/plan.json", "--spool-root", spool, "--mailbox", "fixture"]);
  assert.equal(positivePlan.status, 0, positivePlan.stderr || String(positivePlan.error));
  assert.match(positivePlan.stdout, /plan-checked[\s\S]*spool-inspected[\s\S]*seat-appended[\s\S]*enqueued/);
  assert.doesNotMatch(reject(["B3", "APPROVE", ...fixed], /cancelled/, "cancel"), /^signed$/m);
  assert.doesNotMatch(reject(["B3", "APPROVE", ...fixed], /OpenSSH signing failed/, "sign-fails"), /seat-appended/);
  assert.match(reject(["B3", "APPROVE", ...fixed], /replay refused/, "replay"), /seat-appended/);
  reject(["B3", "APPROVE", ...fixed], /fingerprint is absent/, "unregistered");
  reject(["B3", "APPROVE", ...fixed], /interactive terminal/, "not-tty");
  reject(["B3", ...fixed], /Expected jai-gate/);
  reject(["B3", "APPROVE", ...fixed.slice(2)], /Missing --repository/);
  reject(["B3", "APPROVE", ...set("--key", "relative")], /absolute key path/);
  reject(["B3", "APPROVE", ...set("--key", "//fixture/key")], /absolute key path/);
  for (const location of [join(repo, "key"), join(root, "key")])
    reject(["B3", "APPROVE", ...set("--key", location)], /outside the repository and spool/);
  reject(["C1", "APPROVE", ...set("--key", join(spool, "key")), "--plan", "docs/plan.json", "--spool-root", spool, "--mailbox", "fixture"], /outside the repository and spool/);
  reject(["B3", "APPROVE", ...fixed, "--plan", "docs/plan.json"], /C1 APPROVE/);
  reject(["C1", "HOLD", ...fixed, "--plan", "docs/plan.json"], /C1 APPROVE/);
  reject(["B3", "APPROVE", ...fixed, "--spool-root", spool], /Spool options require/);
  reject(["B3", "APPROVE", ...fixed, "--mailbox", "fixture"], /Spool options require/);
});

test("B3 terminal rejects B4 APPROVE at the reviewed base before signing or moving refs", t => {
  const dir = fixture(t);
  const bare = join(dir, "b4.git");
  const reviewed = "e60afa19323652a54537d6b754ced520a277bcfc";
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  git(dir, "clone", "--bare", "--shared", "--quiet", root, bare);
  git(bare, "update-ref", "refs/heads/main", reviewed);
  git(bare, "branch", "b4-proposal", reviewed);
  const fingerprint = readWriterRegistryAt(bare, reviewed).get("Jerry Ingram").signer_fingerprints[0];
  const preload = join(dir, "terminal.mjs");
  writeFileSync(preload, "for(const stream of [process.stdin,process.stdout,process.stderr]) Object.defineProperty(stream,'isTTY',{value:true});");
  const attempt = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, join(root, "portal/scripts/jai-gate.mjs"),
    "B4", "APPROVE", "--repository", bare, "--branch", "b4-proposal", "--base", reviewed, "--head", reviewed,
    "--key", join(dir, "deliberately-absent"), "--fingerprint", fingerprint, "--evidence",
    "docs/reference/q4m12y26-p3-program-scoping-decision-v0.md"],
  { cwd: root, encoding: "utf8", stdio: "pipe", windowsHide: true, timeout: 25_000 });
  assert.equal(attempt.status, 1, attempt.stderr || String(attempt.error));
  assert.match(attempt.stderr, /APPROVE requires a Builder 004 for B4/);
  assert.equal(attempt.stdout, "");
  assert.equal(git(bare, "rev-parse", "main"), reviewed);
  assert.equal(git(bare, "rev-parse", "b4-proposal"), reviewed);
});
