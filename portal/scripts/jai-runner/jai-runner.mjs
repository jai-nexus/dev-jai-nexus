#!/usr/bin/env node
import { parseArgs } from "node:util";
import { tsImport } from "tsx/esm/api";

try {
  const [command, ...args] = process.argv.slice(2);
  if (command !== "mock-pair" && command !== "halt") throw new Error("Expected mock-pair or halt");
  const options = { root: { type: "string" }, ...(command === "mock-pair" ? { "plan-sha256": { type: "string" } } : {}) };
  const { values } = parseArgs({ args, options });
  if (!values.root) throw new Error("Missing --root");
  const { haltRunner, runPinnedPlan } = await tsImport("../../src/lib/controlPlane/runner/runner.ts", import.meta.url);
  if (command === "halt") {
    haltRunner(values.root);
    console.log(JSON.stringify({ halted: true }));
  } else {
    if (!values["plan-sha256"]) throw new Error("Missing --plan-sha256");
    console.log(JSON.stringify(runPinnedPlan(values.root, values["plan-sha256"])));
  }
} catch (error) {
  console.error("[jai-runner] " + error.message);
  process.exitCode = 1;
}
