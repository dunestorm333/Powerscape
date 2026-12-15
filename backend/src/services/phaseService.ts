import { randomUUID } from "node:crypto";
import {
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
  type TaskPriority,
  type TaskStatus,
} from "@powerscape/shared";
import { nowISO, readTransaction, single, transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { personalZone, projectZone, workspaceNow, workspaceToday, workspaceZone } from "./workspaceTime.js";
import { loadCommentSummaries, NO_COMMENTS, type CommentSummary } from "./commentSummary.js";
import { currentViewerId } from "./requestContext.js";
import { AddPhaseForbidden, hasRole, isPersonalProject, isTeamBoardProject, projectWorkspaceId, requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { deletePhaseDependency, type PhaseDependencyRow } from "./phaseDependencyService.js";
import {
  beginPhaseWrite,
  completePhaseWrite,
  requireUnblocked,
  type PhaseScheduleResult,
} from "./phaseSchedule.js";
import { getProjectRow } from "./projectService.js";
import { loadBlockerRefs } from "./blockerRefs.js";
import { loadCalendar } from "./workspaceSettingsService.js";
import { loadTeamBoardList } from "./teamBoardService.js";
import { backlogPhaseId, ensureBacklogProject } from "./backlogService.js";
import { leaveLinked, saveTask } from "./taskCore.js";

export interface PhaseRow {
  id: number;
  project_id: number;
  name: string;
  description: string;
  order_index: number;
  /** Null while a roadmap phase is unscheduled (then the end is null too). */
  start_date: string | null;
  end_date: string | null;
  unblocked_at: string | null;
  /**
   * Set while the phase is archived: it and the tasks archived with it (same timestamp) are off
   * every view, and its order_index is only the place it goes back to when restored.
   */
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskRow {
  id: number;
  project_id: number;
  phase_id: number;
  parent_id: number | null;
  order_index: number;
  /** Null only in the backlog. */
  owner_id: number | null;
  title: string;
  description: string;
  status: TaskStatus;
  /** Top-level tasks only; null for none. */
  priority: TaskPriority | null;
  is_pinned: boolean;
  /** "YYYY-MM-DDTHH:mm" in the workspace's time zone; top-level tasks only. */
  reminder_at: string | null;
  /** The reminder_at value that already notified the owner; a different reminder arms it again. */
  reminder_sent_for: string | null;
  /**
   * The root of the link group this task belongs to (it shares the root's sub-task list); null on
   * the root itself and on unlinked tasks. See taskCore for link groups.
   */
  linked_with_id: number | null;
  /** The root's sub-task this one mirrors (sub-tasks of a linked task that isn't the root only). */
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
  "priority",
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
  "archived_at",
  "created_at",
  "updated_at",
] as const satisfies readonly (keyof PhaseRow)[];

// ---- Rows ----

export const PHASE_ARCHIVED = "This phase is archived. Restore it from the Archived page first.";

/**
 * A phase by id. An archived phase is refused unless `archived` is set (archiving, restoring and
 * deleting it for good): nothing else may add tasks to it, move, rename, link or schedule it
 * while it is off every view, and this one check covers every way in (the app, MCP, stale tabs).
 */
export async function getPhaseRow(db: DB, id: number, { archived = false }: { archived?: boolean } = {}): Promise<PhaseRow> {
  const [row] = await db<PhaseRow[]>`SELECT * FROM project_phases WHERE id = ${id}`;
  if (!row) throw notFound("Phase not found");
  // No name: the caller's access to the project hasn't been checked yet.
  if (row.archived_at !== null && !archived) throw conflict(PHASE_ARCHIVED);
  return row;
}

export async function getTaskRow(db: DB, id: number): Promise<TaskRow> {
  const [row] = await db<TaskRow[]>`SELECT * FROM tasks WHERE id = ${id}`;
  if (!row) throw notFound("Task not found");
  return row;
}

// A snapshot from before phases could be archived has no archived_at: it was not archived.
export async function insertPhaseRow(db: DB, row: PhaseRow): Promise<void> {
  await db`INSERT INTO project_phases ${db({ ...row, archived_at: row.archived_at ?? null }, PHASE_COLUMNS)}`;
}

export async function writePhaseRow(db: DB, row: PhaseRow): Promise<void> {
  await db`UPDATE project_phases SET ${db({ ...row, archived_at: row.archived_at ?? null }, PHASE_COLUMNS)} WHERE id = ${row.id}`;
}

/** Inserts a task row; a null id is assigned by the database. Returns the id. */
export async function insertTaskRow(db: DB, row: TaskRow): Promise<number> {
  // A snapshot from before tasks had a priority has none.
  row = { ...row, priority: row.priority ?? null };
  const columns = row.id === null ? TASK_COLUMNS.filter((c) => c !== "id") : TASK_COLUMNS;
  const [inserted] = await db<{ id: number }[]>`INSERT INTO tasks ${db(row, columns)} RETURNING id`;
  return inserted!.id;
}

export async function writeTaskRow(db: DB, row: TaskRow): Promise<void> {
  await db`UPDATE tasks SET ${db({ ...row, priority: row.priority ?? null }, TASK_COLUMNS)} WHERE id = ${row.id}`;
}

/**
 * Sets the dates of several phases in one statement: the same result as writePhaseRow for each
 * row when only `start_date`, `end_date` and `updated_at` differ from what is stored (a shift).
 */
export async function writePhaseDates(db: DB, rows: readonly Pick<PhaseRow, "id" | "start_date" | "end_date" | "updated_at">[]): Promise<void> {
  if (rows.length === 0) return;
  await db`
    UPDATE project_phases p
    SET start_date = v.start_date, end_date = v.end_date, updated_at = v.updated_at
    FROM unnest(${rows.map((r) => r.id)}::int[], ${rows.map((r) => r.start_date)}::date[], ${rows.map((r) => r.end_date)}::date[],
                ${rows.map((r) => r.updated_at)}::timestamptz[]) AS v(id, start_date, end_date, updated_at)
    WHERE p.id = v.id`;
}

/**
 * Sets the reminders of several tasks in one statement: the same result as writeTaskRow for each
 * row when only `reminder_at` and `updated_at` differ from what is stored (a shift).
 */
export async function writeTaskReminders(db: DB, rows: readonly Pick<TaskRow, "id" | "reminder_at" | "updated_at">[]): Promise<void> {
  if (rows.length === 0) return;
  await db`
    UPDATE tasks t
    SET reminder_at = v.reminder_at, updated_at = v.updated_at
    FROM unnest(${rows.map((r) => r.id)}::int[], ${rows.map((r) => r.reminder_at)}::timestamp[],
                ${rows.map((r) => r.updated_at)}::timestamptz[]) AS v(id, reminder_at, updated_at)
    WHERE t.id = v.id`;
}

// ---- Dependencies, progress and DTOs ----

/** The project's phase links, leaving out those of archived phases (they come back with the phase). */
async function loadDependencies(db: DB, projectId: number): Promise<PhaseDependencyDTO[]> {
  const rows = await db<{ id: number; source_phase_id: number; target_phase_id: number }[]>`
    SELECT d.id, d.source_phase_id, d.target_phase_id FROM phase_dependencies d
    JOIN project_phases p ON p.id = d.target_phase_id JOIN project_phases s ON s.id = d.source_phase_id
    WHERE p.project_id = ${projectId} AND p.archived_at IS NULL AND s.archived_at IS NULL ORDER BY d.id`;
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

/** Per linked top-level task among `rows`: its group's root and the group's other cards (root first). */
export async function loadLinkGroups(db: DB, rows: readonly TaskRow[]): Promise<Map<number, Pick<TaskDTO, "linkRootId" | "linkedIds">>> {
  const result = new Map<number, Pick<TaskDTO, "linkRootId" | "linkedIds">>();
  const top = rows.filter((r) => r.parent_id === null);
  if (top.length === 0) return result;
  const rootIds = [...new Set(top.map((r) => r.linked_with_id ?? r.id))];
  const members = await db<{ id: number; linked_with_id: number }[]>`
    SELECT id, linked_with_id FROM tasks WHERE linked_with_id = ANY(${rootIds}::int[]) AND parent_id IS NULL ORDER BY id`;
  const groups = new Map<number, number[]>();
  for (const m of members) groups.set(m.linked_with_id, [...(groups.get(m.linked_with_id) ?? []), m.id]);
  for (const r of top) {
    const rootId = r.linked_with_id ?? r.id;
    const ms = groups.get(rootId);
    if (!ms) continue;
    result.set(r.id, { linkRootId: rootId, linkedIds: [rootId, ...ms].filter((id) => id !== r.id) });
  }
  return result;
}

/**
 * DTOs for many tasks with their tags, backlog placement and comment state batch-loaded. Comment
 * unread state is for the request's signed-in user (`currentViewerId`), or `viewerId` when given.
 */
export async function toTaskDTOs(db: DB, rows: readonly TaskRow[], viewerId: number | null = currentViewerId()): Promise<TaskDTO[]> {
  const tags = await loadTaskTagIds(db, rows.map((r) => r.id));
  const projects = await taskProjectContext(db, rows.map((r) => r.project_id));
  const comments = await loadCommentSummaries(db, rows, viewerId);
  const blockers = await loadBlockerRefs(db, rows.map((r) => r.id), viewerId);
  const links = await loadLinkGroups(db, rows);
  return rows.map((r) => {
    const p = projects.get(r.project_id);
    return {
      ...toTaskDTO(r, tags.get(r.id) ?? [], p?.now, p?.isBacklog ?? false, comments.get(r.id), p?.workspaceId ?? null),
      ...blockers.get(r.id),
      ...links.get(r.id),
    };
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

/** Ids of the projects that are the backlog, among `projectIds`. */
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
    priority: row.parent_id === null ? (row.priority ?? null) : null,
    isPinned: row.is_pinned,
    reminderAt: row.reminder_at,
    // Sub-tasks have no reminder, so no due status.
    dueStatus: row.parent_id === null ? dueStatus({ reminderAt: row.reminder_at, done: row.status === "done", now }) : null,
    isBacklog,
    completedAt: row.completed_at,
    // A sub-task's tags are kept from when it was a task, inert until it is promoted again.
    tagIds: row.parent_id === null ? tagIds : [],
    keptTagIds: row.parent_id === null ? [] : tagIds,
    // A member knows its root from the row; the root and everyone's partners come from loadLinkGroups.
    linkRootId: row.parent_id === null ? row.linked_with_id : null,
    linkedIds: row.parent_id === null && row.linked_with_id !== null ? [row.linked_with_id] : [],
    blockedBy: [],
    blockedByPhases: [],
    blocking: [],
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
    // Archived phases are off every view; their tasks are archived with them.
    const phaseRows = await db<PhaseRow[]>`
      SELECT * FROM project_phases WHERE project_id = ${projectId} AND archived_at IS NULL ORDER BY order_index, id`;
    const taskRows = await db<TaskRow[]>`SELECT * FROM tasks WHERE project_id = ${projectId} AND archived_at IS NULL ORDER BY phase_id, order_index, id`;
    const dependencies = await loadDependencies(db, projectId);

    const personal = await isPersonalProject(db, projectId);
    const progressByPhase = new Map(phaseRows.map((p) => [p.id, phaseProgress(taskRows.filter((t) => t.phase_id === p.id))]));
    const info = new Map(phaseRows.map((p) => [p.id, { name: p.name, complete: isPhaseComplete(progressByPhase.get(p.id)!) }]));
    // The workspace's calendar date, the same "today" the reminder job's phase_overdue check uses.
    const today = workspaceToday(await projectZone(db, projectId));
    const cal = await loadCalendar(db, await projectWorkspaceId(db, projectId));

    const scheduled = new Set(phaseRows.filter((p) => p.start_date !== null).map((p) => p.id));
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
      // Tasks in an unscheduled phase don't count towards the project's progress.
      progress: projectProgress(phases.filter((p) => scheduled.has(p.id)).map((p) => p.progress)),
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

/** Archives every task of a phase still on it (a card with its sub-tasks), ending links to other tasks' sub-tasks. */
async function archivePhaseTasks(tx: DB, userId: number, batchId: string, phaseId: number): Promise<Set<number>> {
  const touched = new Set<number>();
  const archivedAt = nowISO();
  const cards = await tx<TaskRow[]>`SELECT * FROM tasks WHERE phase_id = ${phaseId} AND parent_id IS NULL AND archived_at IS NULL ORDER BY order_index, id`;
  for (const card of cards) {
    for (const id of await leaveLinked(tx, userId, batchId, card)) touched.add(id);
    const kids = await tx<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${card.id} AND archived_at IS NULL ORDER BY id`;
    for (const kid of kids) await saveTask(tx, userId, batchId, kid, { archived_at: archivedAt });
    await saveTask(tx, userId, batchId, await getTaskRow(tx, card.id), { archived_at: archivedAt });
  }
  return touched;
}

/**
 * Where a deleted phase's archived tasks are kept: the project's first other phase, or, when it has
 * none left, the workspace's backlog.
 */
async function archiveHome(tx: DB, phase: PhaseRow): Promise<PhaseRow> {
  const [other] = await tx<PhaseRow[]>`
    SELECT * FROM project_phases WHERE project_id = ${phase.project_id} AND id <> ${phase.id} AND archived_at IS NULL
    ORDER BY order_index, id LIMIT 1`;
  if (other) return other;
  const workspaceId = await projectWorkspaceId(tx, phase.project_id);
  if (workspaceId === null) throw conflict("This phase's tasks have nowhere to be kept");
  return getPhaseRow(tx, await backlogPhaseId(tx, await ensureBacklogProject(tx, workspaceId)));
}

// ---- Phase API ----

export async function listPhases(db: DB, user: UserRow, projectId: number): Promise<PhaseListDTO> {
  await requireProjectRole(db, user, projectId, "viewer");
  // The Team Board also gathers every project's unscheduled phases.
  if (await isTeamBoardProject(db, projectId)) return loadTeamBoardList(db, user, projectId);
  return loadPhaseList(db, projectId, user.id);
}

async function phaseDTO(db: DB, phase: PhaseRow): Promise<PhaseDTO> {
  return (await loadPhaseList(db, phase.project_id)).phases.find((p) => p.id === phase.id)!;
}

/** Start date kept in the (NOT NULL) column for personal-board phases, which have no dates. */
export const PERSONAL_PHASE_START = "2000-01-01";

export type PhaseCreateResult = PhaseDTO & { batchId: string };

export const NEW_PHASE_UNSCHEDULED = "A new phase has no dates: add it, then schedule it with the project's Schedule dialog";

/**
 * Adds a phase at the end of a project. A roadmap phase starts unscheduled, with no dates, until
 * the project's owner or an admin schedules it; Personal Board's columns are never dated.
 */
export async function createPhase(db: DB, user: UserRow, projectId: number, input: unknown): Promise<PhaseCreateResult> {
  if (input !== null && typeof input === "object" && ("startDate" in input || "endDate" in input)) throw badRequest(NEW_PHASE_UNSCHEDULED);
  const data = phaseCreateSchema.parse(input);
  return transaction(db, async (tx) => {
    const role = await requireProjectRole(tx, user, projectId, "viewer");
    const project = await getProjectRow(tx, projectId);
    if (project.is_backlog) throw badRequest("The backlog has no phases to add");
    const personal = await isPersonalProject(tx, projectId);
    // A roadmap project's phases are added by its owner and admins; the columns of the Personal Board and
    // the Team Board by anyone who can edit them.
    const board = personal || project.is_team_board;
    if (!board && role !== "admin") throw new AddPhaseForbidden(projectId);
    if (board && !hasRole(role, "editor")) throw forbidden();
    const { next } = await single(tx<{ next: number }[]>`
      SELECT COALESCE(MAX(order_index) + 1, 0) AS next FROM project_phases WHERE project_id = ${projectId} AND archived_at IS NULL`);
    // the Personal Board's columns keep the placeholder start every personal phase has; the Team Board's
    // phases are always unscheduled, like a new roadmap phase.
    const startDate = personal ? PERSONAL_PHASE_START : null;
    const [row] = await tx<PhaseRow[]>`
      INSERT INTO project_phases (project_id, name, description, order_index, start_date, end_date)
      VALUES (${projectId}, ${data.name}, ${data.description}, ${next}, ${startDate}, NULL)
      RETURNING *`;
    const batchId = randomUUID();
    await writeAudit(tx, user.id, batchId, "phase_created", "phase", row!.id, null, row);
    return { ...(await phaseDTO(tx, row!)), batchId };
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

/** Sets a new phase order. Must list every phase of the project exactly once (archived ones aside). */
export async function reorderPhases(db: DB, user: UserRow, projectId: number, input: unknown): Promise<PhaseListDTO & { batchId: string }> {
  const data = phaseReorderSchema.parse(input);
  return transaction(db, async (tx) => {
    await requireProjectRole(tx, user, projectId, "editor");
    const rows = await tx<PhaseRow[]>`
      SELECT * FROM project_phases WHERE project_id = ${projectId} AND archived_at IS NULL ORDER BY id FOR UPDATE`;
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

/**
 * Closes gaps in the project's phase order after a delete or an archive. Archived phases keep
 * their order_index as the place they go back to, so they are left out.
 */
export async function compactPhaseOrder(db: DB, userId: number, batchId: string, projectId: number): Promise<void> {
  const rows = await db<PhaseRow[]>`SELECT * FROM project_phases WHERE project_id = ${projectId} AND archived_at IS NULL ORDER BY order_index, id`;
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

/**
 * Deletes a phase. Its tasks move to `moveTasksTo`, another phase of the same project; or, with
 * `archiveTasks`, they are archived instead. Archived tasks still need a phase, so they are kept in
 * another phase of the project, or in the workspace's backlog when the project has none, and a
 * restore puts them back there. One undoable batch.
 */
export async function deletePhase(
  db: DB,
  user: UserRow,
  phaseId: number,
  moveTasksTo: number | null,
  { archiveTasks = false }: { archiveTasks?: boolean } = {},
): Promise<PhaseDeleteResult> {
  return transaction(db, async (tx) => {
    const phase = await getPhaseRow(tx, phaseId);
    await requireProjectRole(tx, user, phase.project_id, "editor");
    const { phaseCount } = await single(tx<{ phaseCount: number }[]>`
      SELECT COUNT(*) AS "phaseCount" FROM project_phases WHERE project_id = ${phase.project_id} AND archived_at IS NULL`);
    // A roadmap project may have no phases; Personal Board keeps a column for the tasks moved onto it.
    if (phaseCount <= 1 && (await isPersonalProject(tx, phase.project_id))) throw conflict("Personal Board needs at least one column");
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, phase.project_id);
    const unlinked = archiveTasks ? await archivePhaseTasks(tx, user.id, batchId, phaseId) : new Set<number>();
    const tasks = await tx<TaskRow[]>`SELECT * FROM tasks WHERE phase_id = ${phaseId} ORDER BY order_index, id`;
    // Its links go with it. They are removed first, so a target that only waited on this phase
    // (merging two consecutive phases) is not treated as blocked by it; and audited before the
    // phase, so undo restores the phase first, then its links, then moves the tasks back.
    const links = await tx<PhaseDependencyRow[]>`
      SELECT id, source_phase_id, target_phase_id FROM phase_dependencies
      WHERE source_phase_id = ${phaseId} OR target_phase_id = ${phaseId} ORDER BY id`;
    for (const link of links) await deletePhaseDependency(tx, user.id, batchId, link, phase.project_id);
    let target: PhaseRow | null = null;
    if (tasks.length > 0) {
      if (archiveTasks) {
        target = await archiveHome(tx, phase);
      } else {
        if (moveTasksTo === null) throw conflict("This phase still has tasks. Move or archive them first.");
        target = await getPhaseRow(tx, moveTasksTo);
        if (target.project_id !== phase.project_id || target.id === phaseId) {
          throw badRequest("Tasks can only move to another phase of the same project");
        }
        const targetBlocked = await isPhaseBlocked(tx, target);
        // To-do gate: started or finished work can't move into a blocked phase (archived tasks aren't work on it).
        if (targetBlocked && tasks.some((t) => t.status !== "todo" && t.archived_at === null)) await requireUnblocked(tx, target);
      }
      const { base } = await single(tx<{ base: number }[]>`SELECT COUNT(*) AS base FROM tasks WHERE phase_id = ${target.id}`);
      for (const [i, before] of tasks.entries()) {
        const after: TaskRow = { ...before, project_id: target.project_id, phase_id: target.id, order_index: base + i, updated_at: nowISO() };
        await writeTaskRow(tx, after);
        await writeAudit(tx, user.id, batchId, "task_updated", "task", before.id, before, after);
      }
    }
    await tx`DELETE FROM project_phases WHERE id = ${phaseId}`;
    await writeAudit(tx, user.id, batchId, "phase_deleted", "phase", phaseId, phase, null);
    await compactPhaseOrder(tx, user.id, batchId, phase.project_id);
    // Moved tasks can re-block successors (the phases keep their dates).
    const into = target && !archiveTasks ? [target.id] : [];
    for (const id of unlinked) if (id !== phaseId) into.push(id);
    const result = await completePhaseWrite(w, { touched: into });
    return { batchId, ...result };
  });
}
