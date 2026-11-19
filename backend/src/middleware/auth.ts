import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "../config.js";
import type { DB } from "../db/postgres.js";
import { forbidden, unauthorized } from "../errors.js";
import { requireSystemAdmin } from "../services/accessService.js";
import { resolveSession, SESSION_ABSOLUTE_MS, type UserRow } from "../services/authService.js";
import { isApiKeyToken } from "../services/apiKeyService.js";
import { CLIENT_ID_HEADER, parseClientId, runInRequestScope, setClientId, setViewer } from "../services/requestContext.js";
import { bearerToken } from "./apiKeyAuth.js";

declare module "fastify" {
  interface FastifyRequest {
    user: UserRow | null;
    sessionToken: string | null;
  }
}

export const SESSION_COOKIE = "ps_session";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function originHost(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null; // e.g. "null" from sandboxed frames
  }
}

/** A request to the MCP endpoint (`POST /mcp`, and the 405s for its other methods). */
function isMcpRequest(req: FastifyRequest): boolean {
  const path = req.url.split("?")[0];
  return path === "/mcp" || path === "/mcp/";
}

export function registerAuth(app: FastifyInstance, { config, db }: { config: Config; db: DB }): void {
  app.decorateRequest("user", null);
  app.decorateRequest("sessionToken", null);
  const allowedOrigin = new URL(config.publicUrl).origin;

  // Each request runs in its own scope, so services can read who it is for (`currentViewerId`).
  // Registered first, and calling `done` inside the scope, so every later hook and the handler see it.
  app.addHook("onRequest", (_req, _reply, done) => runInRequestScope(done));

  app.addHook("onRequest", async (req) => {
    // Defence-in-depth against CSRF on top of SameSite=Lax: browsers always send Origin on
    // cross-origin POST/PATCH/DELETE, so reject any that isn't us.
    if (!SAFE_METHODS.has(req.method)) {
      const origin = req.headers.origin;
      if (origin && origin !== allowedOrigin && originHost(origin) !== req.headers.host) {
        throw forbidden("Cross-origin request blocked");
      }
    }
    // Personal API keys work on the MCP endpoint only. The REST API authenticates by
    // the session cookie alone, and a request presenting a key is refused outright, so a key can
    // never reach it, nor manage keys.
    if (req.url.startsWith("/api/")) {
      const bearer = bearerToken(req);
      if (bearer && isApiKeyToken(bearer)) throw unauthorized("API keys can only be used on the MCP endpoint");
    }
    // The MCP endpoint signs in with a personal API key alone: a browser's session
    // cookie is never read there, so it can't stand in for a key.
    if (isMcpRequest(req)) return;
    const token = req.cookies[SESSION_COOKIE];
    if (token) {
      const user = await resolveSession(db, token);
      if (user) {
        req.user = user;
        req.sessionToken = token;
        setViewer(user.id);
        setClientId(parseClientId(req.headers[CLIENT_ID_HEADER]));
      }
    }
  });
}

export function setSessionCookie(reply: FastifyReply, config: Config, token: string): void {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.publicUrl.startsWith("https:"),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_ABSOLUTE_MS / 1000,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

export function requireUser(req: FastifyRequest): UserRow {
  if (!req.user) throw unauthorized();
  return req.user;
}

export function requireAdmin(req: FastifyRequest): UserRow {
  const user = requireUser(req);
  requireSystemAdmin(user);
  return user;
}
