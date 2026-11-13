import { randomBytes } from "node:crypto";
import { API_KEY_PREFIX, createApiKeySchema, MAX_API_KEYS, type ApiKeyDTO, type CreateApiKeyInput } from "@powerscape/shared";
import { single, transaction, type DB } from "../db/postgres.js";
import { conflict, notFound } from "../errors.js";
import { hashToken, type UserRow } from "./authService.js";

/**
 * Personal API keys (Phase 6.16). A key signs an MCP client in as its user, on the MCP endpoint
 * only. The token (`psk_` + 256 random bits, base64url) is returned once on create and stored
 * hashed like a session token; `prefix` (its first characters) is kept to tell keys apart.
 * Revoking sets `revoked_at` and keeps the row, so audit rows can still name the key.
 */

export interface ApiKeyRow {
  id: number;
  user_id: number;
  name: string;
  prefix: string;
  token_hash: string;
  read_only: boolean;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
}

const DAY_MS = 86_400_000;
/** Characters of the token kept as its prefix: "psk_" plus eight of the random part. */
const PREFIX_LENGTH = API_KEY_PREFIX.length + 8;
/** `last_used_at` is written at most this often per key. */
const LAST_USED_INTERVAL_MS = 60_000;

export function toApiKeyDTO(row: ApiKeyRow): ApiKeyDTO {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    readOnly: row.read_only,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    expiresAt: row.expires_at,
  };
}

export function newApiKeyToken(): string {
  return API_KEY_PREFIX + randomBytes(32).toString("base64url");
}

/** Whether a bearer credential looks like a personal API key (so the REST API can refuse it). */
export function isApiKeyToken(token: string): boolean {
  return token.startsWith(API_KEY_PREFIX);
}

/** A user's active keys (not revoked, not expired), newest first. */
export async function listApiKeys(db: DB, userId: number): Promise<ApiKeyDTO[]> {
  const rows = await db<ApiKeyRow[]>`
    SELECT * FROM api_keys
    WHERE user_id = ${userId} AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
    ORDER BY id DESC`;
  return rows.map(toApiKeyDTO);
}

/** Creates a key for `user`; the token is in the result and nowhere else. */
export async function createApiKey(
  db: DB,
  user: UserRow,
  input: CreateApiKeyInput,
): Promise<{ key: ApiKeyDTO; token: string }> {
  const data = createApiKeySchema.parse(input);
  const token = newApiKeyToken();
  const now = Date.now();
  const expiresAt = data.expiresInDays === null ? null : new Date(now + data.expiresInDays * DAY_MS).toISOString();
  const row = await transaction(db, async (tx) => {
    // Locks the user's row, so two creates at once can't both pass the limit.
    await tx`SELECT id FROM users WHERE id = ${user.id} FOR UPDATE`;
    const { active } = await single(tx<{ active: number }[]>`
      SELECT COUNT(*) AS active FROM api_keys
      WHERE user_id = ${user.id} AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`);
    if (active >= MAX_API_KEYS) {
      throw conflict(`You can have at most ${MAX_API_KEYS} API keys. Revoke one you no longer use first.`, undefined, "api_key_limit");
    }
    const [created] = await tx<ApiKeyRow[]>`
      INSERT INTO api_keys (user_id, name, prefix, token_hash, read_only, created_at, expires_at)
      VALUES (${user.id}, ${data.name}, ${token.slice(0, PREFIX_LENGTH)}, ${hashToken(token)}, ${data.readOnly},
              ${new Date(now).toISOString()}, ${expiresAt})
      RETURNING *`;
    return created!;
  });
  return { key: toApiKeyDTO(row), token };
}

/** Revokes one of the user's own keys (404 for anyone else's, or one already revoked). */
export async function revokeApiKey(db: DB, userId: number, keyId: number): Promise<void> {
  const rows = await db`
    UPDATE api_keys SET revoked_at = now()
    WHERE id = ${keyId} AND user_id = ${userId} AND revoked_at IS NULL
    RETURNING id`;
  if (rows.length === 0) throw notFound("API key not found");
}

/** Revokes every active key a user holds (Team, system admin); returns how many. */
export async function revokeAllApiKeys(db: DB, userId: number): Promise<number> {
  const rows = await db`
    UPDATE api_keys SET revoked_at = now()
    WHERE user_id = ${userId} AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
    RETURNING id`;
  return rows.length;
}

/**
 * The user and key a bearer token signs in as, or null for an unknown, revoked or expired key, or
 * one whose user is deactivated. The user is read fresh on every call, so role and status changes
 * apply at once. Touches `last_used_at` at most once a minute.
 */
export async function resolveApiKey(db: DB, token: string): Promise<{ user: UserRow; key: ApiKeyRow } | null> {
  if (!isApiKeyToken(token)) return null;
  const [key] = await db<ApiKeyRow[]>`
    SELECT k.* FROM api_keys k JOIN users u ON u.id = k.user_id
    WHERE k.token_hash = ${hashToken(token)} AND k.revoked_at IS NULL
      AND (k.expires_at IS NULL OR k.expires_at > now()) AND u.is_active`;
  if (!key) return null;
  const [user] = await db<UserRow[]>`SELECT * FROM users WHERE id = ${key.user_id}`;
  if (!user) return null;
  const now = Date.now();
  if (key.last_used_at === null || now - Date.parse(key.last_used_at) > LAST_USED_INTERVAL_MS) {
    const at = new Date(now).toISOString();
    await db`UPDATE api_keys SET last_used_at = ${at} WHERE id = ${key.id}`;
    key.last_used_at = at;
  }
  return { user, key };
}
