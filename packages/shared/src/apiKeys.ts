import { z } from "zod";

/**
 * Personal API keys (Phase 6.16): sign an MCP client in as their user, on the MCP endpoint only.
 * Managed on the Profile page (`GET`/`POST /api/auth/me/api-keys`,
 * `DELETE /api/auth/me/api-keys/:id`) from a signed-in session, never with a key.
 */

/** Every key starts with this, so it is easy to recognise (and to refuse on the REST API). */
export const API_KEY_PREFIX = "psk_";
/** Active (not revoked, not expired) keys a user can hold at once. */
export const MAX_API_KEYS = 20;
/** The expiries the create form offers, in days; null never expires. */
export const API_KEY_EXPIRY_DAYS = [30, 90, 365] as const;
export const DEFAULT_API_KEY_EXPIRY_DAYS = 90;

export interface ApiKeyDTO {
  id: number;
  name: string;
  /** The key's first characters ("psk_AbCd1234"), to tell keys apart; the rest is never shown again. */
  prefix: string;
  /** A read-only key gets only the MCP read tools. */
  readOnly: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  /** Null: never expires. */
  expiresAt: string | null;
}

/** The answer to creating a key: the full token, shown once, and where to point the MCP client. */
export interface ApiKeyCreatedDTO {
  key: ApiKeyDTO;
  token: string;
  /** `${PUBLIC_URL}/mcp`. */
  mcpUrl: string;
}

export const createApiKeySchema = z
  .object({
    name: z.string().trim().min(1, "Give the key a name").max(80),
    expiresInDays: z
      .union([z.literal(30), z.literal(90), z.literal(365), z.null()])
      .default(DEFAULT_API_KEY_EXPIRY_DAYS),
    readOnly: z.boolean().default(false),
  })
  .strict();

export type CreateApiKeyInput = z.input<typeof createApiKeySchema>;
