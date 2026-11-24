import { randomUUID } from "node:crypto";
import type { ArchiveDTO, ArchivedProjectDTO, ArchivedTaskDTO, ProjectRole } from "@powerscape/shared";
import { nowISO, readTransaction, transaction, type DB } from "../db/postgres.js";
import { conflict } from "../errors.js";
import { administersWorkspace, requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite, type PhaseScheduleResult } from "./phaseSchedule.js";
import { getProjectRow, updateProject } from "./projectService.js";
import { getTaskRow, type TaskRow } from "./phaseService.js";
import { applySiblingOrder, leaveLinked, planOrder, requireUnmirrored, saveTask } from "./taskCore.js";

export interface TaskArchiveResult extends PhaseScheduleResult {
  batchId: string;
}

const subtasks = (db: DB, parentId: number) => db<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${parentId} ORDER BY id`;

/**
 * Takes a task off its board: a top-level task with its sub-tasks, or one sub-task out of its
 * parent's list. Nothing is lost: the Archived page can restore it. A linked task is unlinked
 * first (its partner keeps its own copy), as in delete; a sub-task shared with a linked task has
 * to be unlinked by hand.
 */
export async function archiveTask(db: DB, user: UserRow, taskId: number): Promise<TaskArchiveResult> {
  return transaction(db, async (tx) => {
    const before = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, before.project_id, "editor");
    if (before.archived_at !== null) throw conflict("This task is already archived");
    await requireUnmirrored(tx, before);
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, before.project_id);
    const unlinked = await leaveLinked(tx, user.id, batchId, before);
    const archivedAt = nowISO();
    // A sub-task archived on its own earlier keeps its own date, so it stays listed by itself.
    for (const child of await subtasks(tx, taskId)) {
      if (child.archived_at === null) await saveTask(tx, user.id, batchId, child, { archived_at: archivedAt });
    }
    await saveTask(tx, user.id, batchId, await getTaskRow(tx, taskId), { archived_at: archivedAt });
    await applySiblingOrder(tx, user.id, batchId, (await planOrder(tx, before.phase_id, null, undefined, before.parent_id)).moves);
    // Archiving the last open task can complete the phase and unblock its successors.
    return { ...(await completePhaseWrite(w, { touched: [before.phase_id, ...unlinked] })), batchId };
  });
}

/**
 * Puts an archived task back at the end of its phase, with the sub-tasks archived along with it
 * (not those archived on their own before). A sub-task archived on its own goes back to the end of
 * its parent's list, wherever the parent is now; while the parent is archived it comes back as a
 * task of its own.
 */
export async function restoreTask(db: DB, user: UserRow, taskId: number): Promise<TaskArchiveResult> {
  return transaction(db, async (tx) => {
    const before = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, before.project_id, "editor");
    if (before.archived_at === null) throw conflict("This task is not archived");
    const parent = before.parent_id === null ? null : await getTaskRow(tx, before.parent_id);
    if (parent && parent.archived_at === before.archived_at) throw conflict("Restore its parent task instead");
    const batchId = randomUUID();
    const home = parent && parent.archived_at === null ? parent : null;
    const projectId = home?.project_id ?? before.project_id;
    const phaseId = home?.phase_id ?? before.phase_id;
    const w = await beginPhaseWrite(tx, user.id, batchId, projectId);
    const { at } = await planOrder(tx, phaseId, taskId, undefined, home?.id ?? null);
    for (const child of await subtasks(tx, taskId)) {
      if (child.archived_at === before.archived_at) await saveTask(tx, user.id, batchId, child, { archived_at: null });
    }
    await saveTask(tx, user.id, batchId, await getTaskRow(tx, taskId), {
      archived_at: null,
      order_index: at,
      parent_id: home?.id ?? null,
      project_id: projectId,
      phase_id: phaseId,
    });
    // Reopening work can block successors again.
    return { ...(await completePhaseWrite(w, { touched: [before.phase_id, phaseId] })), batchId };
  });
}

/** Whether `user` (holding `role`) may delete an archived task of that project for good. */
function canPurge(role: ProjectRole, project: { personal: boolean; backlog: boolean }): boolean {
  return role === "admin" || project.personal || project.backlog;
}

export async function deleteArchivedTask(db: DB, user: UserRow, taskId: number): Promise<void> {
  await transaction(db, async (tx) => {
    const row = await getTaskRow(tx, taskId);
    const role = await requireProjectRole(tx, user, row.project_id, "editor");
    const project = await getProjectRow(tx, row.project_id);
    if (!canPurge(role, { personal: project.personal_owner_id !== null, backlog: project.is_backlog || project.is_team_board })) {
      await requireProjectRole(tx, user, row.project_id, "admin");
    }
    if (row.archived_at === null) throw conflict("Only archived tasks can be deleted permanently");
    const parent = row.parent_id === null ? null : await getTaskRow(tx, row.parent_id);
    if (parent && parent.archived_at === row.archived_at) throw conflict("Delete its parent task instead");
    for (const child of await subtasks(tx, taskId)) {
      await writeAudit(tx, user.id, randomUUID(), "task_deleted", "task", child.id, child, null);
    }
    await tx`DELETE FROM tasks WHERE id = ${taskId}`;
    await writeAudit(tx, user.id, randomUUID(), "task_deleted", "task", taskId, row, null);
  });
}

export async function restoreProject(db: DB, user: UserRow, projectId: number): Promise<void> {
  await requireProjectRole(db, user, projectId, "admin");
  const project = await getProjectRow(db, projectId);
  if (project.status !== "archived") throw conflict("This project is not archived");
  await updateProject(db, user, projectId, { status: "active" });
}

/** Deletes an archived project with its phases, tasks, members and links. Cannot be undone. */
export async function deleteArchivedProject(db: DB, user: UserRow, projectId: number): Promise<void> {
  await transaction(db, async (tx) => {
    await requireProjectRole(tx, user, projectId, "admin");
    const project = await getProjectRow(tx, projectId);
    if (project.status !== "archived" || project.personal_owner_id !== null || project.is_backlog || project.is_team_board) {
      throw conflict("Only archived projects can be deleted permanently");
    }
    // Tasks first: a task's phase is protected (RESTRICT) while it still has tasks.
    await tx`DELETE FROM tasks WHERE project_id = ${projectId}`;
    await tx`DELETE FROM projects WHERE id = ${projectId}`;
  });
}

/**
 * Everything archived in a workspace that the user can see (its roadmap projects, and tasks in
 * its projects and backlog), plus the user's own archived My board tasks. `workspaceId` is null
 * for a user in no workspace: only their board's tasks are listed.
 */
export async function listArchive(db: DB, user: UserRow, workspaceId: number | null): Promise<ArchiveDTO> {
  const isAdmin = await administersWorkspace(db, user, workspaceId);
  return readTransaction(db, async (db) => {
    const projectRows = await db<
      { id: number; name: string; color: string | null; updated_at: string; task_count: number; my_role: ProjectRole }[]
    >`
      SELECT p.id, p.name, pt.color, p.updated_at,
             (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id)::int AS task_count,
             CASE WHEN ${isAdmin}::boolean THEN 'admin' ELSE COALESCE(m.role, 'viewer') END AS my_role
      FROM projects p
      LEFT JOIN project_tags pt ON pt.id = p.primary_tag_id
      LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = ${user.id}
      LEFT JOIN subscribers s ON s.project_id = p.id AND s.user_id = ${user.id}
      WHERE p.status = 'archived' AND p.personal_owner_id IS NULL AND NOT p.is_backlog
        AND p.workspace_id = ${workspaceId}::int
        AND (${isAdmin}::boolean OR m.role IS NOT NULL OR s.id IS NOT NULL)
      ORDER BY p.updated_at DESC, p.id`;
    const projects: ArchivedProjectDTO[] = projectRows.map((r) => ({
      id: r.id,
      name: r.name,
      color: r.color,
      archivedAt: r.updated_at,
      taskCount: r.task_count,
      myRole: r.my_role,
      canManage: r.my_role === "admin",
    }));

    const taskRows = await db<
      {
        id: number;
        title: string;
        status: ArchivedTaskDTO["status"];
        project_id: number;
        project_name: string;
        phase_name: string;
        is_personal: boolean;
        is_backlog: boolean;
        owner_name: string | null;
        subtask_count: number;
        parent_title: string | null;
        archived_at: string;
        my_role: ProjectRole | null;
      }[]
    >`
      SELECT t.id, t.title, t.status, t.project_id, p.name AS project_name, ph.name AS phase_name,
             (p.personal_owner_id IS NOT NULL) AS is_personal, p.is_backlog, u.display_name AS owner_name,
             (SELECT COUNT(*) FROM tasks c WHERE c.parent_id = t.id)::int AS subtask_count, t.archived_at,
             par.title AS parent_title,
             CASE WHEN ${isAdmin}::boolean THEN 'admin' ELSE m.role END AS my_role
      FROM tasks t
      JOIN projects p ON p.id = t.project_id
      JOIN project_phases ph ON ph.id = t.phase_id
      LEFT JOIN users u ON u.id = t.owner_id
      LEFT JOIN tasks par ON par.id = t.parent_id
      LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = ${user.id}
      -- Sub-tasks archived with their parent come back with it; one archived on its own is listed itself.
      WHERE t.archived_at IS NOT NULL AND (t.parent_id IS NULL OR par.archived_at IS DISTINCT FROM t.archived_at)
        AND p.status <> 'archived'
        AND (p.personal_owner_id = ${user.id}
             OR (p.personal_owner_id IS NULL AND p.workspace_id = ${workspaceId}::int
                 AND (p.is_backlog OR ${isAdmin}::boolean OR m.role IS NOT NULL)))
      ORDER BY t.archived_at DESC, t.id DESC`;
    const tasks: ArchivedTaskDTO[] = taskRows.map((r) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      projectId: r.project_id,
      projectName: r.project_name,
      phaseName: r.phase_name,
      isPersonal: r.is_personal,
      isBacklog: r.is_backlog,
      ownerName: r.owner_name,
      subtaskCount: r.subtask_count,
      parentTitle: r.parent_title,
      archivedAt: r.archived_at,
      canDelete: r.is_personal || r.is_backlog || r.my_role === "admin",
    }));
    return { projects, tasks };
  });
}
