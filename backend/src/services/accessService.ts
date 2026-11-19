import type { ProjectRole, WorkspaceRole } from "@powerscape/shared";
import type { DB } from "../db/postgres.js";
import { badRequest, forbidden, HttpError, notFound } from "../errors.js";
import type { UserRow } from "./authService.js";

const RANK: Record<ProjectRole, number> = { viewer: 1, editor: 2, admin: 3 };

/** The user's stored role on a workspace; null when they hold no membership. */
export async function workspaceRoleFor(db: DB, user: UserRow, workspaceId: number | null | undefined): Promise<WorkspaceRole | null> {
  if (workspaceId == null) return null;
  const [row] = await db<{ role: WorkspaceRole }[]>`
    SELECT role FROM workspace_members WHERE workspace_id = ${workspaceId} AND user_id = ${user.id}`;
  return row?.role ?? null;
}

/** Whether the user may enter a workspace: the Global Admin always, members by their membership. */
export async function entersWorkspace(db: DB, user: UserRow, workspaceId: number | null | undefined): Promise<boolean> {
  if (workspaceId == null) return false;
  if (user.system_role === "global_admin") return true;
  return (await workspaceRoleFor(db, user, workspaceId)) !== null;
}

/** Whether the user administers a workspace: the Global Admin, or one of its admin members. */
export async function administersWorkspace(db: DB, user: UserRow, workspaceId: number | null | undefined): Promise<boolean> {
  if (workspaceId == null) return false;
  if (user.system_role === "global_admin") return true;
  return (await workspaceRoleFor(db, user, workspaceId)) === "admin";
}

/** The workspace a project belongs to; null for a personal-board project (or no such project). */
export async function projectWorkspaceId(db: DB, projectId: number): Promise<number | null> {
  const [row] = await db<{ workspace_id: number | null }[]>`SELECT workspace_id FROM projects WHERE id = ${projectId}`;
  return row?.workspace_id ?? null;
}

/** Whether the user administers the workspace a project belongs to (never for a personal board). */
export async function administersProjectWorkspace(db: DB, user: UserRow, projectId: number): Promise<boolean> {
  return administersWorkspace(db, user, await projectWorkspaceId(db, projectId));
}

/** Throws 403 unless the user administers the workspace. */
export async function requireWorkspaceAdmin(db: DB, user: UserRow, workspaceId: number): Promise<void> {
  if (!(await administersWorkspace(db, user, workspaceId))) throw forbidden();
}

/**
 * Effective project role (access rules): a workspace's admins are project admins on every
 * project of that workspace; members have their stored role (owners are stored as admins);
 * subscribers can read. A personal project belongs to its owner alone, and a project in a
 * workspace the user isn't part of is invisible.
 */
export async function projectRoleFor(db: DB, user: UserRow, projectId: number): Promise<ProjectRole | null> {
  const [project] = await db<{ personal_owner_id: number | null; is_backlog: boolean; is_team_board: boolean; workspace_id: number | null }[]>`
    SELECT personal_owner_id, is_backlog, is_team_board, workspace_id FROM projects WHERE id = ${projectId}`;
  if (!project) return null;
  // A personal project is private to its owner, admins included. Owners are editors, not
  // admins: there is nobody to manage (no members, subscribers or links).
  if (project.personal_owner_id != null) return project.personal_owner_id === user.id ? "editor" : null;
  if (project.workspace_id == null || !(await entersWorkspace(db, user, project.workspace_id))) return null;
  // The shared backlog is visible to, and editable by, every member of its workspace.
  if (project.is_backlog) return "editor";
  // The Team board is open to the whole workspace too; its admins keep their admin role.
  if (project.is_team_board && !(await administersWorkspace(db, user, project.workspace_id))) return "editor";
  if (await administersWorkspace(db, user, project.workspace_id)) return "admin";
  const [member] = await db<{ role: ProjectRole }[]>`
    SELECT role FROM project_members WHERE project_id = ${projectId} AND user_id = ${user.id}`;
  if (member) return member.role;
  const [subscriber] = await db`SELECT 1 FROM subscribers WHERE project_id = ${projectId} AND user_id = ${user.id}`;
  return subscriber ? "viewer" : null;
}

export function hasRole(role: ProjectRole | null, minimum: ProjectRole): boolean {
  return role !== null && RANK[role] >= RANK[minimum];
}

/**
 * Throws 404 when the project doesn't exist or the user can't see it (so existence
 * isn't leaked), and 403 when they can see it but lack `minimum`.
 */
export async function requireProjectRole(db: DB, user: UserRow, projectId: number, minimum: ProjectRole): Promise<ProjectRole> {
  const role = await projectRoleFor(db, user, projectId);
  if (!role) throw notFound("Project not found");
  if (!hasRole(role, minimum)) throw forbidden();
  return role;
}

export const RESCHEDULE_FORBIDDEN = "Only the project owner or an admin can reschedule";

/** The 403 for a reschedule the user may not make, naming the project so callers can say who can. */
export class RescheduleForbidden extends HttpError {
  constructor(readonly projectId: number) {
    super(403, RESCHEDULE_FORBIDDEN);
  }
}

/**
 * Throws unless the user may change a roadmap project's dates or its phases' dates: its owner and
 * project admins, its workspace's admins and the Global Admin (all an effective `admin`). Editors
 * keep every other edit, and may still preview a move, which writes nothing. 404 when the project
 * is hidden, 400 for My board and the backlog.
 */
export async function requireReschedule(db: DB, user: UserRow, projectId: number, opts: { preview?: boolean } = {}): Promise<void> {
  const role = await requireProjectRole(db, user, projectId, opts.preview ? "editor" : "viewer");
  await rejectPersonalProject(db, projectId);
  if (!opts.preview && role !== "admin") throw new RescheduleForbidden(projectId);
}

export const ADD_PHASE_FORBIDDEN = "Only the project owner or an admin can add phases";

/** The 403 for adding a phase the user may not add, naming the project so callers can say who can. */
export class AddPhaseForbidden extends HttpError {
  constructor(readonly projectId: number) {
    super(403, ADD_PHASE_FORBIDDEN);
  }
}

/** Settings, team, mail, backups and SSO: Global Admins only. */
export function requireSystemAdmin(user: UserRow): void {
  if (user.system_role !== "global_admin") throw forbidden();
}

export async function isPersonalProject(db: DB, projectId: number): Promise<boolean> {
  const [row] = await db<{ personal: boolean }[]>`SELECT personal_owner_id IS NOT NULL AS personal FROM projects WHERE id = ${projectId}`;
  return row?.personal === true;
}

export async function isTeamBoardProject(db: DB, projectId: number): Promise<boolean> {
  const [row] = await db<{ is_team_board: boolean }[]>`SELECT is_team_board FROM projects WHERE id = ${projectId}`;
  return row?.is_team_board === true;
}

export async function isBacklogProject(db: DB, projectId: number): Promise<boolean> {
  const [row] = await db<{ is_backlog: boolean }[]>`SELECT is_backlog FROM projects WHERE id = ${projectId}`;
  return row?.is_backlog === true;
}

/** For roadmap-only features (project edits, schedule moves, project and phase links). */
export async function rejectPersonalProject(db: DB, projectId: number): Promise<void> {
  if (await isPersonalProject(db, projectId)) throw badRequest("Not available on your personal board");
  if (await isBacklogProject(db, projectId)) throw badRequest("Not available in the shared backlog");
  if (await isTeamBoardProject(db, projectId)) throw badRequest("Not available on the Team board");
}

/**
 * A SQL condition on a `projects` row aliased `p`: the project is one the user can see. Their own
 * My board; in a workspace they may enter, its backlog, and its roadmap projects when they
 * administer the workspace or are a member or subscriber of the project.
 */
export function visibleProjectSql(db: DB, user: UserRow) {
  const isGlobalAdmin = user.system_role === "global_admin";
  return db`(p.personal_owner_id = ${user.id}
    OR (p.workspace_id IS NOT NULL
        AND (${isGlobalAdmin}::boolean OR EXISTS (
              SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = p.workspace_id AND wm.user_id = ${user.id}))
        AND (p.is_backlog OR p.is_team_board OR ${isGlobalAdmin}::boolean
             OR EXISTS (SELECT 1 FROM workspace_members wa
                        WHERE wa.workspace_id = p.workspace_id AND wa.user_id = ${user.id} AND wa.role = 'admin')
             OR EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = ${user.id})
             OR EXISTS (SELECT 1 FROM subscribers ps WHERE ps.project_id = p.id AND ps.user_id = ${user.id}))))`;
}
