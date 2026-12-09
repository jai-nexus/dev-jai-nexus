import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";

export const gridHost = "127.0.0.1";
export const gridPort = 3214;
export const gridAuthority = `${gridHost}:${gridPort}`;
export const gridOrigin = `http://${gridAuthority}`;
export const peerHeader = "x-jai-grid-peer";
export const gridPage = "/operator/grid";
export const gridEndpoint = "/operator/grid/worktree";

type Environment = Readonly<Record<string, string | undefined>>;
type Session = { user?: { email?: string | null; role?: string } } | null;
type Endpoint = "page" | "operation";

export function localDevelopment(env: Environment) {
  return env.NODE_ENV === "development" && env.VERCEL !== "1" && env.JAI_LOCAL_DEV_ONLY === "1";
}

export function localAuthConfigured(env: Environment) {
  const secret = env.NEXTAUTH_SECRET;
  return typeof secret === "string" && Boolean(secret.trim()) && env.NEXTAUTH_URL === gridOrigin;
}

export function controlThreadEmail(env: Environment) {
  const email = env.JAI_GRID_CONTROL_THREAD_EMAIL;
  return typeof email === "string" && /^[^\s@]+@[^\s@]+(?![\s\S])/u.test(email) ? email.toLowerCase() : undefined;
}

export function acceptsLocalSocket(address: string | undefined, host: string | undefined, hasProxyHeaders: boolean) {
  return address === gridHost && host === gridAuthority && !hasProxyHeaders;
}

export function socketProof(secret: string, endpoint: Endpoint) {
  return createHmac("sha256", secret).update(endpoint).digest("hex");
}

export function attestLocalRequest(request: Pick<IncomingMessage, "headers" | "socket" | "url" | "method">, secret: string) {
  delete request.headers[peerHeader];
  const hasProxyHeaders = Object.keys(request.headers).some(name => name === "forwarded" || name.startsWith("x-forwarded-"));
  if (!acceptsLocalSocket(request.socket.remoteAddress, request.headers.host, hasProxyHeaders)) return false;

  const path = request.url?.split("?", 1)[0];
  if (request.method === "GET" && path === gridPage) request.headers[peerHeader] = socketProof(secret, "page");
  if (request.method === "POST" && path === gridEndpoint) request.headers[peerHeader] = socketProof(secret, "operation");
  return true;
}

export async function gridAccess(
  env: Environment,
  headers: Pick<Headers, "get">,
  endpoint: Endpoint,
  session: () => Promise<Session>,
): Promise<200 | 401 | 403 | 404> {
  const secret = env.JAI_GRID_PEER_SECRET;
  if (typeof secret !== "string" || !/^[a-f0-9]{64}(?![\s\S])/u.test(secret)) return 404;
  const email = controlThreadEmail(env);
  const proof = headers.get(peerHeader) ?? "";
  if (!localDevelopment(env) || !localAuthConfigured(env) || !email ||
      !/^[a-f0-9]+$/u.test(proof)) {
    return 404;
  }
  const expected = socketProof(secret, endpoint);
  if (Buffer.byteLength(proof, "utf8") !== Buffer.byteLength(expected, "utf8") ||
      !timingSafeEqual(Buffer.from(proof, "utf8"), Buffer.from(expected, "utf8"))) {
    return 404;
  }

  const origin = headers.get("origin");
  if (origin !== gridOrigin && (origin !== null || endpoint === "operation")) return 403;

  const user = (await session())?.user;
  if (!user) return 401;
  if ((user.role !== "ADMIN" && user.role !== "OPERATOR") || user.email?.toLowerCase() !== email) return 403;
  return 200;
}
