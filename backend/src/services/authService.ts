import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { SystemRole, ThemePreference, UserDTO } from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";

const DAY_MS = 86_400_000;
export const SESSION_SLIDING_MS = 7 * DAY_MS;
export const SESSION_ABSOLUTE_MS = 30 * DAY_MS;
const SESSION_TOUCH_INTERVAL_MS = 60_000;
export const INVITATION_TTL_MS = 7 * DAY_MS;

export interface UserRow {
  id: number;
  email: string;
  display_name: string;
  password_hash: string | null;
  system_role: SystemRole;
  is_active: number;
  avatar_url: string | null;
  theme_preference: ThemePreference;
  created_at: string;
}

export function toUserDTO(row: UserRow): UserDTO {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    systemRole: row.system_role,
    isActive: row.is_active === 1,
    avatarUrl: row.avatar_url,
    themePreference: row.theme_preference,
  };
}

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// ---- Passwords ----

// A short list of the most common passwords that satisfy the length rule; extend as needed.
const COMMON_PASSWORDS = new Set([
  "123456789012",
  "1234567890123",
  "12345678901234",
  "password1234",
  "password12345",
  "password123456",
  "passwordpassword",
  "qwertyuiopas",
  "qwertyuiop123",
  "qwerty123456",
  "iloveyou1234",
  "administrator",
  "letmein12345",
  "welcome12345",
  "changeme1234",
  "powerscape123",
  "aaaaaaaaaaaa",
  "abcdefghijkl",
  "abc123abc123",
  "111111111111",
  "000000000000",
]);

export function isCommonPassword(password: string): boolean {
  const p = password.toLowerCase();
  return COMMON_PASSWORDS.has(p) || /^(.)\1+$/.test(p);
}

export function hashPassword(password: string, cost: number): Promise<string> {
  return bcrypt.hash(password, cost);
}

// Compared against when the email doesn't exist, so response time doesn't reveal it.
let dummyHash: string | undefined;

export async function verifyPassword(password: string, hash: string | null, cost: number): Promise<boolean> {
  if (!hash) {
    dummyHash ??= await bcrypt.hash("timing-equaliser", cost);
    await bcrypt.compare(password, dummyHash);
    return false;
  }
  return bcrypt.compare(password, hash);
}

// ---- Sessions ----

export function createSession(db: DB, userId: number): string {
  const token = newToken();
  const now = Date.now();
  db.prepare(
    "INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?)",
  ).run(hashToken(token), userId, new Date(now).toISOString(), new Date(now).toISOString(), new Date(now + SESSION_SLIDING_MS).toISOString());
  return token;
}

interface SessionRow {
  id: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
}

/** Returns the active user for a session token, refreshing the sliding expiry. */
export function resolveSession(db: DB, token: string): UserRow | null {
  const id = hashToken(token);
  const row = db
    .prepare(
      `SELECT s.id, s.created_at, s.last_seen_at, s.expires_at, u.id AS user_id
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ? AND u.is_active = 1`,
    )
    .get(id) as (SessionRow & { user_id: number }) | undefined;
  if (!row) return null;

  const now = Date.now();
  const absoluteExpiry = Date.parse(row.created_at) + SESSION_ABSOLUTE_MS;
  if (Date.parse(row.expires_at) <= now || absoluteExpiry <= now) {
    db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
    return null;
  }
  if (now - Date.parse(row.last_seen_at) > SESSION_TOUCH_INTERVAL_MS) {
    const expiresAt = Math.min(now + SESSION_SLIDING_MS, absoluteExpiry);
    db.prepare("UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?").run(
      new Date(now).toISOString(),
      new Date(expiresAt).toISOString(),
      id,
    );
  }
  return db.prepare("SELECT * FROM users WHERE id = ?").get(row.user_id) as UserRow;
}

export function deleteSession(db: DB, token: string): void {
  db.prepare("DELETE FROM sessions WHERE id = ?").run(hashToken(token));
}

export function deleteUserSessions(db: DB, userId: number): void {
  db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

export function purgeExpiredSessions(db: DB): void {
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(nowISO());
}

// ---- Invitations ----

export interface InvitationRow {
  id: number;
  email: string;
  token_hash: string;
  invited_by: number | null;
  system_role: SystemRole;
  expires_at: string;
  accepted_at: string | null;
  created_at: string;
}

export function createInvitation(
  db: DB,
  email: string,
  systemRole: SystemRole,
  invitedBy: number | null,
): { row: InvitationRow; token: string } {
  const token = newToken();
  const result = db
    .prepare("INSERT INTO invitations (email, token_hash, invited_by, system_role, expires_at) VALUES (?, ?, ?, ?, ?)")
    .run(email, hashToken(token), invitedBy, systemRole, new Date(Date.now() + INVITATION_TTL_MS).toISOString());
  const row = db.prepare("SELECT * FROM invitations WHERE id = ?").get(result.lastInsertRowid) as InvitationRow;
  return { row, token };
}

export function findPendingInvitation(db: DB, token: string): InvitationRow | null {
  const row = db
    .prepare("SELECT * FROM invitations WHERE token_hash = ? AND accepted_at IS NULL AND expires_at > ?")
    .get(hashToken(token), nowISO()) as InvitationRow | undefined;
  return row ?? null;
}

/**
 * On a fresh install, creates an admin invitation for INITIAL_ADMIN_EMAIL and returns its
 * token so the server can print the link. Any older unaccepted bootstrap invitation is
 * replaced, because its token can't be recovered from the stored hash.
 */
export function bootstrapAdminInvitation(db: DB, email: string | null): string | null {
  if (!email) return null;
  const userCount = db.prepare("SELECT COUNT(*) FROM users").pluck().get() as number;
  if (userCount > 0) return null;
  return db.transaction(() => {
    db.prepare("DELETE FROM invitations WHERE invited_by IS NULL AND accepted_at IS NULL").run();
    return createInvitation(db, email, "admin", null).token;
  })();
}
