import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "../config.js";
import type { DB } from "../db/postgres.js";
import { forbidden, unauthorized } from "../errors.js";
import { requireSystemAdmin } from "../services/accessService.js";
import { resolveSession, SESSION_ABSOLUTE_MS, type UserRow } from "../services/authService.js";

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

export function registerAuth(app: FastifyInstance, { config, db }: { config: Config; db: DB }): void {
  app.decorateRequest("user", null);
  app.decorateRequest("sessionToken", null);
  const allowedOrigin = new URL(config.publicUrl).origin;

  app.addHook("onRequest", async (req) => {
    // Defence-in-depth against CSRF on top of SameSite=Lax: browsers always send Origin on
    // cross-origin POST/PATCH/DELETE, so reject any that isn't us.
    if (!SAFE_METHODS.has(req.method)) {
      const origin = req.headers.origin;
      if (origin && origin !== allowedOrigin && originHost(origin) !== req.headers.host) {
        throw forbidden("Cross-origin request blocked");
      }
    }
    const token = req.cookies[SESSION_COOKIE];
    if (token) {
      const user = await resolveSession(db, token);
      if (user) {
        req.user = user;
        req.sessionToken = token;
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
