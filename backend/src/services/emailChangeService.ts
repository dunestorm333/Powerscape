import { randomUUID } from "node:crypto";
import type { EmailChangePendingDTO } from "@powerscape/shared";
import { nowISO, transaction, type DB } from "../db/postgres.js";
import { HttpError, badRequest } from "../errors.js";
import { writeAudit } from "./auditService.js";
import { announceChange } from "./changeStream.js";
import { hashToken, newToken, type UserRow } from "./authService.js";

/**
 * Changing one's own email address. A request stores a hashed single-use token for the new
 * address (the account keeps the old one); using the link, signed in as the same user, swaps it.
 * Each user has at most one open request: asking again or resending replaces it, cancelling
 * deletes it, so every earlier link stops working.
 */

/** How long a confirmation link stays open. */
export const EMAIL_CHANGE_TTL_MS = 24 * 60 * 60_000;

interface EmailChangeRow {
  id: number;
  user_id: number;
  new_email: string;
  token_hash: string;
  created_at: string;
  expires_at: string;
  used_at: string | null;
}

export const emailInUseError = () => new HttpError(409, "That address is already in use", undefined, "email_in_use");
const invalidLink = () => new HttpError(400, "This confirmation link is invalid or has expired", undefined, "invalid_link");
const wrongUser = () => new HttpError(403, "This confirmation link was sent for a different account", undefined, "wrong_user");

/** True when another user, or a pending invitation, has the address (case-insensitive). */
export async function emailInUse(db: DB, email: string, exceptUserId: number): Promise<boolean> {
  const [row] = await db`
    SELECT 1 FROM users WHERE email = ${email} AND id <> ${exceptUserId}
    UNION ALL
    SELECT 1 FROM invitations WHERE email = ${email} AND accepted_at IS NULL AND expires_at > ${nowISO()}
    LIMIT 1`;
  return Boolean(row);
}

function toPending(row: EmailChangeRow): EmailChangePendingDTO {
  return { newEmail: row.new_email, expiresAt: row.expires_at, requestedAt: row.created_at };
}

/** The user's open, unexpired request, or null. */
export async function pendingEmailChange(db: DB, userId: number): Promise<EmailChangePendingDTO | null> {
  const row = await openRow(db, userId);
  return row ? toPending(row) : null;
}

async function openRow(db: DB, userId: number): Promise<EmailChangeRow | null> {
  const [row] = await db<EmailChangeRow[]>`
    SELECT * FROM email_changes WHERE user_id = ${userId} AND used_at IS NULL AND expires_at > ${nowISO()}
    ORDER BY id DESC LIMIT 1`;
  return row ?? null;
}

/** Opens a request for `newEmail`, replacing the user's earlier one; returns the raw token and the request. */
export async function createEmailChange(db: DB, user: UserRow, newEmail: string): Promise<{ token: string; pending: EmailChangePendingDTO }> {
  if (newEmail === user.email.toLowerCase()) throw badRequest("That is already your email address");
  if (await emailInUse(db, newEmail, user.id)) throw emailInUseError();
  const token = newToken();
  const row = await transaction(db, async (tx) => {
    await tx`DELETE FROM email_changes WHERE user_id = ${user.id} AND used_at IS NULL`;
    const [created] = await tx<EmailChangeRow[]>`
      INSERT INTO email_changes (user_id, new_email, token_hash, expires_at)
      VALUES (${user.id}, ${newEmail}, ${hashToken(token)}, ${new Date(Date.now() + EMAIL_CHANGE_TTL_MS).toISOString()})
      RETURNING *`;
    return created!;
  });
  return { token, pending: toPending(row) };
}

/** A fresh link for the pending address (the old link stops working); null when nothing is pending. */
export async function renewEmailChange(db: DB, user: UserRow): Promise<{ token: string; pending: EmailChangePendingDTO } | null> {
  const open = await openRow(db, user.id);
  return open ? createEmailChange(db, user, open.new_email) : null;
}

export async function cancelEmailChange(db: DB, userId: number): Promise<void> {
  await db`DELETE FROM email_changes WHERE user_id = ${userId} AND used_at IS NULL`;
}

/**
 * Uses a link: swaps the signed-in user's address, ends their other sessions, records it in the
 * log. Single use (the row is locked and marked used in the same transaction), only for the
 * user it was sent for, and the address is checked for clashes again. Returns the old address.
 */
export async function confirmEmailChange(db: DB, user: UserRow, token: string, currentSessionId: string): Promise<{ oldEmail: string; newEmail: string }> {
  return transaction(db, async (tx) => {
    const [row] = await tx<EmailChangeRow[]>`
      SELECT * FROM email_changes WHERE token_hash = ${hashToken(token)} AND used_at IS NULL AND expires_at > ${nowISO()} FOR UPDATE`;
    if (!row) throw invalidLink();
    if (row.user_id !== user.id) throw wrongUser();
    if (await emailInUse(tx, row.new_email, user.id)) throw emailInUseError();
    await tx`UPDATE email_changes SET used_at = ${nowISO()} WHERE id = ${row.id}`;
    await tx`DELETE FROM email_changes WHERE user_id = ${user.id} AND used_at IS NULL`;
    await tx`UPDATE users SET email = ${row.new_email} WHERE id = ${user.id}`;
    await tx`DELETE FROM sessions WHERE user_id = ${user.id} AND id <> ${currentSessionId}`;
    await writeAudit(tx, user.id, randomUUID(), "email_changed", "user", user.id, { email: user.email }, { email: row.new_email });
    // The address is shown in member pickers and People lists: other viewers refetch them.
    await announceChange(tx, "team", user.id);
    return { oldEmail: user.email, newEmail: row.new_email };
  });
}
