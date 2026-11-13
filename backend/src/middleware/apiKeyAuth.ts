import type { FastifyRequest } from "fastify";
import type { DB } from "../db/postgres.js";
import { unauthorized } from "../errors.js";
import { hashToken, type UserRow } from "../services/authService.js";
import { isApiKeyToken, resolveApiKey, type ApiKeyRow } from "../services/apiKeyService.js";

/**
 * Personal API key authentication (Phase 6.16), for the MCP endpoint only. The REST API never
 * accepts a key (`registerAuth` refuses one on any /api route), and a key never sets a session
 * cookie: each call carries `Authorization: Bearer psk_...` and is checked afresh.
 */

/** The bearer credential on a request, or null. */
export function bearerToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1]! : null;
}

/**
 * The user and key an MCP call signs in as. Throws 401 for a missing, unknown, revoked or
 * expired key, or one whose user is deactivated. The user row is read on every call.
 */
export async function authenticateApiKey(req: FastifyRequest, db: DB): Promise<{ user: UserRow; key: ApiKeyRow }> {
  const token = bearerToken(req);
  if (!token || !isApiKeyToken(token)) throw unauthorized("Missing API key: send Authorization: Bearer psk_...");
  const resolved = await resolveApiKey(db, token);
  if (!resolved) throw unauthorized("Invalid, expired or revoked API key");
  return resolved;
}

/** Calls each key may make per minute on the MCP endpoint. */
export const API_KEY_RATE_LIMIT_PER_MINUTE = 120;

/**
 * The rate-limit bucket of a request: one per key (by the token's hash, so no database read is
 * needed before the limit is checked), or the client address when no key is sent.
 */
export function apiKeyRateLimitKey(req: FastifyRequest): string {
  const token = bearerToken(req);
  return token ? `api-key:${hashToken(token)}` : `ip:${req.ip}`;
}

/**
 * Route options for the MCP endpoint's per-key rate limit (`@fastify/rate-limit` is registered
 * with `global: false`): `app.post("/mcp", API_KEY_RATE_LIMIT, handler)`.
 */
export const API_KEY_RATE_LIMIT = {
  config: {
    rateLimit: {
      max: API_KEY_RATE_LIMIT_PER_MINUTE,
      timeWindow: "1 minute",
      keyGenerator: apiKeyRateLimitKey,
    },
  },
};
