#!/usr/bin/env node
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import { tsImport } from "tsx/esm/api";

const commands = new Map([
  ["init", ["mailbox"]], ["halt", []], ["inspect", ["mailbox", "journal-head"]],
  ["enqueue", ["mailbox", "base", "reply-to", "recipient", "packet"]],
  ["claim", ["mailbox", "base", "reply-to", "recipient"]],
  ["decide", ["mailbox", "id"]],
  ["receipt", ["mailbox", "id", "repository", "branch", "base", "head", "role", "principal", "actor", "file"]],
]);

async function main([command, ...args]) {
  const fields = commands.get(command);
  if (!fields) throw new Error("Expected init, halt, inspect, enqueue, claim, decide, or receipt");
  const options = Object.fromEntries(["root", "mode", ...fields].map(key => [key, { type: "string" }]));
  const { values } = parseArgs({ args, options });
  const get = key => {
    const value = values[key];
    if (!value) throw new Error("Missing --" + key);
    return value;
  };
  const { LocalSpool } = await tsImport("../../src/lib/controlPlane/spool/spool.ts", import.meta.url);
  const spool = new LocalSpool(values.root ?? join(homedir(), ".jai-spool"), { mode: values.mode });
  if (command === "halt") {
    await spool.halt();
    return { halted: true };
  }
  const name = get("mailbox");
  const context = () => ({ currentBaseSha: get("base"), replyTo: values["reply-to"], attestedRecipient: values.recipient });
  switch (command) {
    case "init": await spool.init(name); return { initialized: true };
    case "inspect": return spool.inspect(name, values["journal-head"] === "none" ? null : values["journal-head"]);
    case "enqueue": return spool.enqueue(name, JSON.parse(readFileSync(get("packet"), "utf8")), context());
    case "claim": return spool.claim(name, context());
    case "decide": return spool.decide(name, get("id"));
    case "receipt": return spool.emitReceipt(name, {
      packetId: get("id"), repository: get("repository"), branch: get("branch"), base: get("base"),
      head: get("head"), role: get("role"), principal: get("principal"), actor: get("actor"), filename: get("file"),
    });
    default: throw new Error("Unknown command");
  }
}

try {
  console.log(JSON.stringify(await main(process.argv.slice(2))));
} catch (error) {
  console.error("[jai-spool] " + error.message);
  process.exitCode = 1;
}
