import { randomUUID } from "node:crypto";
import {
  type SystemRole,
  type DependencyDTO,
  type DependencyType,
  type MemberDTO,
  type ProjectCreateInput,
  type ProjectDTO,
  type ProjectDetailDTO,
  type ProjectListDTO,
  type ProjectListItemDTO,
  type ProjectRole,
  type ProjectStatus,
  progressOf,
  projectCreateSchema,
  projectUpdateSchema,
} from "@powerscape/shared";
import { nowISO, readTransaction, transaction, type DB } from "../db/postgres.js";
import { updateTask } from "./taskService.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { administersWorkspace, entersWorkspace, rejectPersonalProject, requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { notifyProjectStatusChange } from "./notificationService.js";
import { requireChainClear, rescheduleChainFrom } from "./projectChain.js";
import { loadProjectTagInfo, NO_TAGS, type ProjectTagInfo } from "./projectTagService.js";
import { requireWorkspaceUser, resolveWorkspace } from "./workspaceService.js";
import { loadCalendar, requireWorkingDates } from "./workspaceSettingsService.js";

export interface ProjectRow {
  id: number;
  owner_id: number;
  name: string;
  description: string;
  primary_tag_id: number | null;
  status: ProjectStatus;
  start_date: string;
  predicted_end_date: string;
  actual_start_date: string | null;
  actual_end_date: string | null;
  personal_owner_id: number | null;
  is_backlog: boolean;
  is_team_board: boolean;
  is_pinned: boolean;
  workspace_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface DependencyRow {
  id: number;
  source_project_id: number;
  target_project_id: number;
  dependency_type: DependencyType;
  lag_days: number;
}

export function toProjectDTO(row: ProjectRow, myRole: ProjectRole, tags: ProjectTagInfo = NO_TAGS): ProjectDTO {
  return {
    id: row.id,
    ownerId: row.owner_id,
    workspaceId: row.workspace_id,
    name: row.name,
    description: row.description,
    color: tags.color,
    tagIds: tags.tagIds,
    primaryTagId: row.primary_tag_id,
    status: row.status,
    startDate: row.start_date,
    predictedEndDate: row.predicted_end_date,
    actualStartDate: row.actual_start_date,
    actualEndDate: row.actual_end_date,
    isPinned: row.is_pinned,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    myRole,
  };
}

/** A project row as its DTO, with its tags and primary colour loaded. */
export async function loadProjectDTO(db: DB, row: ProjectRow, myRole: ProjectRole): Promise<ProjectDTO> {
  return toProjectDTO(row, myRole, (await loadProjectTagInfo(db, [row])).get(row.id));
}

export function toDependencyDTO(row: DependencyRow): DependencyDTO {
  return {
    id: row.id,
    sourceProjectId: row.source_project_id,
    targetProjectId: row.target_project_id,
    type: row.dependency_type,
    lagDays: row.lag_days,
  };
}

export async function getProjectRow(db: DB, id: number): Promise<ProjectRow> {
  const [row] = await db<ProjectRow[]>`SELECT * FROM projects WHERE id = ${id}`;
  if (!row) throw notFound("Project not found");
  return row;
}

/**
 * A workspace's roadmap projects: all of them for anyone who may enter it, none otherwise; with
 * `workspaceId` null (in no workspace) it lists none.
 */
export async function listProjects(db: DB, user: UserRow, includeArchived: boolean, workspaceId: number | null): Promise<ProjectListDTO> {
  if (workspaceId === null || !(await entersWorkspace(db, user, workspaceId))) return { projects: [], dependencies: [] };
  const isAdmin = await administersWorkspace(db, user, workspaceId);
  return readTransaction(db, async (db) => {
    const rows = await db<(ProjectRow & { my_role: ProjectRole })[]>`
      SELECT p.*,
             CASE WHEN ${isAdmin}::boolean THEN 'admin' ELSE COALESCE(m.role, 'viewer') END AS my_role
      FROM projects p
      LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = ${user.id}
      WHERE p.personal_owner_id IS NULL AND NOT p.is_backlog AND NOT p.is_team_board AND p.workspace_id = ${workspaceId}
        AND (${includeArchived}::boolean OR p.status <> 'archived')
      ORDER BY p.start_date, p.id`;

    const visible = new Set(rows.map((r) => r.id));
    const dependencies = (await db<DependencyRow[]>`SELECT * FROM dependencies ORDER BY id`)
      .filter((d) => visible.has(d.source_project_id) && visible.has(d.target_project_id))
      .map(toDependencyDTO);

    // Task roll-up per project (done ÷ all tasks across its phases), so the roadmap can fill bars
    // without loading every project's phases.
    const counts = new Map(
      (
        await db<{ project_id: number; total: number; done: number }[]>`
          SELECT t.project_id, COUNT(*) AS total, COUNT(*) FILTER (WHERE t.status = 'done') AS done
          FROM tasks t JOIN project_phases ph ON ph.id = t.phase_id
          WHERE t.archived_at IS NULL AND ph.start_date IS NOT NULL GROUP BY t.project_id`
      ).map((c) => [c.project_id, { ...c }]),
    );
    const tagInfo = await loadProjectTagInfo(db, rows);
    const projects: ProjectListItemDTO[] = rows.map(({ my_role, ...r }) => {
      const c = counts.get(r.id);
      return {
        ...toProjectDTO(r, my_role, tagInfo.get(r.id)),
        progress: progressOf(c?.done ?? 0, c?.total ?? 0),
      };
    });
    return { projects, dependencies };
  });
}

export async function listMembers(db: DB, projectId: number): Promise<MemberDTO[]> {
  const rows = await db<{ user_id: number; role: ProjectRole; is_owner: boolean; display_name: string; email: string; system_role: SystemRole; is_workspace_admin: boolean }[]>`
    SELECT m.user_id, m.role, (m.user_id = p.owner_id) AS is_owner, u.display_name, u.email, u.system_role,
      (wm.role IS NOT DISTINCT FROM 'admin') AS is_workspace_admin
    FROM project_members m JOIN users u ON u.id = m.user_id JOIN projects p ON p.id = m.project_id
    LEFT JOIN workspace_members wm ON wm.workspace_id = p.workspace_id AND wm.user_id = m.user_id
    WHERE m.project_id = ${projectId} ORDER BY u.display_name, u.id`;
  return rows.map((r) => ({
    userId: r.user_id,
    role: r.role,
    isOwner: r.is_owner,
    displayName: r.display_name,
    email: r.email,
    systemRole: r.system_role,
    isWorkspaceAdmin: r.is_workspace_admin,
  }));
}

/** GET /api/projects/:id: a project the user can read, with its links and members. */
export async function getProjectDetail(db: DB, user: UserRow, projectId: number): Promise<ProjectDetailDTO> {
  const role = await requireProjectRole(db, user, projectId, "viewer");
  return {
    project: await loadProjectDTO(db, await getProjectRow(db, projectId), role),
    dependencies: await listProjectDependencies(db, projectId),
    members: await listMembers(db, projectId),
  };
}

/** GET /api/projects/:id/members: the members of a project the user can read. */
export async function listProjectMembers(db: DB, user: UserRow, projectId: number): Promise<MemberDTO[]> {
  await requireProjectRole(db, user, projectId, "viewer");
  return listMembers(db, projectId);
}

export async function listProjectDependencies(db: DB, projectId: number): Promise<DependencyDTO[]> {
  const rows = await db<DependencyRow[]>`
    SELECT * FROM dependencies WHERE source_project_id = ${projectId} OR target_project_id = ${projectId} ORDER BY id`;
  return rows.map(toDependencyDTO);
}

async function requireActiveUser(db: DB, userId: number): Promise<void> {
  const [user] = await db`SELECT 1 FROM users WHERE id = ${userId} AND is_active`;
  if (!user) throw badRequest("Owner must be an active user");
}

/** A Global Admin, or an admin of the project's workspace, is a project admin everywhere. */
async function effectiveMemberRole(db: DB, projectId: number, userId: number, requested: ProjectRole): Promise<ProjectRole> {
  const [row] = await db<{ system_role: string; role: string | null }[]>`
    SELECT u.system_role, wm.role FROM users u
    LEFT JOIN projects p ON p.id = ${projectId}
    LEFT JOIN workspace_members wm ON wm.workspace_id = p.workspace_id AND wm.user_id = u.id
    WHERE u.id = ${userId}`;
  return row && (row.system_role === "global_admin" || row.role === "admin") ? "admin" : requested;
}

/** Adds a member or changes their role. */
async function upsertMember(db: DB, projectId: number, userId: number, requested: ProjectRole): Promise<void> {
  const role = await effectiveMemberRole(db, projectId, userId, requested);
  await db`
    INSERT INTO project_members (project_id, user_id, role) VALUES (${projectId}, ${userId}, ${role})
    ON CONFLICT (project_id, user_id) DO UPDATE SET role = excluded.role`;
}

/** Audit snapshot of a membership, for the project's activity log. */
interface MemberSnapshot {
  project_id: number;
  user_id: number;
  role: ProjectRole;
}

async function memberSnapshot(db: DB, projectId: number, userId: number): Promise<MemberSnapshot | null> {
  const [row] = await db<MemberSnapshot[]>`
    SELECT project_id, user_id, role FROM project_members WHERE project_id = ${projectId} AND user_id = ${userId}`;
  return row ?? null;
}

/**
 * Adds a member or changes their role, audited in `batchId` for the activity log (members aren't
 * undoable, so the batch must hold no undoable rows). Nothing is written when the role is unchanged.
 */
async function upsertMemberAudited(db: DB, actorId: number, batchId: string, projectId: number, userId: number, requested: ProjectRole): Promise<void> {
  const role = await effectiveMemberRole(db, projectId, userId, requested);
  const before = await memberSnapshot(db, projectId, userId);
  if (before?.role === role) return;
  await upsertMember(db, projectId, userId, role);
  const after: MemberSnapshot = { project_id: projectId, user_id: userId, role };
  await writeAudit(db, actorId, batchId, before ? "member_updated" : "member_added", "project_member", userId, before, after);
}

export const CREATE_PROJECT_FORBIDDEN = "Only a workspace admin can create projects";

/** Creates a project in `workspaceId` (an explicit one the caller has entered), else the current workspace. */
export async function createProject(db: DB, user: UserRow, input: ProjectCreateInput, explicitWorkspaceId?: number): Promise<ProjectDTO> {
  const data = projectCreateSchema.parse(input);
  const ownerId = data.ownerId ?? user.id;

  return transaction(db, async (tx) => {
    const workspaceId = await resolveWorkspace(tx, user, explicitWorkspaceId);
    if (workspaceId === null) throw badRequest("Join a workspace before creating a project");
    // Only the workspace's admins (and the Global Admin) start projects; members join them.
    if (!(await administersWorkspace(tx, user, workspaceId))) throw forbidden(CREATE_PROJECT_FORBIDDEN);
    await requireActiveUser(tx, ownerId);
    // The owner must be a member of the workspace (the Global Admin excepted).
    await requireWorkspaceUser(tx, ownerId, workspaceId, "The owner");
    requireWorkingDates(await loadCalendar(tx, workspaceId), "Projects", data.startDate, data.predictedEndDate);
    const [created] = await tx<{ id: number }[]>`
      INSERT INTO projects (owner_id, name, description, status, start_date, predicted_end_date, actual_start_date, is_pinned, workspace_id)
      VALUES (${ownerId}, ${data.name}, ${data.description}, ${data.status}, ${data.startDate},
              ${data.predictedEndDate}, ${data.status === "active" ? nowISO().slice(0, 10) : null}, ${data.isPinned ?? false}, ${workspaceId})
      RETURNING id`;
    const id = created!.id;
    // The owner is always a project admin; so is the creator, so they can keep managing it.
    await upsertMember(tx, id, ownerId, "admin");
    if (user.id !== ownerId) await upsertMember(tx, id, user.id, "admin");
    const row = await getProjectRow(tx, id);
    await writeAudit(tx, user.id, randomUUID(), "project_created", "project", id, null, toProjectDTO(row, "admin"));
    return loadProjectDTO(tx, row, await requireProjectRole(tx, user, id, "viewer"));
  });
}

const PROJECT_COLUMNS = {
  name: "name",
  description: "description",
  status: "status",
  ownerId: "owner_id",
  isPinned: "is_pinned",
  actualStartDate: "actual_start_date",
  actualEndDate: "actual_end_date",
} as const;

export async function updateProject(db: DB, user: UserRow, projectId: number, input: unknown): Promise<ProjectDTO> {
  const data = projectUpdateSchema.parse(input);

  return transaction(db, async (tx) => {
    const role = await requireProjectRole(tx, user, projectId, "editor");
    await rejectPersonalProject(tx, projectId);
    if ((data.ownerId !== undefined || data.status === "archived") && role !== "admin") {
      await requireProjectRole(tx, user, projectId, "admin");
    }
    const [before] = await tx<ProjectRow[]>`SELECT * FROM projects WHERE id = ${projectId} FOR UPDATE`;
    if (!before) throw notFound("Project not found");
    const changes: Record<string, string | number | boolean | null> = {};
    for (const [key, column] of Object.entries(PROJECT_COLUMNS)) {
      const value = data[key as keyof typeof data];
      if (value !== undefined) changes[column] = value as string | number | boolean | null;
    }
    const batchId = randomUUID();
    if (data.ownerId !== undefined) {
      await requireActiveUser(tx, data.ownerId);
      await requireWorkspaceUser(tx, data.ownerId, before.workspace_id, "The owner");
      await upsertMemberAudited(tx, user.id, batchId, projectId, data.ownerId, "admin");
    }
    // Starting or completing a project records the day it happened; moving it back clears that day,
    // so the roadmap draws it at its planned dates again. An explicit date in the update wins.
    const today = nowISO().slice(0, 10);
    const starting = (data.status === "active" || data.status === "completed") && before.status === "planning";
    if (data.status !== undefined && data.status !== before.status) {
      if (data.actualStartDate === undefined) {
        if (data.status === "active" && before.status === "planning" && !before.actual_start_date) changes.actual_start_date = today;
        if (data.status === "planning" && before.actual_start_date) changes.actual_start_date = null;
      }
      if (data.actualEndDate === undefined) {
        if (data.status === "completed" && !before.actual_end_date) changes.actual_end_date = today;
        if ((data.status === "planning" || data.status === "active") && before.actual_end_date) changes.actual_end_date = null;
      }
    }
    if (Object.keys(changes).length > 0) {
      changes.updated_at = nowISO();
      await tx`UPDATE projects SET ${tx(changes, Object.keys(changes))} WHERE id = ${projectId}`;
    }
    const after = await getProjectRow(tx, projectId);
    // Checked with its new dates (the day it was completed); a refusal rolls the change back.
    if (starting) await requireChainClear(tx, user, batchId, after, data.breakChains === true);
    await writeAudit(tx, user.id, batchId, "project_updated", "project", projectId, toProjectDTO(before, role), toProjectDTO(after, role));
    // Dependents follow the day it really finished: completing it, reopening it or changing that day
    // moves them. Starting it pushes back those not yet started that begin before it ends.
    const finishedOn = (r: ProjectRow) => (r.status === "completed" ? r.actual_end_date : null);
    if ((starting || finishedOn(before) !== finishedOn(after)) && after.status !== "archived") {
      await rescheduleChainFrom(tx, user.id, batchId, projectId, before);
    }
    await notifyProjectStatusChange(tx, user.id, before, after);
    return loadProjectDTO(tx, after, await requireProjectRole(tx, user, projectId, "viewer"));
  });
}

export async function addMember(
  db: DB,
  user: UserRow,
  projectId: number,
  userId: number,
  role: ProjectRole,
  keepExisting = false,
): Promise<MemberDTO[]> {
  return transaction(db, async (tx) => {
    await requireProjectRole(tx, user, projectId, "admin");
    const [exists] = await tx`SELECT 1 FROM users WHERE id = ${userId} AND is_active`;
    if (!exists) throw badRequest("User not found or inactive");
    const project = await getProjectRow(tx, projectId);
    await requireWorkspaceUser(tx, userId, project.workspace_id, "That user");
    // A drop of a member chip adds people; it never changes the role of someone already on the project.
    if (keepExisting && (project.owner_id === userId || (await memberSnapshot(tx, projectId, userId)))) return listMembers(tx, projectId);
    if (project.owner_id === userId && role !== "admin") throw conflict("The owner is always a project admin");
    await upsertMemberAudited(tx, user.id, randomUUID(), projectId, userId, role);
    return listMembers(tx, projectId);
  });
}

/**
 * Removes a member from a project. With `reassignTo`, the open and finished tasks they own in the
 * project (sub-tasks included, archived ones left alone) go to that member first, through the
 * normal task update so the new owner is notified and the change is logged. Roadmap tasks always
 * have an owner, so there is no unassigned state to move them to.
 */
export async function removeMember(db: DB, user: UserRow, projectId: number, userId: number, reassignTo?: number): Promise<MemberDTO[]> {
  return transaction(db, async (tx) => {
    await requireProjectRole(tx, user, projectId, "admin");
    const project = await getProjectRow(tx, projectId);
    if (project.owner_id === userId) throw conflict("Transfer ownership before removing the owner");
    if (reassignTo !== undefined) {
      if (reassignTo === userId) throw badRequest("Choose someone other than the member being removed");
      if (project.owner_id !== reassignTo && !(await memberSnapshot(tx, projectId, reassignTo))) {
        throw badRequest("Tasks can only be reassigned to a member of the project");
      }
      const owned = await tx<{ id: number }[]>`
        SELECT id FROM tasks WHERE project_id = ${projectId} AND owner_id = ${userId} AND archived_at IS NULL ORDER BY id`;
      for (const { id } of owned) await updateTask(tx, user, id, { ownerId: reassignTo });
    }
    const before = await memberSnapshot(tx, projectId, userId);
    if (before) {
      await tx`DELETE FROM project_members WHERE project_id = ${projectId} AND user_id = ${userId}`;
      await writeAudit(tx, user.id, randomUUID(), "member_removed", "project_member", userId, before, null);
    }
    return listMembers(tx, projectId);
  });
}
