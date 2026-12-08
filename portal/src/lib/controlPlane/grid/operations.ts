import { fileLimit, GridFault } from "./containedFiles";
import { gridAccess } from "./localAccess";
import { assertWorktree, branch, launchCommand, registration, worktreeFile } from "./worktree";

type SessionReader = Parameters<typeof gridAccess>[3];
const bodyLimit = 6 * fileLimit + 4096;

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

async function input(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type") !== "application/json" || !request.body) {
    throw new GridFault(400, "Send a JSON operation.");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > bodyLimit) {
        await reader.cancel();
        throw new GridFault(413, "Draft exceeds the request size limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size)));
  } catch {
    throw new GridFault(400, "Invalid JSON operation.");
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new GridFault(400, "Expected a JSON operation object.");
  }
  if (Object.values(value).some(field => typeof field === "string" && !field.isWellFormed())) {
    throw new GridFault(400, "Invalid JSON operation.");
  }
  return value as Record<string, unknown>;
}

export async function handleGridOperation(request: Request, env: Readonly<Record<string, string | undefined>>, session: SessionReader) {
  try {
    const access = await gridAccess(env, request.headers, "operation", session);
    if (access !== 200) return json({ error: "Grid worktree access denied." }, access);
    if (request.method !== "POST") return json({ error: "Use POST for Grid operations." }, 405);

    const data = await input(request);
    const fields = Object.keys(data).length;
    if (data.operation === "launch" && fields === 1) {
      const config = registration(env);
      assertWorktree(config.worktree);
      return json({ branch, command: launchCommand });
    }
    if (data.operation === "read" && fields === 2 && typeof data.path === "string") {
      return json(worktreeFile(registration(env), data.path));
    }
    if (data.operation === "save" && fields === 4 && typeof data.path === "string" &&
        typeof data.draft === "string" && typeof data.version === "string" && /^[a-f0-9]{64}(?![\s\S])/u.test(data.version)) {
      return json(worktreeFile(registration(env), data.path, { draft: data.draft, version: data.version }));
    }
    throw new GridFault(400, "Unknown or malformed worktree operation.");
  } catch (error) {
    if (error instanceof GridFault) return json({ error: error.message }, error.status);
    return json({ error: "The registered worktree or file is unavailable." }, 500);
  }
}
