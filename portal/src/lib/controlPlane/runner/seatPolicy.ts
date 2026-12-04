import { isAbsolute } from "node:path";

type Environment = Readonly<Record<string, string | undefined>>;
export type Seat = "builder" | "verifier";

const metered = /(?:^|_)(?:API_?KEY|ACCESS_?KEY|API_?TOKEN)(?:$|_)/i;
const confidentialProvider = /^(?:OPENAI|ANTHROPIC|AZURE_OPENAI|GOOGLE|GEMINI|COHERE|MISTRAL|XAI|GROQ|AWS)_(?:TOKEN|SECRET|CREDENTIALS|PASSWORD|BEARER_TOKEN)$/i;
const digest = /^[a-f0-9]{64}(?![\s\S])/;
const commit = /^[a-f0-9]{40}(?![\s\S])/;

export function mockSeatEnvironment(parent: Environment, isolatedHome: string): NodeJS.ProcessEnv {
  if (!isAbsolute(isolatedHome)) throw new Error("Expected an absolute fixture HOME");
  for (const [key, value] of Object.entries(parent)) {
    if (value !== undefined && value.length > 0 && (metered.test(key) || confidentialProvider.test(key))) {
      throw new Error("Provider credentials present in the parent environment");
    }
  }
  return {
    NODE_ENV: "test",
    HOME: isolatedHome,
    USERPROFILE: isolatedHome,
    XDG_CONFIG_HOME: isolatedHome,
    ...(process.platform === "win32" && parent.SystemRoot ? { SystemRoot: parent.SystemRoot } : {}),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    GIT_ALLOW_PROTOCOL: "file",
    GIT_NO_LAZY_FETCH: "1",
    JAI_LAYER2_AUTHORIZED_API_SPEND_USD: "0.00",
  };
}

export interface MockSeatOutput {
  seat: Seat;
  verdict: "DELIVERED" | "VERIFIED";
  head: string;
  evidenceSha256: string;
}

export function readMockSeatOutput(value: unknown, seat: Seat, expectedHead: string): MockSeatOutput {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Malformed mock seat output");
  const output = value as Record<string, unknown>;
  const keys = ["seat", "verdict", "head", "evidenceSha256"];
  if (Object.keys(output).length !== keys.length || !keys.every(key => Object.hasOwn(output, key))) {
    throw new Error("Unexpected mock seat output fields");
  }
  const verdict = seat === "builder" ? "DELIVERED" : "VERIFIED";
  if (output.seat !== seat || output.verdict !== verdict || typeof output.head !== "string" ||
      !commit.test(output.head) || output.head !== expectedHead ||
      typeof output.evidenceSha256 !== "string" || !digest.test(output.evidenceSha256)) {
    throw new Error("Unbound mock seat output");
  }
  return { seat, verdict, head: output.head, evidenceSha256: output.evidenceSha256 };
}
