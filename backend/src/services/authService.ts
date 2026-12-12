import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { SystemRole, ThemePreference, UserDTO } from "@powerscape/shared";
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
  background_key: string | null;
  background_enabled: boolean;
  theme_preference: ThemePreference;
  accent_color: string;
  notification_settings: unknown;
  experimental_features: boolean;
  current_workspace_id: number | null;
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
    currentWorkspaceId: row.current_workspace_id ?? null,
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
  await db`DELETE FROM email_changes WHERE expires_at <= ${nowISO()} OR used_at IS NOT NULL`;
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

/** An invitation's grants, resolved with names for display. */
export interface InvitationGrants {
  workspaces: { workspaceId: number; workspaceName: string; role: "admin" | "member" }[];
  projects: { projectId: number; projectName: string; role: "viewer" | "editor" | "admin" }[];
}

/** Stores the workspaces and projects an invitation grants; called inside the creating transaction. */
export async function setInvitationGrants(
  db: DB,
  invitationId: number,
  grants: { workspaces: { workspaceId: number; role: "admin" | "member" }[]; projects: { projectId: number; role: "viewer" | "editor" | "admin" }[] },
): Promise<void> {
  for (const g of grants.workspaces) {
    await db`INSERT INTO invitation_workspaces (invitation_id, workspace_id, role) VALUES (${invitationId}, ${g.workspaceId}, ${g.role})`;
  }
  for (const g of grants.projects) {
    await db`INSERT INTO invitation_projects (invitation_id, project_id, role) VALUES (${invitationId}, ${g.projectId}, ${g.role})`;
  }
}

/** Reads an invitation's grants back, with the workspace and project names for display. */
export async function loadInvitationGrants(db: DB, invitationId: number): Promise<InvitationGrants> {
  const workspaces = await db<{ workspace_id: number; workspace_name: string; role: "admin" | "member" }[]>`
    SELECT iw.workspace_id, w.name AS workspace_name, iw.role
    FROM invitation_workspaces iw JOIN workspaces w ON w.id = iw.workspace_id
    WHERE iw.invitation_id = ${invitationId} ORDER BY w.name, w.id`;
  const projects = await db<{ project_id: number; project_name: string; role: "viewer" | "editor" | "admin" }[]>`
    SELECT ip.project_id, p.name AS project_name, ip.role
    FROM invitation_projects ip JOIN projects p ON p.id = ip.project_id
    WHERE ip.invitation_id = ${invitationId} ORDER BY p.name, p.id`;
  return {
    workspaces: workspaces.map((r) => ({ workspaceId: r.workspace_id, workspaceName: r.workspace_name, role: r.role })),
    projects: projects.map((r) => ({ projectId: r.project_id, projectName: r.project_name, role: r.role })),
  };
}

/**
 * Gives a user the memberships an invitation granted: the workspace memberships (never lowering
 * an existing role) and the project memberships (never lowering an existing role). A brand-new
 * account starts in the first granted workspace.
 */
export async function applyInvitationGrants(db: DB, invitationId: number, userId: number): Promise<void> {
  const workspaceGrants = await db<{ workspace_id: number; role: "admin" | "member" }[]>`
    SELECT workspace_id, role FROM invitation_workspaces WHERE invitation_id = ${invitationId}`;
  for (const g of workspaceGrants) {
    await db`
      INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${g.workspace_id}, ${userId}, ${g.role})
      ON CONFLICT (workspace_id, user_id) DO UPDATE
        SET role = CASE WHEN workspace_members.role = 'admin' OR EXCLUDED.role = 'admin' THEN 'admin' ELSE 'member' END`;
  }
  const [first] = await db<{ workspace_id: number }[]>`
    SELECT iw.workspace_id FROM invitation_workspaces iw JOIN workspaces w ON w.id = iw.workspace_id
    WHERE iw.invitation_id = ${invitationId} ORDER BY w.name, w.id LIMIT 1`;
  if (first) {
    await db`UPDATE users SET current_workspace_id = ${first.workspace_id}
      WHERE id = ${userId} AND current_workspace_id IS NULL`;
  }
  const projectGrants = await db<{ project_id: number; role: "viewer" | "editor" | "admin" }[]>`
    SELECT project_id, role FROM invitation_projects WHERE invitation_id = ${invitationId}`;
  for (const g of projectGrants) {
    // An admin of the project's workspace is admin on every project in it, whatever was picked.
    const [ws] = await db<{ role: string | null }[]>`
      SELECT wm.role FROM projects p
      LEFT JOIN workspace_members wm ON wm.workspace_id = p.workspace_id AND wm.user_id = ${userId}
      WHERE p.id = ${g.project_id}`;
    const role = ws?.role === "admin" ? "admin" : g.role;
    await db`
      INSERT INTO project_members (project_id, user_id, role) VALUES (${g.project_id}, ${userId}, ${role})
      ON CONFLICT (project_id, user_id) DO UPDATE
        SET role = CASE WHEN project_members.role = 'admin' OR EXCLUDED.role = 'admin' THEN 'admin'
                        WHEN project_members.role = 'editor' OR EXCLUDED.role = 'editor' THEN 'editor'
                        ELSE 'viewer' END`;
  }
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
    return (await createInvitation(tx, email, "global_admin", null)).token;
  });
}
