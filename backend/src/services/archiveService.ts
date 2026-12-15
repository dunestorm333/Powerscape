import { randomUUID } from "node:crypto";
import type { ArchiveDTO, ArchivedPhaseDTO, ArchivedProjectDTO, ArchivedTaskDTO, ProjectRole } from "@powerscape/shared";
import { nowISO, readTransaction, transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, forbidden } from "../errors.js";
import { administersWorkspace, hasRole, projectRoleFor, requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite, loadPhaseDependencies, type PhaseScheduleResult } from "./phaseSchedule.js";
import { getProjectRow, updateProject, type ProjectRow } from "./projectService.js";
import { compactPhaseOrder, getPhaseRow, getTaskRow, writePhaseRow, type PhaseRow, type TaskRow } from "./phaseService.js";
import { applySiblingOrder, leaveLinked, linkGroup, planOrder, requireUnmirrored, saveTask } from "./taskCore.js";
import { reopenDoneParent } from "./taskService.js";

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
    await requireLivePhase(tx, before);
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
    // An open sub-task back under a Done task sends it to Review, as a new one would.
    if (home && before.status !== "done") await reopenDoneParent(tx, user.id, batchId, home.id);
    // Reopening work can block successors again.
    return { ...(await completePhaseWrite(w, { touched: [before.phase_id, phaseId] })), batchId };
  });
}

/**
 * A task in an archived phase stays archived until the phase is back: one archived along with the
 * phase (same timestamp) goes back with it, and one archived on its own before has nowhere to go.
 */
async function requireLivePhase(tx: DB, task: TaskRow): Promise<void> {
  const phase = await getPhaseRow(tx, task.phase_id, { archived: true });
  if (phase.archived_at === null) return;
  if (phase.archived_at === task.archived_at) throw conflict(`It was archived with its phase: restore the phase “${phase.name}” instead`);
  throw conflict(`Its phase “${phase.name}” is archived. Restore the phase first.`);
}

export const PURGE_FORBIDDEN = "Only a workspace admin can delete archived items permanently";

/**
 * Whether the user may delete an archived task, phase or project of that project for good: the
 * workspace's admins and the Global Admin; on the Personal Board, its owner (nobody else can see it).
 */
async function canPurge(db: DB, user: UserRow, project: ProjectRow): Promise<boolean> {
  if (project.personal_owner_id !== null) return project.personal_owner_id === user.id;
  return administersWorkspace(db, user, project.workspace_id);
}

async function requirePurge(db: DB, user: UserRow, project: ProjectRow): Promise<void> {
  if (!(await canPurge(db, user, project))) throw forbidden(PURGE_FORBIDDEN);
}

export async function deleteArchivedTask(db: DB, user: UserRow, taskId: number): Promise<void> {
  await transaction(db, async (tx) => {
    const row = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, row.project_id, "editor");
    await requirePurge(tx, user, await getProjectRow(tx, row.project_id));
    if (row.archived_at === null) throw conflict("Only archived tasks can be deleted permanently");
    const parent = row.parent_id === null ? null : await getTaskRow(tx, row.parent_id);
    if (parent && parent.archived_at === row.archived_at) throw conflict("Delete its parent task instead");
    const phase = await getPhaseRow(tx, row.phase_id, { archived: true });
    if (phase.archived_at !== null && phase.archived_at === row.archived_at) throw conflict("It was archived with its phase: delete the phase instead");
    for (const child of await subtasks(tx, taskId)) {
      await writeAudit(tx, user.id, randomUUID(), "task_deleted", "task", child.id, child, null);
    }
    await tx`DELETE FROM tasks WHERE id = ${taskId}`;
    await writeAudit(tx, user.id, randomUUID(), "task_deleted", "task", taskId, row, null);
  });
}

// ---- Phases ----

export interface PhaseArchiveResult extends PhaseScheduleResult {
  batchId: string;
}

/**
 * Takes a whole phase off every view: the phase and every task and sub-task still on it are
 * archived with one timestamp, each task keeping its status, owner, tags, sub-tasks, reminders,
 * blockers and comments exactly as they are. Tasks archived on their own before keep their own
 * timestamp, so restoring the phase leaves them archived. Same rights as deleting a phase
 * (editors). One undoable batch.
 *
 * What it does to the rest of the project, all reversed by a restore:
 * - Order: the other phases close the gap; the archived phase keeps its order_index as the place
 *   it goes back to.
 * - Links: its phase dependencies are kept but take no part while it is archived, so phases that
 *   waited on it (or on a chain through it) are no longer blocked by it, and auto-shift neither
 *   pushes it nor pushes anything from it. Tasks waiting on the phase stop waiting: with every
 *   task archived it reads as done, as an archived blocker task does.
 * - Dates: the phase keeps its dates. The project's dates stay as they are (phases never shrink
 *   a project), and a project move carries an archived phase along like any other, so it comes
 *   back in the same place relative to its project.
 * - Linked tasks: a link between two tasks of the phase is kept; a link to a task in another phase
 *   ends first, as when one task is archived (the partner keeps its own copy of the sub-tasks).
 * - The Team Board: an unscheduled phase leaves the board with its tasks, and comes back
 *   to it when restored.
 */
export async function archivePhase(db: DB, user: UserRow, phaseId: number): Promise<PhaseArchiveResult> {
  return transaction(db, async (tx) => {
    const before = await getPhaseRow(tx, phaseId, { archived: true });
    await requireProjectRole(tx, user, before.project_id, "editor");
    if (before.archived_at !== null) throw conflict("This phase is already archived");
    const project = await getProjectRow(tx, before.project_id);
    if (project.is_backlog) throw badRequest("The backlog's phase can't be archived");
    if (project.personal_owner_id !== null) {
      const [other] = await tx`
        SELECT 1 FROM project_phases WHERE project_id = ${project.id} AND id <> ${phaseId} AND archived_at IS NULL LIMIT 1`;
      if (!other) throw conflict("Personal Board needs at least one column");
    }
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, before.project_id);
    const archivedAt = nowISO();
    // The phase is audited first: it is the subject of the batch in the activity log.
    const after: PhaseRow = { ...before, archived_at: archivedAt, updated_at: archivedAt };
    await writePhaseRow(tx, after);
    await writeAudit(tx, user.id, batchId, "phase_updated", "phase", phaseId, before, after);
    const touched = new Set<number>();
    const cards = await tx<TaskRow[]>`
      SELECT * FROM tasks WHERE phase_id = ${phaseId} AND parent_id IS NULL AND archived_at IS NULL ORDER BY order_index, id`;
    const inPhase = new Set(cards.map((c) => c.id));
    for (const card of cards) {
      // A link stays only when its whole group is archived together.
      const group = await linkGroup(tx, card);
      if (group.some((t) => !inPhase.has(t.id))) {
        for (const id of await leaveLinked(tx, user.id, batchId, card)) touched.add(id);
      }
    }
    // Every task and sub-task still on it: sub-tasks first, then their parents (as for one task).
    const open = await tx<TaskRow[]>`
      SELECT * FROM tasks WHERE phase_id = ${phaseId} AND archived_at IS NULL ORDER BY parent_id NULLS LAST, order_index, id`;
    for (const task of open) await saveTask(tx, user.id, batchId, task, { archived_at: archivedAt });
    await compactPhaseOrder(tx, user.id, batchId, before.project_id);
    touched.delete(phaseId);
    // Phases that waited on it may be unblocked now.
    return { ...(await completePhaseWrite(w, { touched })), batchId };
  });
}

/**
 * Brings an archived phase back to its place in its project's order (or the end, when the
 * project has fewer phases now), with exactly the tasks and sub-tasks archived along with it, as
 * they were. Tasks archived on their own before the phase stay archived. Its links count again:
 * when it is scheduled, phases are pushed later where a link is now broken (its predecessors may
 * have moved meanwhile), as when a link is added; and phases that wait on it may be blocked again.
 * Editors; not while its project is archived. One undoable batch.
 */
export async function restorePhase(db: DB, user: UserRow, phaseId: number): Promise<PhaseArchiveResult> {
  return transaction(db, async (tx) => {
    const before = await getPhaseRow(tx, phaseId, { archived: true });
    await requireProjectRole(tx, user, before.project_id, "editor");
    if (before.archived_at === null) throw conflict("This phase is not archived");
    const project = await getProjectRow(tx, before.project_id);
    if (project.status === "archived") throw conflict("Its project is archived. Restore the project first.");
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, before.project_id);
    const live = await tx<PhaseRow[]>`
      SELECT * FROM project_phases WHERE project_id = ${before.project_id} AND archived_at IS NULL ORDER BY order_index DESC, id DESC`;
    const at = Math.min(before.order_index, live.length);
    // Make room: the phases from its place on move one along.
    for (const row of live) {
      if (row.order_index < at) continue;
      const moved = { ...row, order_index: row.order_index + 1, updated_at: nowISO() };
      await writePhaseRow(tx, moved);
      await writeAudit(tx, user.id, batchId, "phase_updated", "phase", row.id, row, moved);
    }
    const after: PhaseRow = { ...before, archived_at: null, order_index: at, updated_at: nowISO() };
    await writePhaseRow(tx, after);
    await writeAudit(tx, user.id, batchId, "phase_updated", "phase", phaseId, before, after);
    // Matched in SQL, so the timestamps compare as timestamps. Parents first, as for one task.
    const tasks = await tx<TaskRow[]>`
      SELECT t.* FROM tasks t
      WHERE t.phase_id = ${phaseId} AND t.archived_at = ${before.archived_at}::timestamptz
      ORDER BY t.parent_id NULLS FIRST, t.order_index, t.id`;
    for (const task of tasks) await saveTask(tx, user.id, batchId, task, { archived_at: null });
    // Re-check the finish -> start links it is part of: from its predecessors (which may push it),
    // then from itself (which may push the phases that wait on it).
    let shiftFrom: number[] = [];
    if (before.start_date !== null) {
      const links = await loadPhaseDependencies(tx, before.project_id);
      shiftFrom = [...links.filter((d) => d.targetPhaseId === phaseId).map((d) => d.sourcePhaseId), phaseId];
    }
    return { ...(await completePhaseWrite(w, { touched: [phaseId], shiftFrom })), batchId };
  });
}

/**
 * Deletes an archived phase for good, with the tasks archived along with it and any archived on
 * their own before that are still in it (they have no phase to go back to). Cannot be undone.
 * Project admins; on the Personal Board and the Team Board, anyone who can edit it.
 */
export async function deleteArchivedPhase(db: DB, user: UserRow, phaseId: number): Promise<void> {
  await transaction(db, async (tx) => {
    const phase = await getPhaseRow(tx, phaseId, { archived: true });
    await requireProjectRole(tx, user, phase.project_id, "editor");
    await requirePurge(tx, user, await getProjectRow(tx, phase.project_id));
    if (phase.archived_at === null) throw conflict("Only archived phases can be deleted permanently");
    for (const task of await tx<TaskRow[]>`SELECT * FROM tasks WHERE phase_id = ${phaseId} ORDER BY parent_id NULLS LAST, id`) {
      await writeAudit(tx, user.id, randomUUID(), "task_deleted", "task", task.id, task, null);
    }
    // Tasks first: a task's phase is protected (RESTRICT) while it still has tasks. Its links and
    // the tasks waiting on it lose those links (ON DELETE CASCADE).
    await tx`DELETE FROM tasks WHERE phase_id = ${phaseId}`;
    await tx`DELETE FROM project_phases WHERE id = ${phaseId}`;
    await writeAudit(tx, user.id, randomUUID(), "phase_deleted", "phase", phaseId, phase, null);
  });
}

// ---- Projects ----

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
    await requirePurge(tx, user, project);
    if (project.status !== "archived" || project.personal_owner_id !== null || project.is_backlog || project.is_team_board) {
      throw conflict("Only archived projects can be deleted permanently");
    }
    // Tasks first: a task's phase is protected (RESTRICT) while it still has tasks.
    await tx`DELETE FROM tasks WHERE project_id = ${projectId}`;
    await tx`DELETE FROM projects WHERE id = ${projectId}`;
  });
}

/**
 * Everything archived in a workspace that the user can see (its roadmap projects, and phases and
 * tasks in its projects, backlog and Team Board), plus the user's own archived Personal Board
 * columns and tasks. `workspaceId` is null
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
      canDelete: isAdmin,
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
        phase_archived: boolean;
      }[]
    >`
      SELECT t.id, t.title, t.status, t.project_id, p.name AS project_name, ph.name AS phase_name,
             (ph.archived_at IS NOT NULL) AS phase_archived,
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
      -- Likewise tasks archived with their phase are listed as the phase.
      WHERE t.archived_at IS NOT NULL AND (t.parent_id IS NULL OR par.archived_at IS DISTINCT FROM t.archived_at)
        AND ph.archived_at IS DISTINCT FROM t.archived_at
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
      canDelete: r.is_personal || isAdmin,
      phaseArchived: r.phase_archived,
    }));

    // Archived phases of the projects and boards listed above (not of archived projects, which
    // come back with their project), with the top-level tasks archived along with them.
    const phaseRows = await db<
      {
        id: number;
        name: string;
        project_id: number;
        project_name: string;
        is_personal: boolean;
        is_team_board: boolean;
        is_backlog: boolean;
        start_date: string | null;
        end_date: string | null;
        archived_at: string;
        task_count: number;
      }[]
    >`
      SELECT ph.id, ph.name, ph.project_id, p.name AS project_name, (p.personal_owner_id IS NOT NULL) AS is_personal,
             p.is_team_board, p.is_backlog, ph.start_date, ph.end_date, ph.archived_at,
             (SELECT COUNT(*) FROM tasks t WHERE t.phase_id = ph.id AND t.parent_id IS NULL AND t.archived_at = ph.archived_at)::int AS task_count
      FROM project_phases ph
      JOIN projects p ON p.id = ph.project_id
      WHERE ph.archived_at IS NOT NULL AND p.status <> 'archived'
        AND (p.personal_owner_id = ${user.id} OR (p.personal_owner_id IS NULL AND p.workspace_id = ${workspaceId}::int))
      ORDER BY ph.archived_at DESC, ph.id DESC`;
    const phases: ArchivedPhaseDTO[] = [];
    for (const r of phaseRows) {
      const role = await projectRoleFor(db, user, r.project_id);
      if (role === null) continue;
      phases.push({
        id: r.id,
        name: r.name,
        projectId: r.project_id,
        projectName: r.project_name,
        place: r.is_personal ? "board" : r.is_team_board ? "team-board" : "roadmap",
        // the Personal Board's columns keep a placeholder start; they have no dates.
        startDate: r.is_personal ? null : r.start_date,
        endDate: r.is_personal ? null : r.end_date,
        taskCount: r.task_count,
        archivedAt: r.archived_at,
        canRestore: hasRole(role, "editor"),
        canDelete: hasRole(role, "editor") && (r.is_personal || isAdmin),
      });
    }
    return { projects, phases, tasks };
  });
}
