import type { ProjectRole } from "@powerscape/shared";
import type { DB } from "../db/sqlite.js";
import { forbidden, notFound } from "../errors.js";
import type { UserRow } from "./authService.js";

const RANK: Record<ProjectRole, number> = { viewer: 1, editor: 2, admin: 3 };

/**
 * Effective project role (PROJECT_PLAN.md §4.1 Access rules): system admins are project
 * admins everywhere; members have their stored role (owners are stored as admins);
 * stakeholders can read.
 */
export function projectRoleFor(db: DB, user: UserRow, projectId: number): ProjectRole | null {
  if (user.system_role === "admin") return "admin";
  const role = db
    .prepare("SELECT role FROM project_members WHERE project_id = ? AND user_id = ?")
    .pluck()
    .get(projectId, user.id) as ProjectRole | undefined;
  if (role) return role;
  const isStakeholder = db
    .prepare("SELECT 1 FROM stakeholders WHERE project_id = ? AND user_id = ?")
    .pluck()
    .get(projectId, user.id);
  return isStakeholder ? "viewer" : null;
}

export function hasRole(role: ProjectRole | null, minimum: ProjectRole): boolean {
  return role !== null && RANK[role] >= RANK[minimum];
}

/**
 * Throws 404 when the project doesn't exist or the user can't see it (so existence
 * isn't leaked), and 403 when they can see it but lack `minimum`.
 */
export function requireProjectRole(db: DB, user: UserRow, projectId: number, minimum: ProjectRole): ProjectRole {
  const exists = db.prepare("SELECT 1 FROM projects WHERE id = ?").pluck().get(projectId);
  const role = exists ? projectRoleFor(db, user, projectId) : null;
  if (!role) throw notFound("Project not found");
  if (!hasRole(role, minimum)) throw forbidden();
  return role;
}

export function requireSystemAdmin(user: UserRow): void {
  if (user.system_role !== "admin") throw forbidden();
}
