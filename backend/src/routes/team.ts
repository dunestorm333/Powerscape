import type { FastifyInstance } from "fastify";
import {
  invitationCreateSchema,
  userUpdateSchema,
  type InvitationCreatedDTO,
  type InvitationDTO,
  type PasswordResetSendDTO,
  type UserDTO,
} from "@powerscape/shared";
import type { Config } from "../config.js";
import { nowISO, single, transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { requireAdmin, requireUser } from "../middleware/auth.js";
import {
  createInvitation,
  createPasswordReset,
  deleteUserSessions,
  hashToken,
  newToken,
  toUserDTO,
  type InvitationRow,
  type UserRow,
} from "../services/authService.js";
import { revokeAllApiKeys } from "../services/apiKeyService.js";
import { announceChange } from "../services/changeStream.js";
import type { MailService } from "../services/mailService.js";
import type { ResetMailThrottle } from "../services/resetThrottle.js";

function toInvitationDTO(row: InvitationRow): InvitationDTO {
  return {
    id: row.id,
    email: row.email,
    systemRole: row.system_role,
    invitedBy: row.invited_by ?? 0,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

/** The create/resend answer, with the mail's outcome beside the link. */
function invitationResult(config: Config, row: InvitationRow, token: string, outcome: { sent: boolean; error?: string }): InvitationCreatedDTO {
  return {
    invitation: toInvitationDTO(row),
    inviteUrl: `${config.publicUrl}/invite/${token}`,
    emailSent: outcome.sent,
    ...(outcome.error ? { emailError: outcome.error } : {}),
  };
}

export function teamRoutes(
  app: FastifyInstance,
  { config, db, mail, resetThrottle }: { config: Config; db: DB; mail: MailService; resetThrottle: ResetMailThrottle },
): void {
  // ---- Users ----

  app.get("/api/users", async (req): Promise<UserDTO[]> => {
    const user = requireUser(req);
    // Members see active users (for owner/member pickers); admins also see deactivated ones.
    const rows = await db<UserRow[]>`
      SELECT * FROM users ${user.system_role === "global_admin" ? db`` : db`WHERE is_active`} ORDER BY display_name`;
    return rows.map(toUserDTO);
  });

  app.patch<{ Params: { id: string } }>("/api/users/:id", async (req): Promise<UserDTO> => {
    const admin = requireAdmin(req);
    const id = Number(req.params.id);
    const data = userUpdateSchema.parse(req.body);
    if (id === admin.id) throw badRequest("You can't change your own role or status");

    const updated = await transaction(db, async (tx) => {
      const [target] = await tx<UserRow[]>`SELECT * FROM users WHERE id = ${id} FOR UPDATE`;
      if (!target) throw notFound("User not found");
      if (data.isActive === false) {
        const { owned } = await single(tx<{ owned: number }[]>`
          SELECT COUNT(*) AS owned FROM projects
          WHERE owner_id = ${id} AND status <> 'archived' AND personal_owner_id IS NULL AND NOT is_backlog`);
        if (owned > 0) throw conflict(`Reassign this user's ${owned} project(s) before deactivating them`);
        await tx`UPDATE users SET is_active = false WHERE id = ${id}`;
        await deleteUserSessions(tx, id);
      } else if (data.isActive === true) {
        await tx`UPDATE users SET is_active = true WHERE id = ${id}`;
      }
      if (data.systemRole) {
        await tx`UPDATE users SET system_role = ${data.systemRole} WHERE id = ${id}`;
        // An admin is a project admin everywhere: raise any lower project membership they already hold.
        if (data.systemRole !== "member") await tx`UPDATE project_members SET role = 'admin' WHERE user_id = ${id} AND role <> 'admin'`;
      }
      const [row] = await tx<UserRow[]>`SELECT * FROM users WHERE id = ${id}`;
      return row!;
    });
    // Member pickers and the People lists are denormalised everywhere: tell the other admins.
    await announceChange(db, "team", admin.id);
    return toUserDTO(updated);
  });

  /** Revokes all of a user's personal API keys (system admin), as when signing them out. */
  app.delete<{ Params: { id: string } }>("/api/users/:id/api-keys", async (req): Promise<{ revoked: number }> => {
    requireAdmin(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw notFound("User not found");
    const [target] = await db<{ id: number }[]>`SELECT id FROM users WHERE id = ${id}`;
    if (!target) throw notFound("User not found");
    return { revoked: await revokeAllApiKeys(db, id) };
  });

  // ---- Invitations ----

  app.get("/api/invitations", async (req): Promise<InvitationDTO[]> => {
    requireAdmin(req);
    const rows = await db<InvitationRow[]>`
      SELECT * FROM invitations WHERE accepted_at IS NULL AND expires_at > ${nowISO()} ORDER BY created_at DESC, id DESC`;
    return rows.map(toInvitationDTO);
  });

  app.post("/api/invitations", async (req, reply) => {
    const admin = requireAdmin(req);
    const data = invitationCreateSchema.parse(req.body);
    const { row, token } = await transaction(db, async (tx) => {
      const [existing] = await tx`SELECT 1 FROM users WHERE email = ${data.email}`;
      if (existing) throw conflict("A user with this email already exists");
      // Re-inviting replaces any pending invitation for the same address.
      await tx`DELETE FROM invitations WHERE email = ${data.email} AND accepted_at IS NULL`;
      return createInvitation(tx, data.email, data.systemRole, admin.id);
    });
    await announceChange(db, "team", admin.id);
    // The mail goes after the commit, never inside the transaction: a mail server that is down
    // must not roll back an invitation, and a slow one must not hold the database open.
    const outcome = await mail.sendInvitation({
      to: row.email,
      inviteUrl: `${config.publicUrl}/invite/${token}`,
      invitedBy: admin.display_name,
      systemRole: row.system_role,
      expiresAt: row.expires_at,
    });
    reply.code(201);
    return invitationResult(config, row, token, outcome);
  });

  /**
   * Resend: a new token on the same invitation, which invalidates the old link (the raw token is
   * never stored, so there is nothing to re-mail without one), and the mail again. The answer
   * carries the fresh link either way, so the admin can always copy it if the send fails.
   */
  app.post<{ Params: { id: string } }>("/api/invitations/:id/resend", async (req): Promise<InvitationCreatedDTO> => {
    const admin = requireAdmin(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw notFound("Invitation not found");
    const token = newToken();
    const row = await transaction(db, async (tx) => {
      const [row] = await tx<InvitationRow[]>`
        SELECT * FROM invitations WHERE id = ${id} AND accepted_at IS NULL AND expires_at > ${nowISO()} FOR UPDATE`;
      if (!row) throw notFound("This invitation is no longer pending");
      await tx`UPDATE invitations SET token_hash = ${hashToken(token)} WHERE id = ${id}`;
      return row;
    });
    await announceChange(db, "team", admin.id);
    const outcome = await mail.sendInvitation({
      to: row.email,
      inviteUrl: `${config.publicUrl}/invite/${token}`,
      invitedBy: admin.display_name,
      systemRole: row.system_role,
      expiresAt: row.expires_at,
    });
    return invitationResult(config, row, token, outcome);
  });

  app.delete<{ Params: { id: string } }>("/api/invitations/:id", async (req, reply) => {
    const admin = requireAdmin(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw notFound("Invitation not found");
    const result = await db`DELETE FROM invitations WHERE id = ${id} AND accepted_at IS NULL`;
    if (result.count === 0) throw notFound("Invitation not found");
    await announceChange(db, "team", admin.id);
    reply.code(204);
  });

  /**
   * Send password reset (system admin). The reset link is made in the database, then mailed; if
   * mail is off — or the send fails, or the per-address window has not passed — the admin is
   * handed the link to pass on, as with an invitation.
   */
  app.post<{ Params: { id: string } }>("/api/users/:id/password-reset", async (req): Promise<PasswordResetSendDTO> => {
    requireAdmin(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw notFound("User not found");
    const [target] = await db<UserRow[]>`SELECT * FROM users WHERE id = ${id}`;
    if (!target) throw notFound("User not found");
    const token = await createPasswordReset(db, target.id);
    const resetUrl = `${config.publicUrl}/reset/${token}`;
    if (!mail.enabled) return { emailSent: false, resetUrl };
    if (resetThrottle.waitSeconds(target.email) > 0) {
      return { emailSent: false, emailError: "A reset mail went to this address a moment ago; try again shortly.", resetUrl };
    }
    const outcome = await mail.sendPasswordReset({ to: target.email, resetUrl });
    if (outcome.sent) {
      resetThrottle.markSent(target.email);
      return { emailSent: true };
    }
    return { emailSent: false, ...(outcome.error ? { emailError: outcome.error } : {}), resetUrl };
  });
}
