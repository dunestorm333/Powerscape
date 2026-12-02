import type { FastifyInstance } from "fastify";
import {
  adminTransferSchema,
  invitationCreateSchema,
  userUpdateSchema,
  type InvitationCreateResultDTO,
  type InvitationDTO,
  type PasswordResetSendDTO,
  type TeamUserDTO,
  type UserDTO,
} from "@powerscape/shared";
import type { Config } from "../config.js";
import { nowISO, single, transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { requireAdmin, requireUser } from "../middleware/auth.js";
import {
  applyInvitationGrants,
  createInvitation,
  createPasswordReset,
  deleteUserSessions,
  hashToken,
  loadInvitationGrants,
  newToken,
  setInvitationGrants,
  toUserDTO,
  type InvitationGrants,
  type InvitationRow,
  type UserRow,
} from "../services/authService.js";
import { randomUUID } from "node:crypto";
import { revokeAllApiKeys } from "../services/apiKeyService.js";
import { writeAudit } from "../services/auditService.js";
import { administersWorkspace } from "../services/accessService.js";
import { announceChange } from "../services/changeStream.js";
import { notify } from "../services/notificationService.js";
import { resolveWorkspace, transferGlobalAdmin } from "../services/workspaceService.js";
import type { MailService } from "../services/mailService.js";
import type { ResetMailThrottle } from "../services/resetThrottle.js";

function toInvitationDTO(row: InvitationRow, grants: InvitationGrants): InvitationDTO {
  return {
    id: row.id,
    email: row.email,
    invitedBy: row.invited_by ?? 0,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    workspaces: grants.workspaces,
    projects: grants.projects,
  };
}

/** The create/resend answer, with the mail's outcome beside the link. */
function invitationResult(
  config: Config,
  row: InvitationRow,
  token: string,
  grants: InvitationGrants,
  outcome: { sent: boolean; error?: string },
): InvitationCreateResultDTO {
  return {
    invitation: toInvitationDTO(row, grants),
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

  /**
   * The people picker's list: the current workspace's active members, plus the Global Admin and
   * the caller themselves even when they hold no membership (a user of no workspace still needs
   * their own board and profile to work).
   */
  app.get<{ Querystring: { workspaceId?: string; all?: string } }>("/api/users", async (req): Promise<UserDTO[]> => {
    const user = requireUser(req);
    // `?all=1`: the "Manage members…" add picker. The Global Admin sees every active user; a
    // workspace admin only the active members of the workspaces they administer (anyone else is
    // invited instead).
    if (req.query.all === "1") {
      if (user.system_role === "global_admin") {
        return (await db<UserRow[]>`SELECT * FROM users WHERE is_active ORDER BY display_name, id`).map(toUserDTO);
      }
      const [admin] = await db`SELECT 1 FROM workspace_members WHERE user_id = ${user.id} AND role = 'admin' LIMIT 1`;
      if (!admin) throw forbidden();
      const rows = await db<UserRow[]>`
        SELECT u.* FROM users u
        WHERE u.is_active AND EXISTS (
          SELECT 1 FROM workspace_members wm
          JOIN workspace_members mine ON mine.workspace_id = wm.workspace_id AND mine.user_id = ${user.id} AND mine.role = 'admin'
          WHERE wm.user_id = u.id)
        ORDER BY u.display_name, u.id`;
      return rows.map(toUserDTO);
    }
    const workspaceId = await resolveWorkspace(db, user, req.query.workspaceId);
    const rows = await db<UserRow[]>`
      SELECT u.* FROM users u
      WHERE (u.id = ${user.id} OR u.system_role = 'global_admin' OR EXISTS (
               SELECT 1 FROM workspace_members wm WHERE wm.user_id = u.id AND wm.workspace_id = ${workspaceId ?? null}::int))
        AND (u.is_active OR ${user.system_role === "global_admin"}::boolean)
      ORDER BY u.display_name, u.id`;
    return rows.map(toUserDTO);
  });

  /** Settings > Team (Global Admin): every user with the workspaces they belong to. */
  app.get("/api/team", async (req): Promise<TeamUserDTO[]> => {
    requireAdmin(req);
    const rows = await db<(UserRow & { workspaces: { id: number; name: string; role: "admin" | "member" }[] })[]>`
      SELECT u.*, COALESCE(
        (SELECT jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'role', wm.role) ORDER BY w.name, w.id)
         FROM workspace_members wm JOIN workspaces w ON w.id = wm.workspace_id WHERE wm.user_id = u.id),
        '[]'::jsonb) AS workspaces
      FROM users u ORDER BY u.display_name, u.id`;
    return rows.map((r) => ({ ...toUserDTO(r), workspaces: r.workspaces }));
  });

  /** Deactivating a user (Global Admin). The Global Admin's own account can't be deactivated. */
  app.patch<{ Params: { id: string } }>("/api/users/:id", async (req): Promise<UserDTO> => {
    const admin = requireAdmin(req);
    const id = Number(req.params.id);
    const data = userUpdateSchema.parse(req.body);
    if (id === admin.id) throw badRequest("You can't change your own role or status");

    const updated = await transaction(db, async (tx) => {
      const [target] = await tx<UserRow[]>`SELECT * FROM users WHERE id = ${id} FOR UPDATE`;
      if (!target) throw notFound("User not found");
      if (data.isActive === false) {
        if (target.system_role === "global_admin") throw conflict("The Global Admin's account can't be deactivated");
        const { owned } = await single(tx<{ owned: number }[]>`
          SELECT COUNT(*) AS owned FROM projects
          WHERE owner_id = ${id} AND status <> 'archived' AND personal_owner_id IS NULL AND NOT is_backlog AND NOT is_team_board`);
        if (owned > 0) throw conflict(`Reassign this user's ${owned} project(s) before deactivating them`);
        await tx`UPDATE users SET is_active = false WHERE id = ${id}`;
        await deleteUserSessions(tx, id);
      } else if (data.isActive === true) {
        await tx`UPDATE users SET is_active = true WHERE id = ${id}`;
      }
      const [row] = await tx<UserRow[]>`SELECT * FROM users WHERE id = ${id}`;
      return row!;
    });
    // Member pickers and the People lists are denormalised everywhere: tell the other admins.
    await announceChange(db, "team", admin.id);
    return toUserDTO(updated);
  });

  /**
   * Permanently deletes a deactivated account (Global Admin). Their Personal Board goes with them; any
   * project they still own (archived ones, since deactivating needs the active ones reassigned)
   * passes to the deleting admin; tasks they owned become unassigned; their comments and activity
   * stay, by a "Former member". The deletion itself is written to the activity log.
   */
  app.delete<{ Params: { id: string } }>("/api/users/:id", async (req, reply) => {
    const admin = requireAdmin(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw notFound("User not found");
    if (id === admin.id) throw badRequest("You can't delete your own account");

    await transaction(db, async (tx) => {
      const [target] = await tx<UserRow[]>`SELECT * FROM users WHERE id = ${id} FOR UPDATE`;
      if (!target) throw notFound("User not found");
      if (target.system_role === "global_admin") throw conflict("The Global Admin's account can't be deleted");
      if (target.is_active) throw conflict("Deactivate this user before deleting them");

      const handedOver = await tx<{ id: number }[]>`
        UPDATE projects SET owner_id = ${admin.id}
        WHERE owner_id = ${id} AND personal_owner_id IS NULL
        RETURNING id`;
      for (const { id: projectId } of handedOver) {
        await tx`
          INSERT INTO project_members (project_id, user_id, role) VALUES (${projectId}, ${admin.id}, 'admin')
          ON CONFLICT (project_id, user_id) DO UPDATE SET role = 'admin'`;
      }
      await tx`DELETE FROM projects WHERE personal_owner_id = ${id}`;
      await tx`DELETE FROM users WHERE id = ${id}`;
      await writeAudit(tx, admin.id, randomUUID(), "user_deleted", "user", id,
        { display_name: target.display_name, email: target.email, projects_handed_over: handedOver.map((p) => p.id) }, null);
    });
    await announceChange(db, "team", admin.id);
    reply.code(204);
  });

  /** Revokes all of a user's personal API keys (Global Admin), as when signing them out. */
  app.delete<{ Params: { id: string } }>("/api/users/:id/api-keys", async (req): Promise<{ revoked: number }> => {
    requireAdmin(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw notFound("User not found");
    const [target] = await db<{ id: number }[]>`SELECT id FROM users WHERE id = ${id}`;
    if (!target) throw notFound("User not found");
    return { revoked: await revokeAllApiKeys(db, id) };
  });

  /** Hands the Global Admin role to another user, after the current one's password. */
  app.post("/api/admin/transfer", async (req) => {
    const admin = requireAdmin(req);
    const { targetUserId, password } = adminTransferSchema.parse(req.body);
    const updated = await transferGlobalAdmin(db, admin, targetUserId, password, config.bcryptCost);
    return toUserDTO(updated);
  });

  // ---- Invitations ----

  /** The workspaces the caller may invite into: all of them for the Global Admin, their own otherwise. */
  async function assertMayInvite(user: UserRow, workspaceIds: number[]): Promise<void> {
    if (user.system_role === "global_admin") return;
    for (const id of workspaceIds) {
      if (!(await administersWorkspace(db, user, id))) throw forbidden();
    }
  }

  /** Only the Global Admin and workspace admins send invitations, so only they list and manage them. */
  async function requireInviter(user: UserRow): Promise<void> {
    if (user.system_role === "global_admin") return;
    const [admin] = await db`SELECT 1 FROM workspace_members WHERE user_id = ${user.id} AND role = 'admin' LIMIT 1`;
    if (!admin) throw forbidden();
  }

  app.get("/api/invitations", async (req): Promise<InvitationDTO[]> => {
    const user = requireUser(req);
    await requireInviter(user);
    const rows = await db<InvitationRow[]>`
      SELECT * FROM invitations
      WHERE accepted_at IS NULL AND expires_at > ${nowISO()}
        AND (${user.system_role === "global_admin"}::boolean OR invited_by = ${user.id})
      ORDER BY created_at DESC, id DESC`;
    return Promise.all(rows.map(async (row) => toInvitationDTO(row, await loadInvitationGrants(db, row.id))));
  });

  app.post("/api/invitations", async (req, reply) => {
    const user = requireUser(req);
    const parsed = invitationCreateSchema.parse(req.body);
    const data = { ...parsed, projects: parsed.projects ?? [] };
    await assertMayInvite(user, data.workspaces.map((g) => g.workspaceId));
    if (data.projects.length > 0) {
      // Projects may only be granted inside a workspace the invitation already grants.
      const granted = new Set(data.workspaces.map((g) => g.workspaceId));
      const rows = await db<{ project_id: number; workspace_id: number | null }[]>`
        SELECT id AS project_id, workspace_id FROM projects
        WHERE id = ANY(${data.projects.map((g) => g.projectId)}::int[]) AND NOT is_backlog AND personal_owner_id IS NULL`;
      const workspaceOf = new Map(rows.map((r) => [r.project_id, r.workspace_id]));
      const foreign = data.projects.find((g) => {
        const ws = workspaceOf.get(g.projectId);
        return ws == null || !granted.has(ws);
      });
      if (foreign) throw badRequest("A project can only be granted inside a workspace the invitation grants");
    }

    const [existing] = await db<UserRow[]>`SELECT * FROM users WHERE email = ${data.email}`;
    if (existing) {
      // An invitation to an address that already has an account adds the memberships directly.
      await transaction(db, async (tx) => {
        const invite = await createInvitation(tx, data.email, "member", user.id);
        await setInvitationGrants(tx, invite.row.id, data);
        await tx`UPDATE invitations SET accepted_at = ${nowISO()} WHERE id = ${invite.row.id}`;
        await applyInvitationGrants(tx, invite.row.id, existing.id);
        for (const g of data.workspaces) {
          const [ws] = await tx<{ name: string }[]>`SELECT name FROM workspaces WHERE id = ${g.workspaceId}`;
          await notify(tx, [existing.id], {
            type: "workspace_member_added",
            entityType: "workspace",
            entityId: g.workspaceId,
            payload: { workspaceName: ws!.name, role: g.role },
            workspaceId: g.workspaceId,
          });
        }
      });
      await announceChange(db, "team", user.id);
      reply.code(201);
      return { appliedDirectly: true };
    }

    // Re-inviting replaces any pending invitation for the same address.
    const { row, token } = await transaction(db, async (tx) => {
      await tx`DELETE FROM invitations WHERE email = ${data.email} AND accepted_at IS NULL`;
      const invite = await createInvitation(tx, data.email, "member", user.id);
      await setInvitationGrants(tx, invite.row.id, data);
      return invite;
    });
    await announceChange(db, "team", user.id);
    const grants = await loadInvitationGrants(db, row.id);
    // The mail goes after the commit, never inside the transaction.
    const outcome = await mail.sendInvitation({
      to: row.email,
      inviteUrl: `${config.publicUrl}/invite/${token}`,
      invitedBy: user.display_name,
      workspaces: grants.workspaces.map((g) => (g.role === "admin" ? `${g.workspaceName} (admin)` : g.workspaceName)),
      expiresAt: row.expires_at,
    });
    reply.code(201);
    return invitationResult(config, row, token, grants, outcome);
  });

  /**
   * Resend: a new token on the same invitation, which invalidates the old link (the raw token is
   * never stored, so there is nothing to re-mail without one), and the mail again.
   */
  app.post<{ Params: { id: string } }>("/api/invitations/:id/resend", async (req): Promise<InvitationCreateResultDTO> => {
    const user = requireUser(req);
    await requireInviter(user);
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw notFound("Invitation not found");
    const token = newToken();
    const row = await transaction(db, async (tx) => {
      const [row] = await tx<InvitationRow[]>`
        SELECT * FROM invitations WHERE id = ${id} AND accepted_at IS NULL AND expires_at > ${nowISO()} FOR UPDATE`;
      if (!row) throw notFound("This invitation is no longer pending");
      if (user.system_role !== "global_admin" && row.invited_by !== user.id) throw notFound("Invitation not found");
      await tx`UPDATE invitations SET token_hash = ${hashToken(token)} WHERE id = ${id}`;
      return row;
    });
    await announceChange(db, "team", user.id);
    const grants = await loadInvitationGrants(db, row.id);
    const outcome = await mail.sendInvitation({
      to: row.email,
      inviteUrl: `${config.publicUrl}/invite/${token}`,
      invitedBy: user.display_name,
      workspaces: grants.workspaces.map((g) => (g.role === "admin" ? `${g.workspaceName} (admin)` : g.workspaceName)),
      expiresAt: row.expires_at,
    });
    return invitationResult(config, row, token, grants, outcome);
  });

  app.delete<{ Params: { id: string } }>("/api/invitations/:id", async (req, reply) => {
    const user = requireUser(req);
    await requireInviter(user);
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw notFound("Invitation not found");
    const result = await db`DELETE FROM invitations WHERE id = ${id} AND accepted_at IS NULL
      AND (${user.system_role === "global_admin"}::boolean OR invited_by = ${user.id})`;
    if (result.count === 0) throw notFound("Invitation not found");
    await announceChange(db, "team", user.id);
    reply.code(204);
  });

  /**
   * Send password reset (Global Admin). The reset link is made in the database, then mailed; if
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
