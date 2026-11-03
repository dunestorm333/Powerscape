import type { FastifyInstance } from "fastify";
import { invitationCreateSchema, userUpdateSchema, type InvitationDTO, type UserDTO } from "@powerscape/shared";
import type { Config } from "../config.js";
import { nowISO, type DB } from "../db/sqlite.js";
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
    const rows = db
      .prepare(`SELECT * FROM users ${user.system_role === "admin" ? "" : "WHERE is_active = 1"} ORDER BY display_name`)
      .all() as UserRow[];
    return rows.map(toUserDTO);
  });

  app.patch<{ Params: { id: string } }>("/api/users/:id", async (req): Promise<UserDTO> => {
    const admin = requireAdmin(req);
    const id = Number(req.params.id);
    const data = userUpdateSchema.parse(req.body);
    const target = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
    if (!target) throw notFound("User not found");
    if (target.id === admin.id) throw badRequest("You can't change your own role or status");

    db.transaction(() => {
      if (data.isActive === false) {
        const owned = db
          .prepare("SELECT COUNT(*) FROM projects WHERE owner_id = ? AND status <> 'archived' AND personal_owner_id IS NULL AND is_backlog = 0")
          .pluck()
          .get(id) as number;
        if (owned > 0) throw conflict(`Reassign this user's ${owned} project(s) before deactivating them`);
        db.prepare("UPDATE users SET is_active = 0 WHERE id = ?").run(id);
        deleteUserSessions(db, id);
      } else if (data.isActive === true) {
        db.prepare("UPDATE users SET is_active = 1 WHERE id = ?").run(id);
      }
      if (data.systemRole) db.prepare("UPDATE users SET system_role = ? WHERE id = ?").run(data.systemRole, id);
    })();
    return toUserDTO(db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow);
  });

  // ---- Invitations ----

  app.get("/api/invitations", async (req): Promise<InvitationDTO[]> => {
    requireAdmin(req);
    const rows = db
      .prepare("SELECT * FROM invitations WHERE accepted_at IS NULL AND expires_at > ? ORDER BY created_at DESC")
      .all(nowISO()) as InvitationRow[];
    return rows.map(toInvitationDTO);
  });

  app.post("/api/invitations", async (req, reply) => {
    const admin = requireAdmin(req);
    const data = invitationCreateSchema.parse(req.body);
    const existing = db.prepare("SELECT 1 FROM users WHERE email = ?").pluck().get(data.email);
    if (existing) throw conflict("A user with this email already exists");
    const { row, token } = db.transaction(() => {
      // Re-inviting replaces any pending invitation for the same address.
      db.prepare("DELETE FROM invitations WHERE email = ? AND accepted_at IS NULL").run(data.email);
      return createInvitation(db, data.email, data.systemRole, admin.id);
    })();
    reply.code(201);
    return { invitation: toInvitationDTO(row), inviteUrl: `${config.publicUrl}/invite/${token}` };
  });

  app.delete<{ Params: { id: string } }>("/api/invitations/:id", async (req, reply) => {
    requireAdmin(req);
    const result = db.prepare("DELETE FROM invitations WHERE id = ? AND accepted_at IS NULL").run(Number(req.params.id));
    if (result.changes === 0) throw notFound("Invitation not found");
    reply.code(204);
  });
}
