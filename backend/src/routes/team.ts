import type { FastifyInstance } from "fastify";
import { invitationCreateSchema, userUpdateSchema, type InvitationDTO, type UserDTO } from "@powerscape/shared";
import type { Config } from "../config.js";
import { nowISO, single, transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { requireAdmin, requireUser } from "../middleware/auth.js";
import { createInvitation, deleteUserSessions, toUserDTO, type InvitationRow, type UserRow } from "../services/authService.js";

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

export function teamRoutes(app: FastifyInstance, { config, db }: { config: Config; db: DB }): void {
  // ---- Users ----

  app.get("/api/users", async (req): Promise<UserDTO[]> => {
    const user = requireUser(req);
    // Members see active users (for owner/member pickers); admins also see deactivated ones.
    const rows = await db<UserRow[]>`
      SELECT * FROM users ${user.system_role === "admin" ? db`` : db`WHERE is_active`} ORDER BY display_name`;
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
      if (data.systemRole) await tx`UPDATE users SET system_role = ${data.systemRole} WHERE id = ${id}`;
      const [row] = await tx<UserRow[]>`SELECT * FROM users WHERE id = ${id}`;
      return row!;
    });
    return toUserDTO(updated);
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
    reply.code(201);
    return { invitation: toInvitationDTO(row), inviteUrl: `${config.publicUrl}/invite/${token}` };
  });

  app.delete<{ Params: { id: string } }>("/api/invitations/:id", async (req, reply) => {
    requireAdmin(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw notFound("Invitation not found");
    const result = await db`DELETE FROM invitations WHERE id = ${id} AND accepted_at IS NULL`;
    if (result.count === 0) throw notFound("Invitation not found");
    reply.code(204);
  });
}
