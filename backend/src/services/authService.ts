import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { resolveNotificationSettings, type SystemRole, type ThemePreference, type MeDTO, type UserDTO } from "@powerscape/shared";
import { nowISO, transaction, type DB } from "../db/postgres.js";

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
  is_active: boolean;
  avatar_url: string | null;
  theme_preference: ThemePreference;
  accent_color: string;
  notification_settings: unknown;
  email_notifications: boolean;
  created_at: string;
}

export function toUserDTO(row: UserRow): UserDTO {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    systemRole: row.system_role,
    isActive: row.is_active,
    avatarUrl: row.avatar_url,
    themePreference: row.theme_preference,
    accentColor: row.accent_color,
    hasPassword: row.password_hash !== null,
    notificationSettings: resolveNotificationSettings(row.notification_settings),
    emailNotifications: row.email_notifications,
  };
}

/** The signed-in user's own account, plus whether the workspace can email them at all. */
export function toMeDTO(row: UserRow, mailConfigured: boolean): MeDTO {
  return { ...toUserDTO(row), mailConfigured };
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

export async function createSession(db: DB, userId: number): Promise<string> {
  const token = newToken();
  const now = Date.now();
  await db`
    INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at)
    VALUES (${hashToken(token)}, ${userId}, ${new Date(now).toISOString()}, ${new Date(now).toISOString()},
            ${new Date(now + SESSION_SLIDING_MS).toISOString()})`;
  return token;
}

interface SessionRow {
  id: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
}

/** Returns the active user for a session token, refreshing the sliding expiry. */
export async function resolveSession(db: DB, token: string): Promise<UserRow | null> {
  const id = hashToken(token);
  const [row] = await db<(SessionRow & { user_id: number })[]>`
    SELECT s.id, s.created_at, s.last_seen_at, s.expires_at, u.id AS user_id
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.id = ${id} AND u.is_active`;
  if (!row) return null;

  const now = Date.now();
  const absoluteExpiry = Date.parse(row.created_at) + SESSION_ABSOLUTE_MS;
  if (Date.parse(row.expires_at) <= now || absoluteExpiry <= now) {
    await db`DELETE FROM sessions WHERE id = ${id}`;
    return null;
  }
  if (now - Date.parse(row.last_seen_at) > SESSION_TOUCH_INTERVAL_MS) {
    const expiresAt = Math.min(now + SESSION_SLIDING_MS, absoluteExpiry);
    await db`
      UPDATE sessions SET last_seen_at = ${new Date(now).toISOString()}, expires_at = ${new Date(expiresAt).toISOString()}
      WHERE id = ${id}`;
  }
  const [user] = await db<UserRow[]>`SELECT * FROM users WHERE id = ${row.user_id}`;
  return user!;
}

export async function deleteSession(db: DB, token: string): Promise<void> {
  await db`DELETE FROM sessions WHERE id = ${hashToken(token)}`;
}

export async function deleteUserSessions(db: DB, userId: number): Promise<void> {
  await db`DELETE FROM sessions WHERE user_id = ${userId}`;
}

export async function purgeExpiredSessions(db: DB): Promise<void> {
  await db`DELETE FROM sessions WHERE expires_at <= ${nowISO()}`;
  await db`DELETE FROM password_resets WHERE expires_at <= ${nowISO()} OR used_at IS NOT NULL`;
}

// ---- Password resets ----

/** How long a reset link stays open. */
export const PASSWORD_RESET_TTL_MS = 60 * 60_000;

export interface PasswordResetRow {
  id: number;
  token_hash: string;
  user_id: number;
  created_at: string;
  expires_at: string;
  used_at: string | null;
}

/**
 * Opens a reset link for a user and returns its raw token. Any still-open link of theirs is
 * deleted first, so asking again invalidates the earlier one; the token is kept only as a hash.
 */
export async function createPasswordReset(db: DB, userId: number): Promise<string> {
  const token = newToken();
  await transaction(db, async (tx) => {
    await tx`DELETE FROM password_resets WHERE user_id = ${userId} AND used_at IS NULL`;
    await tx`
      INSERT INTO password_resets (token_hash, user_id, expires_at)
      VALUES (${hashToken(token)}, ${userId}, ${new Date(Date.now() + PASSWORD_RESET_TTL_MS).toISOString()})`;
  });
  return token;
}

/**
 * Redeems a raw reset token: finds an open, unexpired row and marks it used, atomically, so a
 * token can be spent only once even if two requests race. Returns the user id, or null if the
 * token is unknown, already used or expired.
 */
export async function consumePasswordReset(db: DB, token: string): Promise<number | null> {
  const id = hashToken(token);
  return transaction(db, async (tx) => {
    const [row] = await tx<PasswordResetRow[]>`
      SELECT * FROM password_resets
      WHERE token_hash = ${id} AND used_at IS NULL AND expires_at > ${nowISO()}
      FOR UPDATE`;
    if (!row) return null;
    await tx`UPDATE password_resets SET used_at = ${nowISO()} WHERE id = ${row.id}`;
    return row.user_id;
  });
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

export async function createInvitation(
  db: DB,
  email: string,
  systemRole: SystemRole,
  invitedBy: number | null,
): Promise<{ row: InvitationRow; token: string }> {
  const token = newToken();
  const [row] = await db<InvitationRow[]>`
    INSERT INTO invitations (email, token_hash, invited_by, system_role, expires_at)
    VALUES (${email}, ${hashToken(token)}, ${invitedBy}, ${systemRole}, ${new Date(Date.now() + INVITATION_TTL_MS).toISOString()})
    RETURNING *`;
  return { row: row!, token };
}

export async function findPendingInvitation(db: DB, token: string): Promise<InvitationRow | null> {
  const [row] = await db<InvitationRow[]>`
    SELECT * FROM invitations WHERE token_hash = ${hashToken(token)} AND accepted_at IS NULL AND expires_at > ${nowISO()}`;
  return row ?? null;
}

export async function countUsers(db: DB): Promise<number> {
  const [row] = await db<{ n: number }[]>`SELECT COUNT(*) AS n FROM users`;
  return row!.n;
}

/**
 * On a fresh install, creates an admin invitation for INITIAL_ADMIN_EMAIL and returns its
 * token so the server can print the link. Any older unaccepted bootstrap invitation is
 * replaced, because its token can't be recovered from the stored hash.
 */
export async function bootstrapAdminInvitation(db: DB, email: string | null): Promise<string | null> {
  if (!email) return null;
  return transaction(db, async (tx) => {
    if ((await countUsers(tx)) > 0) return null;
    await tx`DELETE FROM invitations WHERE invited_by IS NULL AND accepted_at IS NULL`;
    return (await createInvitation(tx, email, "admin", null)).token;
  });
}
