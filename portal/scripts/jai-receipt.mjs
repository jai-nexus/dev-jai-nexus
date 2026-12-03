#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { receiptHash, registryWriterContext, readWriterRegistryAt } from "./validate-package-format-2.mjs";

function readEvent(filename) {
  if (!filename) throw new Error("A receipt JSON file is required");
  const event = JSON.parse(readFileSync(filename, "utf8"));
  if (!event || typeof event !== "object" || Array.isArray(event)) throw new Error("Expected a receipt object");
  return event;
}

async function main(args) {
  if (args[0] === "hash" && args.length === 2) {
    const { human_attestation: omitted, ...event } = readEvent(args[1]);
    console.log(receiptHash(event));
    return;
  }
  if (args[0] !== "append" || args.length !== 9)
    throw new Error("Usage: jai-receipt hash <event.json> | append <bare-repo> <branch> <base-sha> <head-sha> <builder|verifier> <principal> <actor> <event.json>");
  const [, repository, branch, expectedBaseSha, expectedHeadSha, role, principal, actor, filename] = args;
  if (role !== "builder" && role !== "verifier") throw new Error("Seat CLI permits only builder and verifier receipts");
  const event = readEvent(filename);
  if (event.writer_role !== role) throw new Error("Receipt writer role does not match the requested seat");
  const registry = readWriterRegistryAt(repository, expectedBaseSha);
  const context = registryWriterContext(registry, role, principal, actor);
  const { tsImport } = await import("tsx/esm/api");
  const { appendReceipt } = await tsImport("../src/lib/controlPlane/receiptLedger/receiptLedger.ts", import.meta.url);
  const result = await appendReceipt({ repository, branch, expectedBaseSha, expectedHeadSha, event }, context);
  console.log(JSON.stringify(result));
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error("[jai-receipt] " + error.message);
  process.exitCode = 1;
}
