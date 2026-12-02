import { randomUUID } from "node:crypto";
import type { WorkspaceDTO, WorkspaceMemberDTO, WorkspaceRole } from "@powerscape/shared";
import { transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { administersWorkspace, entersWorkspace, requireSystemAdmin, workspaceRoleFor } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import { announceChange } from "./changeStream.js";
import { notify } from "./notificationService.js";
import { verifyPassword } from "./authService.js";
import type { UserRow } from "./authService.js";

interface WorkspaceRow {
  id: number;
  name: string;
  working_weekends: boolean;
  time_zone: string;
  created_by: number | null;
  created_at: string;
}

interface MembershipRow {
  workspace_id: number;
  user_id: number;
  role: WorkspaceRole;
}

export async function getWorkspaceRow(db: DB, id: number): Promise<WorkspaceRow> {
  const [row] = await db<WorkspaceRow[]>`SELECT * FROM workspaces WHERE id = ${id}`;
  if (!row) throw notFound("Workspace not found");
  return row;
}

function toDTO(row: WorkspaceRow, myRole: WorkspaceRole | null): WorkspaceDTO {
  return { id: row.id, name: row.name, myRole };
}

/** The workspaces the user belongs to, alphabetically; the Global Admin sees all of them. */
export async function listWorkspaces(db: DB, user: UserRow): Promise<WorkspaceDTO[]> {
  const rows = user.system_role === "global_admin"
    ? await db<(WorkspaceRow & { role: WorkspaceRole | null })[]>`
        SELECT w.*, m.role FROM workspaces w
        LEFT JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id = ${user.id}
        ORDER BY w.name, w.id`
    : await db<(WorkspaceRow & { role: WorkspaceRole })[]>`
        SELECT w.*, m.role FROM workspaces w
        JOIN workspace_members m ON m.workspace_id = w.id
        WHERE m.user_id = ${user.id}
        ORDER BY w.name, w.id`;
  return rows.map((r) => toDTO(r, r.role));
}

/**
 * The workspace the user is working in: the remembered one while they may still enter it, else
 * their first membership (which is then remembered), else — for the Global Admin — the earliest
 * workspace. Null when they belong to none.
 */
export async function currentWorkspaceId(db: DB, user: Pick<UserRow, "id" | "system_role">): Promise<number | null> {
  const [row] = await db<{ current_workspace_id: number | null }[]>`SELECT current_workspace_id FROM users WHERE id = ${user.id}`;
  const remembered = row?.current_workspace_id ?? null;
  if (remembered !== null && (await entersWorkspace(db, user as UserRow, remembered))) return remembered;
  const [member] = await db<{ workspace_id: number }[]>`
    SELECT wm.workspace_id FROM workspace_members wm
    JOIN workspaces w ON w.id = wm.workspace_id
    WHERE wm.user_id = ${user.id}
    ORDER BY w.name, w.id LIMIT 1`;
  const fallback = member?.workspace_id ?? (user.system_role === "global_admin" ? await ensureDefaultWorkspace(db) : null);
  if (fallback !== null && fallback !== remembered) {
    await db`UPDATE users SET current_workspace_id = ${fallback} WHERE id = ${user.id}`;
  }
  return fallback;
}

/**
 * The earliest workspace, creating an empty "Default" when there is none at all (a fresh database
 * always has one from its migration, so this only matters after the tables were emptied).
 */
export async function ensureDefaultWorkspace(db: DB): Promise<number> {
  const [row] = await db<{ id: number }[]>`SELECT id FROM workspaces ORDER BY id LIMIT 1`;
  if (row) return row.id;
  await db`INSERT INTO workspaces (name) VALUES ('Default') ON CONFLICT (name) DO NOTHING`;
  const [created] = await db<{ id: number }[]>`SELECT id FROM workspaces ORDER BY id LIMIT 1`;
  return created!.id;
}

/**
 * The workspace a request acts on: an explicit `workspaceId` (which the user must be able to
 * enter, or it reads as not found), else their current workspace. Null when they are in none.
 */
export async function resolveWorkspace(db: DB, user: UserRow, explicit?: unknown): Promise<number | null> {
  if (explicit === undefined || explicit === null || explicit === "") return currentWorkspaceId(db, user);
  const id = typeof explicit === "number" ? explicit : Number(explicit);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid workspace id");
  if (!(await entersWorkspace(db, user, id))) throw notFound("Workspace not found");
  return id;
}

/** As `resolveWorkspace`, but the user must be in one: 404 otherwise. */
export async function requireWorkspace(db: DB, user: UserRow, explicit?: unknown): Promise<number> {
  const id = await resolveWorkspace(db, user, explicit);
  if (id === null) throw notFound("You aren't a member of any workspace");
  return id;
}

/** Whether a user is a member of a workspace or the Global Admin (who may enter every workspace). */
export async function inWorkspace(db: DB, userId: number, workspaceId: number): Promise<boolean> {
  const [row] = await db<{ ok: boolean }[]>`
    SELECT (u.system_role = 'global_admin' OR EXISTS (
      SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = ${workspaceId} AND wm.user_id = u.id)) AS ok
    FROM users u WHERE u.id = ${userId}`;
  return row?.ok === true;
}

/** Throws 400 unless the user may be picked in the workspace (owner, member, mention, delegate). */
export async function requireWorkspaceUser(db: DB, userId: number, workspaceId: number | null, what = "That user"): Promise<void> {
  if (workspaceId === null) return;
  if (!(await inWorkspace(db, userId, workspaceId))) throw badRequest(`${what} isn't a member of this workspace`);
}

/** Remembers the user's current workspace; they must be a member (the Global Admin excepted). */
export async function setCurrentWorkspace(db: DB, user: UserRow, workspaceId: number): Promise<number> {
  if (!(await entersWorkspace(db, user, workspaceId))) throw notFound("Workspace not found");
  await db`UPDATE users SET current_workspace_id = ${workspaceId} WHERE id = ${user.id}`;
  return workspaceId;
}

/** Creates a workspace (Global Admin), with the creator as its admin, and switches to it. */
export async function createWorkspace(db: DB, user: UserRow, name: string): Promise<WorkspaceDTO> {
  requireSystemAdmin(user);
  return transaction(db, async (tx) => {
    const [clash] = await tx<{ id: number }[]>`SELECT id FROM workspaces WHERE name = ${name}`;
    if (clash !== undefined) throw conflict("A workspace with that name already exists");
    const [current] = await tx<WorkspaceRow[]>`SELECT * FROM workspaces WHERE id = ${await currentWorkspaceId(tx, user)}`;
    const [row] = await tx<WorkspaceRow[]>`
      INSERT INTO workspaces (name, working_weekends, time_zone, created_by)
      VALUES (${name}, ${current?.working_weekends ?? false}, ${current?.time_zone ?? "UTC"}, ${user.id})
      RETURNING *`;
    await tx`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${row!.id}, ${user.id}, 'admin')`;
    await tx`UPDATE users SET current_workspace_id = ${row!.id} WHERE id = ${user.id}`;
    await writeAudit(tx, user.id, randomUUID(), "workspace_created", "workspace", row!.id, null, { name: row!.name });
    await announceChange(tx, "workspace", user.id);
    return toDTO(row!, "admin");
  });
}

/** Renames a workspace (Global Admin). Names are unique regardless of case. */
export async function renameWorkspace(db: DB, user: UserRow, id: number, name: string): Promise<WorkspaceDTO> {
  requireSystemAdmin(user);
  return transaction(db, async (tx) => {
    const row = await getWorkspaceRow(tx, id);
    const [clash] = await tx<{ id: number }[]>`SELECT id FROM workspaces WHERE name = ${name} AND id <> ${id}`;
    if (clash !== undefined) throw conflict("A workspace with that name already exists");
    const [updated] = await tx<WorkspaceRow[]>`UPDATE workspaces SET name = ${name} WHERE id = ${id} RETURNING *`;
    if (row.name !== updated!.name) {
      await writeAudit(tx, user.id, randomUUID(), "workspace_renamed", "workspace", id, { name: row.name }, { name: updated!.name });
    }
    await announceChange(tx, "workspace", user.id);
    return toDTO(updated!, (await workspaceRoleFor(tx, user, id)) ?? null);
  });
}

/**
 * Deletes a workspace (Global Admin) once it is empty: no project of it may remain (archived
 * included), no backlog task may remain, and it must not be the last workspace. Its tags,
 * memberships, invitation grants and the hidden backlog project go with it.
 */
export async function deleteWorkspace(db: DB, user: UserRow, id: number): Promise<void> {
  requireSystemAdmin(user);
  await transaction(db, async (tx) => {
    const row = await getWorkspaceRow(tx, id);
    const [{ count: workspaces }] = await tx<{ count: number }[]>`SELECT COUNT(*) AS count FROM workspaces`;
    if (workspaces <= 1) throw conflict("The last workspace can't be deleted");
    const [{ count: projects }] = await tx<{ count: number }[]>`
      SELECT COUNT(*) AS count FROM projects WHERE workspace_id = ${id} AND NOT is_backlog AND NOT is_team_board AND personal_owner_id IS NULL`;
    if (projects > 0) throw conflict("This workspace still has projects; archive or move them first");
    const [{ count: backlogTasks }] = await tx<{ count: number }[]>`
      SELECT COUNT(*) AS count FROM tasks t JOIN projects p ON p.id = t.project_id
      WHERE p.workspace_id = ${id} AND (p.is_backlog OR p.is_team_board)`;
    if (backlogTasks > 0) throw conflict("This workspace still has backlog tasks; move or delete them first");
    const [backlog] = await tx<{ id: number }[]>`SELECT id FROM projects WHERE workspace_id = ${id} AND is_backlog`;
    if (backlog) await tx`DELETE FROM projects WHERE id = ${backlog.id}`;
    await tx`DELETE FROM projects WHERE workspace_id = ${id} AND is_team_board`;
    await tx`DELETE FROM workspaces WHERE id = ${id}`;
    await writeAudit(tx, user.id, randomUUID(), "workspace_deleted", "workspace", id, { name: row.name }, null);
    await announceChange(tx, "workspace", user.id);
  });
}

// ---- Members ----

/** A workspace's member list; the caller must be able to enter the workspace. */
export async function listMembers(db: DB, user: UserRow, workspaceId: number): Promise<WorkspaceMemberDTO[]> {
  if (!(await entersWorkspace(db, user, workspaceId))) throw notFound("Workspace not found");
  const rows = await db<(MembershipRow & {
    display_name: string; email: string; avatar_url: string | null; accent_color: string; is_active: boolean; system_role: string;
  })[]>`
    SELECT wm.workspace_id, wm.user_id, wm.role, u.display_name, u.email, u.avatar_url, u.accent_color, u.is_active, u.system_role
    FROM workspace_members wm JOIN users u ON u.id = wm.user_id
    WHERE wm.workspace_id = ${workspaceId}
    ORDER BY u.display_name, u.id`;
  return rows.map((r) => ({
    userId: r.user_id,
    displayName: r.display_name,
    email: r.email,
    avatarUrl: r.avatar_url,
    accentColor: r.accent_color,
    isActive: r.is_active,
    role: r.role,
    isGlobalAdmin: r.system_role === "global_admin",
  }));
}

/**
 * Adds an existing user to a workspace; workspace admins and the Global Admin may, as member or
 * admin. A workspace admin may only add active members of another workspace they administer (the
 * people their picker lists); anyone else needs an invitation.
 */
export async function addMember(db: DB, user: UserRow, workspaceId: number, userId: number, role: WorkspaceRole): Promise<WorkspaceMemberDTO> {
  if (!(await administersWorkspace(db, user, workspaceId))) throw forbidden();
  return transaction(db, async (tx) => {
    await getWorkspaceRow(tx, workspaceId);
    const [target] = await tx<{ id: number }[]>`SELECT id FROM users WHERE id = ${userId}`;
    if (!target) throw notFound("User not found");
    if (user.system_role !== "global_admin") {
      const [reachable] = await tx`
        SELECT 1 FROM users u
        JOIN workspace_members wm ON wm.user_id = u.id
        JOIN workspace_members mine ON mine.workspace_id = wm.workspace_id AND mine.user_id = ${user.id} AND mine.role = 'admin'
        WHERE u.id = ${userId} AND u.is_active LIMIT 1`;
      // Reported like a missing user, so other workspaces' people aren't revealed.
      if (!reachable) throw notFound("User not found");
    }
    const [existing] = await tx<MembershipRow[]>`SELECT * FROM workspace_members WHERE workspace_id = ${workspaceId} AND user_id = ${userId}`;
    if (existing) throw conflict("That user is already a member of this workspace");
    await tx`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${workspaceId}, ${userId}, ${role})`;
    if (role === "admin") await raiseToProjectAdmin(tx, workspaceId, userId);
    await writeAudit(tx, user.id, randomUUID(), "workspace_member_added", "workspace", workspaceId, null, { userId, role });
    await announceChange(tx, "workspace", user.id);
    const [ws] = await tx<{ name: string }[]>`SELECT name FROM workspaces WHERE id = ${workspaceId}`;
    await notify(tx, [userId], {
      type: "workspace_member_added",
      entityType: "workspace",
      entityId: workspaceId,
      payload: { workspaceName: ws!.name, role },
      workspaceId,
    });
    return (await listMembers(tx, user, workspaceId)).find((m) => m.userId === userId)!;
  });
}

/** A workspace admin is admin on every project of it: raise the project memberships they already hold. */
async function raiseToProjectAdmin(db: DB, workspaceId: number, userId: number): Promise<void> {
  await db`UPDATE project_members SET role = 'admin'
    WHERE user_id = ${userId} AND role <> 'admin'
      AND project_id IN (SELECT id FROM projects WHERE workspace_id = ${workspaceId})`;
}

/**
 * Changes a member's role. Workspace admins may promote a member; only the Global Admin may
 * demote an admin, and nobody may change their own membership.
 */
export async function updateMemberRole(db: DB, user: UserRow, workspaceId: number, userId: number, role: WorkspaceRole): Promise<WorkspaceMemberDTO> {
  if (!(await administersWorkspace(db, user, workspaceId))) throw forbidden();
  if (userId === user.id) throw badRequest("You can't change your own role on a workspace");
  return transaction(db, async (tx) => {
    const [current] = await tx<MembershipRow[]>`SELECT * FROM workspace_members WHERE workspace_id = ${workspaceId} AND user_id = ${userId}`;
    if (!current) throw notFound("That user is not a member of this workspace");
    if (current.role === role) return (await listMembers(tx, user, workspaceId)).find((m) => m.userId === userId)!;
    if (current.role === "admin" && user.system_role !== "global_admin") {
      throw forbidden("Only the Global Admin can remove a workspace admin");
    }
    await tx`UPDATE workspace_members SET role = ${role} WHERE workspace_id = ${workspaceId} AND user_id = ${userId}`;
    if (role === "admin") await raiseToProjectAdmin(tx, workspaceId, userId);
    await writeAudit(tx, user.id, randomUUID(), "workspace_member_role_changed", "workspace", workspaceId, { userId, role: current.role }, { userId, role });
    await announceChange(tx, "workspace", user.id);
    return (await listMembers(tx, user, workspaceId)).find((m) => m.userId === userId)!;
  });
}

/**
 * Removes a member. The Global Admin may remove anyone; a workspace admin only a plain member.
 * Their project memberships and subscriptions in the workspace go too; tasks keep their owner.
 */
export async function removeMember(db: DB, user: UserRow, workspaceId: number, userId: number): Promise<void> {
  if (!(await administersWorkspace(db, user, workspaceId))) throw forbidden();
  if (userId === user.id) throw badRequest("You can't remove yourself from a workspace");
  await transaction(db, async (tx) => {
    const [current] = await tx<MembershipRow[]>`SELECT * FROM workspace_members WHERE workspace_id = ${workspaceId} AND user_id = ${userId}`;
    if (!current) throw notFound("That user is not a member of this workspace");
    if (current.role === "admin" && user.system_role !== "global_admin") {
      throw forbidden("Only the Global Admin can remove a workspace admin");
    }
    await tx`DELETE FROM project_members WHERE user_id = ${userId}
      AND project_id IN (SELECT id FROM projects WHERE workspace_id = ${workspaceId})`;
    await tx`DELETE FROM subscribers WHERE user_id = ${userId}
      AND project_id IN (SELECT id FROM projects WHERE workspace_id = ${workspaceId})`;
    await tx`DELETE FROM task_subscribers WHERE user_id = ${userId}
      AND task_id IN (SELECT t.id FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.workspace_id = ${workspaceId})`;
    await tx`DELETE FROM workspace_members WHERE workspace_id = ${workspaceId} AND user_id = ${userId}`;
    await writeAudit(tx, user.id, randomUUID(), "workspace_member_removed", "workspace", workspaceId, { userId, role: current.role }, null);
    await announceChange(tx, "workspace", user.id);
  });
}

/**
 * Hands the Global Admin role to another active user. One transaction swaps the roles (the old
 * admin is demoted first, so the single-Global-Admin index never sees two); the old admin becomes
 * an admin member of every workspace so they don't lose access. The new one is told in-app (and by
 * email, following the master switch). Requires the current Global Admin's password.
 */
export async function transferGlobalAdmin(db: DB, from: UserRow, targetUserId: number, password: string, bcryptCost: number): Promise<UserRow> {
  requireSystemAdmin(from);
  if (targetUserId === from.id) throw badRequest("You are already the Global Admin");
  if (!(await verifyPassword(password, from.password_hash, bcryptCost))) {
    throw badRequest("Your password is incorrect");
  }
  return transaction(db, async (tx) => {
    const [target] = await tx<UserRow[]>`SELECT * FROM users WHERE id = ${targetUserId} FOR UPDATE`;
    if (!target) throw notFound("User not found");
    if (!target.is_active) throw conflict("That account is deactivated; reactivate it before transferring the role");
    const [me] = await tx<UserRow[]>`SELECT * FROM users WHERE id = ${from.id} FOR UPDATE`;
    if (me?.system_role !== "global_admin") throw forbidden();
    const [updatedMe] = await tx<UserRow[]>`UPDATE users SET system_role = 'member' WHERE id = ${from.id} RETURNING *`;
    await tx`UPDATE users SET system_role = 'global_admin' WHERE id = ${targetUserId}`;
    await tx`
      INSERT INTO workspace_members (workspace_id, user_id, role)
      SELECT id, ${from.id}, 'admin' FROM workspaces
      ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = 'admin'`;
    await writeAudit(
      tx, from.id, randomUUID(), "global_admin_transferred", "user", targetUserId,
      { globalAdminId: from.id }, { globalAdminId: targetUserId },
    );
    await notify(tx, [targetUserId], {
      type: "global_admin_transferred",
      entityType: "user",
      entityId: targetUserId,
      payload: { fromName: me.display_name },
    });
    await announceChange(tx, "team", from.id);
    return updatedMe!;
  });
}

/** A new user's starting workspace: the inviter's current one, when they may enter it. */
export async function defaultWorkspaceFor(db: DB, user: Pick<UserRow, "id" | "system_role">): Promise<number | null> {
  return currentWorkspaceId(db, user);
}
