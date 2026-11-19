import { randomUUID } from "node:crypto";
import {
  defaultPhaseDates,
  phaseEscalation,
  incompleteUpstream,
  isPhaseComplete,
  phaseCreateSchema,
  phaseProgress,
  phaseReorderSchema,
  phaseUpdateSchema,
  projectProgress,
  dueStatus,
  type PhaseDTO,
  type PhaseDependencyDTO,
  type PhaseListDTO,
  type TaskDTO,
  type TaskStatus,
} from "@powerscape/shared";
import { nowISO, readTransaction, single, transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { personalZone, projectZone, workspaceNow, workspaceToday, workspaceZone } from "./workspaceTime.js";
import { loadCommentSummaries, NO_COMMENTS, type CommentSummary } from "./commentSummary.js";
import { currentViewerId } from "./requestContext.js";
import { isPersonalProject, projectWorkspaceId, requireProjectRole, requireReschedule } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { deletePhaseDependency, type PhaseDependencyRow } from "./phaseDependencyService.js";
import {
  beginPhaseWrite,
  completePhaseWrite,
  extendProjectStart,
  requireUnblocked,
  type PhaseScheduleResult,
} from "./phaseSchedule.js";
import { getProjectRow } from "./projectService.js";
import { loadCalendar, requireWorkingDates } from "./workspaceSettingsService.js";

export interface PhaseRow {
  id: number;
  project_id: number;
  name: string;
  description: string;
  order_index: number;
  start_date: string;
  end_date: string | null;
  unblocked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskRow {
  id: number;
  project_id: number;
  phase_id: number;
  parent_id: number | null;
  order_index: number;
  /** Null only in the shared backlog. */
  owner_id: number | null;
  title: string;
  description: string;
  status: TaskStatus;
  is_pinned: boolean;
  /** "YYYY-MM-DDTHH:mm" in the workspace's time zone; top-level tasks only. */
  reminder_at: string | null;
  /** The reminder_at value that already notified the owner; a different reminder arms it again. */
  reminder_sent_for: string | null;
  /** The task this one shares its sub-task list with (set on both tasks of a link); null when not linked. */
  linked_with_id: number | null;
  /** The mirrored sub-task in the linked partner's list (sub-tasks of linked tasks only). */
  twin_id: number | null;
  completed_at: string | null;
  /** Set while the task is archived (sub-tasks share their parent's); archived tasks are off every board. */
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export const TASK_COLUMNS = [
  "id",
  "project_id",
  "phase_id",
  "parent_id",
  "order_index",
  "owner_id",
  "title",
  "description",
  "status",
  "is_pinned",
  "reminder_at",
  "reminder_sent_for",
  "linked_with_id",
  "twin_id",
  "completed_at",
  "archived_at",
  "created_at",
  "updated_at",
] as const satisfies readonly (keyof TaskRow)[];

export const PHASE_COLUMNS = [
  "id",
  "project_id",
  "name",
  "description",
  "order_index",
  "start_date",
  "end_date",
  "unblocked_at",
  "created_at",
  "updated_at",
] as const satisfies readonly (keyof PhaseRow)[];

// ---- Rows ----

export async function getPhaseRow(db: DB, id: number): Promise<PhaseRow> {
  const [row] = await db<PhaseRow[]>`SELECT * FROM project_phases WHERE id = ${id}`;
  if (!row) throw notFound("Phase not found");
  return row;
}

export async function getTaskRow(db: DB, id: number): Promise<TaskRow> {
  const [row] = await db<TaskRow[]>`SELECT * FROM tasks WHERE id = ${id}`;
  if (!row) throw notFound("Task not found");
  return row;
}

export async function insertPhaseRow(db: DB, row: PhaseRow): Promise<void> {
  await db`INSERT INTO project_phases ${db(row, PHASE_COLUMNS)}`;
}

export async function writePhaseRow(db: DB, row: PhaseRow): Promise<void> {
  await db`UPDATE project_phases SET ${db(row, PHASE_COLUMNS)} WHERE id = ${row.id}`;
}

/** Inserts a task row; a null id is assigned by the database. Returns the id. */
export async function insertTaskRow(db: DB, row: TaskRow): Promise<number> {
  const columns = row.id === null ? TASK_COLUMNS.filter((c) => c !== "id") : TASK_COLUMNS;
  const [inserted] = await db<{ id: number }[]>`INSERT INTO tasks ${db(row, columns)} RETURNING id`;
  return inserted!.id;
}

export async function writeTaskRow(db: DB, row: TaskRow): Promise<void> {
  await db`UPDATE tasks SET ${db(row, TASK_COLUMNS)} WHERE id = ${row.id}`;
}

// ---- Dependencies, progress and DTOs ----

async function loadDependencies(db: DB, projectId: number): Promise<PhaseDependencyDTO[]> {
  const rows = await db<{ id: number; source_phase_id: number; target_phase_id: number }[]>`
    SELECT d.id, d.source_phase_id, d.target_phase_id FROM phase_dependencies d
    JOIN project_phases p ON p.id = d.target_phase_id WHERE p.project_id = ${projectId} ORDER BY d.id`;
  return rows.map((d) => ({ id: d.id, sourcePhaseId: d.source_phase_id, targetPhaseId: d.target_phase_id }));
}

/** The incomplete phases upstream of `phaseId` (whole chain, direct ones first), for "Waiting on". */
export function waitingOn(
  phaseId: number,
  dependencies: readonly PhaseDependencyDTO[],
  phases: ReadonlyMap<number, { name: string; complete: boolean }>,
): { ids: number[]; names: string[]; indirectIds: number[] } {
  const up = incompleteUpstream(phaseId, dependencies, new Map([...phases].map(([id, p]) => [id, p.complete])));
  return {
    ids: up.map((u) => u.phaseId),
    names: up.map((u) => phases.get(u.phaseId)!.name),
    indirectIds: up.filter((u) => !u.direct).map((u) => u.phaseId),
  };
}

/** Tag ids per task, sorted, in one query (no entry for untagged tasks). */
export async function loadTaskTagIds(db: DB, taskIds: readonly number[]): Promise<Map<number, number[]>> {
  const byTask = new Map<number, number[]>();
  if (taskIds.length === 0) return byTask;
  const rows = await db<{ task_id: number; tag_id: number }[]>`
    SELECT task_id, tag_id FROM task_tags WHERE task_id = ANY(${taskIds as number[]}::int[]) ORDER BY tag_id`;
  for (const r of rows) {
    const list = byTask.get(r.task_id);
    if (list) list.push(r.tag_id);
    else byTask.set(r.task_id, [r.tag_id]);
  }
  return byTask;
}

/**
 * DTOs for many tasks with their tags, backlog placement and comment state batch-loaded. Comment
 * unread state is for the request's signed-in user (`currentViewerId`), or `viewerId` when given.
 */
export async function toTaskDTOs(db: DB, rows: readonly TaskRow[], viewerId: number | null = currentViewerId()): Promise<TaskDTO[]> {
  const tags = await loadTaskTagIds(db, rows.map((r) => r.id));
  const projects = await taskProjectContext(db, rows.map((r) => r.project_id));
  const comments = await loadCommentSummaries(db, rows, viewerId);
  return rows.map((r) => {
    const p = projects.get(r.project_id);
    return toTaskDTO(r, tags.get(r.id) ?? [], p?.now, p?.isBacklog ?? false, comments.get(r.id), p?.workspaceId ?? null);
  });
}

/** Per project: whether it is a backlog, its workspace, and "now" in its time zone (for due status). */
export async function taskProjectContext(
  db: DB,
  projectIds: readonly number[],
): Promise<Map<number, { isBacklog: boolean; workspaceId: number | null; now: string }>> {
  const ids = [...new Set(projectIds)];
  const result = new Map<number, { isBacklog: boolean; workspaceId: number | null; now: string }>();
  if (ids.length === 0) return result;
  const rows = await db<{ id: number; is_backlog: boolean; workspace_id: number | null; personal_owner_id: number | null }[]>`
    SELECT id, is_backlog, workspace_id, personal_owner_id FROM projects WHERE id = ANY(${ids}::int[])`;
  const date = new Date();
  for (const r of rows) {
    const zone = r.workspace_id !== null ? await workspaceZone(db, r.workspace_id) : await personalZone(db, r.personal_owner_id);
    result.set(r.id, { isBacklog: r.is_backlog, workspaceId: r.workspace_id, now: workspaceNow(zone, date) });
  }
  return result;
}

/** The DTO of one task, as it is now. */
export async function taskDTO(db: DB, id: number): Promise<TaskDTO> {
  return (await toTaskDTOs(db, [await getTaskRow(db, id)]))[0]!;
}

/** Ids of the projects that are the shared backlog, among `projectIds`. */
export async function backlogProjects(db: DB, projectIds: readonly number[]): Promise<Set<number>> {
  const ids = [...new Set(projectIds)];
  if (ids.length === 0) return new Set();
  const rows = await db<{ id: number }[]>`SELECT id FROM projects WHERE is_backlog AND id = ANY(${ids}::int[])`;
  return new Set(rows.map((r) => r.id));
}

export function toTaskDTO(
  row: TaskRow,
  tagIds: number[],
  now: string = workspaceNow("UTC"),
  isBacklog = false,
  comments: CommentSummary = NO_COMMENTS,
  workspaceId: number | null = null,
): TaskDTO {
  return {
    id: row.id,
    projectId: row.project_id,
    workspaceId,
    phaseId: row.phase_id,
    parentId: row.parent_id,
    orderIndex: row.order_index,
    ownerId: row.owner_id,
    title: row.title,
    description: row.description,
    status: row.status,
    isPinned: row.is_pinned,
    reminderAt: row.reminder_at,
    // Sub-tasks have no reminder, so no due status.
    dueStatus: row.parent_id === null ? dueStatus({ reminderAt: row.reminder_at, done: row.status === "done", now }) : null,
    isBacklog,
    completedAt: row.completed_at,
    tagIds,
    linkedWithId: row.parent_id === null ? row.linked_with_id : null,
    commentCount: comments.commentCount,
    hasUnreadComments: comments.hasUnreadComments,
    latestComment: comments.latest,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Phases of one project in order, with progress, blocked state and tasks. */
export async function loadPhaseList(db: DB, projectId: number, viewerId: number | null = currentViewerId()): Promise<PhaseListDTO> {
  return readTransaction(db, async (db) => {
    const phaseRows = await db<PhaseRow[]>`SELECT * FROM project_phases WHERE project_id = ${projectId} ORDER BY order_index, id`;
    const taskRows = await db<TaskRow[]>`SELECT * FROM tasks WHERE project_id = ${projectId} AND archived_at IS NULL ORDER BY phase_id, order_index, id`;
    const dependencies = await loadDependencies(db, projectId);

    const personal = await isPersonalProject(db, projectId);
    const progressByPhase = new Map(phaseRows.map((p) => [p.id, phaseProgress(taskRows.filter((t) => t.phase_id === p.id))]));
    const info = new Map(phaseRows.map((p) => [p.id, { name: p.name, complete: isPhaseComplete(progressByPhase.get(p.id)!) }]));
    // The workspace's calendar date, the same "today" the reminder job's phase_overdue check uses.
    const today = workspaceToday(await projectZone(db, projectId));
    const cal = await loadCalendar(db, await projectWorkspaceId(db, projectId));

    const phases: PhaseDTO[] = phaseRows.map((p) => {
      const progress = progressByPhase.get(p.id)!;
      const waiting = waitingOn(p.id, dependencies, info);
      return {
        id: p.id,
        projectId: p.project_id,
        name: p.name,
        description: p.description,
        orderIndex: p.order_index,
        // The personal board's phases have no dates.
        startDate: personal ? null : p.start_date,
        endDate: personal ? null : p.end_date,
        unblockedAt: p.unblocked_at,
        progress,
        isBlocked: waiting.ids.length > 0,
        waitingOn: waiting.names,
        waitingOnIds: waiting.ids,
        waitingOnIndirectIds: waiting.indirectIds,
        escalation: personal ? "on_track" : phaseEscalation({ startDate: p.start_date, endDate: p.end_date }, progress, today, cal),
        createdAt: p.created_at,
        updatedAt: p.updated_at,
      };
    });
    return {
      phases,
      dependencies,
      tasks: await toTaskDTOs(db, taskRows, viewerId),
      progress: projectProgress(phases.map((p) => p.progress)),
    };
  });
}

export async function isPhaseBlocked(db: DB, phase: PhaseRow): Promise<boolean> {
  return (await loadPhaseList(db, phase.project_id)).phases.find((p) => p.id === phase.id)?.isBlocked ?? false;
}

/** Completion bookkeeping when a task's status changes to or from done. */
export function completionPatch(before: Pick<TaskRow, "status">, after: Pick<TaskRow, "status">): Partial<Pick<TaskRow, "completed_at">> {
  if (before.status !== "done" && after.status === "done") return { completed_at: nowISO() };
  if (before.status === "done" && after.status !== "done") return { completed_at: null };
  return {};
}

// ---- Phase API ----

export async function listPhases(db: DB, user: UserRow, projectId: number): Promise<PhaseListDTO> {
  await requireProjectRole(db, user, projectId, "viewer");
  return loadPhaseList(db, projectId, user.id);
}

async function phaseDTO(db: DB, phase: PhaseRow): Promise<PhaseDTO> {
  return (await loadPhaseList(db, phase.project_id)).phases.find((p) => p.id === phase.id)!;
}

/** Start date kept in the (NOT NULL) column for personal-board phases, which have no dates. */
export const PERSONAL_PHASE_START = "2000-01-01";

export type PhaseCreateResult = PhaseDTO & { batchId: string; exceedsProjectEnd: boolean; projectStartChange: { oldStart: string; newStart: string } | null };

export async function createPhase(db: DB, user: UserRow, projectId: number, input: unknown): Promise<PhaseCreateResult> {
  const data = phaseCreateSchema.parse(input);
  return transaction(db, async (tx) => {
    await requireProjectRole(tx, user, projectId, "editor");
    const project = await getProjectRow(tx, projectId);
    if (project.is_backlog) throw badRequest("The shared backlog has no phases to add");
    const personal = await isPersonalProject(tx, projectId);
    if (personal && (data.startDate !== undefined || data.endDate !== undefined)) {
      throw badRequest("Phases on your board have no dates");
    }
    const { next } = await single(tx<{ next: number }[]>`
      SELECT COALESCE(MAX(order_index) + 1, 0) AS next FROM project_phases WHERE project_id = ${projectId}`);
    let startDate = PERSONAL_PHASE_START;
    let endDate: string | null = null;
    if (!personal) {
      // By default a phase starts and ends on the working day after the previous phase ends.
      const [lastPhase] = await tx<{ end_date: string | null }[]>`
        SELECT end_date FROM project_phases WHERE project_id = ${projectId} ORDER BY order_index DESC, id DESC LIMIT 1`;
      const last = lastPhase?.end_date ?? null;
      const cal = await loadCalendar(tx, project.workspace_id);
      requireWorkingDates(cal, "Phases", data.startDate, data.endDate);
      const defaults = defaultPhaseDates(last ?? project.start_date, cal);
      // A phase dated before the project starts moves the project's start: a reschedule.
      if (data.startDate !== undefined && data.startDate < project.start_date) await requireReschedule(tx, user, projectId);
      startDate = data.startDate ?? (last ? defaults.startDate : project.start_date);
      endDate = data.endDate ?? startDate;
      if (endDate < startDate) throw badRequest("End date must be on or after the start date");
    }
    const [row] = await tx<PhaseRow[]>`
      INSERT INTO project_phases (project_id, name, description, order_index, start_date, end_date)
      VALUES (${projectId}, ${data.name}, ${data.description}, ${next}, ${startDate}, ${endDate})
      RETURNING *`;
    const batchId = randomUUID();
    const projectStartChange = personal ? null : await extendProjectStart(tx, user.id, batchId, projectId);
    await writeAudit(tx, user.id, batchId, "phase_created", "phase", row!.id, null, row);
    return {
      ...(await phaseDTO(tx, row!)),
      batchId,
      exceedsProjectEnd: !personal && endDate! > project.predicted_end_date,
      projectStartChange,
    };
  });
}

export async function updatePhase(db: DB, user: UserRow, phaseId: number, input: unknown): Promise<PhaseDTO & { batchId: string }> {
  const data = phaseUpdateSchema.parse(input);
  return transaction(db, async (tx) => {
    const before = await getPhaseRow(tx, phaseId);
    await requireProjectRole(tx, user, before.project_id, "editor");
    const batchId = randomUUID();
    const after: PhaseRow = {
      ...before,
      name: data.name ?? before.name,
      description: data.description ?? before.description,
    };
    if (after.name !== before.name || after.description !== before.description) {
      after.updated_at = nowISO();
      await writePhaseRow(tx, after);
      await writeAudit(tx, user.id, batchId, "phase_updated", "phase", phaseId, before, after);
    }
    return { ...(await phaseDTO(tx, after)), batchId };
  });
}

/** Sets a new phase order. Must list every phase of the project exactly once. */
export async function reorderPhases(db: DB, user: UserRow, projectId: number, input: unknown): Promise<PhaseListDTO & { batchId: string }> {
  const data = phaseReorderSchema.parse(input);
  return transaction(db, async (tx) => {
    await requireProjectRole(tx, user, projectId, "editor");
    const rows = await tx<PhaseRow[]>`SELECT * FROM project_phases WHERE project_id = ${projectId} ORDER BY id FOR UPDATE`;
    const ids = new Set(data.phaseIds);
    if (ids.size !== data.phaseIds.length || ids.size !== rows.length || rows.some((r) => !ids.has(r.id))) {
      throw badRequest("phaseIds must list each phase of the project exactly once");
    }
    const batchId = randomUUID();
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const [index, id] of data.phaseIds.entries()) {
      const before = byId.get(id)!;
      if (before.order_index === index) continue;
      const after = { ...before, order_index: index, updated_at: nowISO() };
      await writePhaseRow(tx, after);
      await writeAudit(tx, user.id, batchId, "phase_updated", "phase", id, before, after);
    }
    return { ...(await loadPhaseList(tx, projectId)), batchId };
  });
}

/** Closes gaps in the project's phase order after a delete. */
async function compactPhaseOrder(db: DB, userId: number, batchId: string, projectId: number): Promise<void> {
  const rows = await db<PhaseRow[]>`SELECT * FROM project_phases WHERE project_id = ${projectId} ORDER BY order_index, id`;
  for (const [index, before] of rows.entries()) {
    if (before.order_index === index) continue;
    const after = { ...before, order_index: index, updated_at: nowISO() };
    await writePhaseRow(db, after);
    await writeAudit(db, userId, batchId, "phase_updated", "phase", before.id, before, after);
  }
}

export interface PhaseDeleteResult extends PhaseScheduleResult {
  batchId: string;
}

export async function deletePhase(db: DB, user: UserRow, phaseId: number, moveTasksTo: number | null): Promise<PhaseDeleteResult> {
  return transaction(db, async (tx) => {
    const phase = await getPhaseRow(tx, phaseId);
    await requireProjectRole(tx, user, phase.project_id, "editor");
    const { phaseCount } = await single(tx<{ phaseCount: number }[]>`
      SELECT COUNT(*) AS "phaseCount" FROM project_phases WHERE project_id = ${phase.project_id}`);
    if (phaseCount <= 1) throw conflict("A project needs at least one phase");
    const tasks = await tx<TaskRow[]>`SELECT * FROM tasks WHERE phase_id = ${phaseId} ORDER BY order_index, id`;
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, phase.project_id);
    // Its links go with it. They are removed first, so a target that only waited on this phase
    // (merging two consecutive phases) is not treated as blocked by it; and audited before the
    // phase, so undo restores the phase first, then its links, then moves the tasks back.
    const links = await tx<PhaseDependencyRow[]>`
      SELECT id, source_phase_id, target_phase_id FROM phase_dependencies
      WHERE source_phase_id = ${phaseId} OR target_phase_id = ${phaseId} ORDER BY id`;
    for (const link of links) await deletePhaseDependency(tx, user.id, batchId, link, phase.project_id);
    let target: PhaseRow | null = null;
    if (tasks.length > 0) {
      if (moveTasksTo === null) throw conflict("This phase still has tasks. Move or delete them first.");
      target = await getPhaseRow(tx, moveTasksTo);
      if (target.project_id !== phase.project_id || target.id === phaseId) {
        throw badRequest("Tasks can only move to another phase of the same project");
      }
      const { base } = await single(tx<{ base: number }[]>`SELECT COUNT(*) AS base FROM tasks WHERE phase_id = ${target.id}`);
      const targetBlocked = await isPhaseBlocked(tx, target);
      // To-do gate: started or finished work can't move into a blocked phase.
      if (targetBlocked && tasks.some((t) => t.status !== "todo")) await requireUnblocked(tx, target);
      for (const [i, before] of tasks.entries()) {
        const after: TaskRow = { ...before, phase_id: target.id, order_index: base + i, updated_at: nowISO() };
        await writeTaskRow(tx, after);
        await writeAudit(tx, user.id, batchId, "task_updated", "task", before.id, before, after);
      }
    }
    await tx`DELETE FROM project_phases WHERE id = ${phaseId}`;
    await writeAudit(tx, user.id, batchId, "phase_deleted", "phase", phaseId, phase, null);
    await compactPhaseOrder(tx, user.id, batchId, phase.project_id);
    // Moved tasks can re-block successors (the phases keep their dates).
    const into = target ? [target.id] : [];
    const result = await completePhaseWrite(w, { touched: into });
    return { batchId, ...result };
  });
}
