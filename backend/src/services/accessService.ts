import type { ProjectRole } from "@powerscape/shared";
import type { DB } from "../db/sqlite.js";
import { badRequest, forbidden, notFound } from "../errors.js";
import type { UserRow } from "./authService.js";

const RANK: Record<ProjectRole, number> = { viewer: 1, editor: 2, admin: 3 };

/**
 * Effective project role (PROJECT_PLAN.md §4.1 Access rules): system admins are project
 * admins everywhere; members have their stored role (owners are stored as admins);
 * subscribers can read. A personal project belongs to its owner alone.
 */
export function projectRoleFor(db: DB, user: UserRow, projectId: number): ProjectRole | null {
  const project = db.prepare("SELECT personal_owner_id, is_backlog FROM projects WHERE id = ?").get(projectId) as
    | { personal_owner_id: number | null; is_backlog: number }
    | undefined;
  if (!project) return null;
  // A personal project is private to its owner, admins included. Owners are editors, not
  // admins: there is nobody to manage (no members, subscribers or links).
  if (project.personal_owner_id != null) return project.personal_owner_id === user.id ? "editor" : null;
  // The shared backlog is visible to, and editable by, every signed-in user.
  if (project.is_backlog === 1) return "editor";
  if (user.system_role === "admin") return "admin";
  const role = db
    .prepare("SELECT role FROM project_members WHERE project_id = ? AND user_id = ?")
    .pluck()
    .get(projectId, user.id) as ProjectRole | undefined;
  if (role) return role;
  const isSubscriber = db
    .prepare("SELECT 1 FROM subscribers WHERE project_id = ? AND user_id = ?")
    .pluck()
    .get(projectId, user.id);
  return isSubscriber ? "viewer" : null;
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

export function isPersonalProject(db: DB, projectId: number): boolean {
  return db.prepare("SELECT personal_owner_id IS NOT NULL FROM projects WHERE id = ?").pluck().get(projectId) === 1;
}

export function isBacklogProject(db: DB, projectId: number): boolean {
  return db.prepare("SELECT is_backlog = 1 FROM projects WHERE id = ?").pluck().get(projectId) === 1;
}

/** For roadmap-only features (project edits, schedule moves, project and phase links). */
export function rejectPersonalProject(db: DB, projectId: number): void {
  if (isPersonalProject(db, projectId)) throw badRequest("Not available on your personal board");
  if (isBacklogProject(db, projectId)) throw badRequest("Not available in the shared backlog");
}
