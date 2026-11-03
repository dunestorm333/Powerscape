import { randomUUID } from "node:crypto";
import {
  defaultCalendar,
  DEFAULT_PHASE_WORKING_DAYS,
  defaultPhaseDates,
  isPhaseBehind,
  incompleteUpstream,
  isPhaseComplete,
  phaseCreateSchema,
  phaseProgress,
  phaseReorderSchema,
  phaseUpdateSchema,
  projectProgress,
  dueStatus,
  todayISO,
  type PhaseDTO,
  type PhaseDependencyDTO,
  type PhaseListDTO,
  type TaskDTO,
  type TaskStatus,
} from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { workspaceNow } from "./workspaceTime.js";
import { isPersonalProject, requireProjectRole } from "./accessService.js";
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

const cal = defaultCalendar;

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
  is_pinned: number;
  /** "YYYY-MM-DDTHH:mm" in the workspace's time zone; top-level tasks only. */
  reminder_at: string | null;
  /** The reminder_at value that already notified the owner; a different reminder arms it again. */
  reminder_sent_for: string | null;
  /** Shared by the two tasks of a linked sub-tasks card; null for an ordinary task. */
  linked_id: number | null;
  /** The mirrored sub-task in the other section of linked sub-tasks (sub-tasks of linked tasks only). */
  twin_id: number | null;
  completed_at: string | null;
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
  "linked_id",
  "twin_id",
  "completed_at",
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

export function getPhaseRow(db: DB, id: number): PhaseRow {
  const row = db.prepare("SELECT * FROM project_phases WHERE id = ?").get(id) as PhaseRow | undefined;
  if (!row) throw notFound("Phase not found");
  return row;
}

export function getTaskRow(db: DB, id: number): TaskRow {
  const row = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as TaskRow | undefined;
  if (!row) throw notFound("Task not found");
  return row;
}

export function insertPhaseRow(db: DB, row: PhaseRow): void {
  db.prepare(
    `INSERT INTO project_phases (${PHASE_COLUMNS.join(", ")}) VALUES (${PHASE_COLUMNS.map((c) => `@${c}`).join(", ")})`,
  ).run(row);
}

export function writePhaseRow(db: DB, row: PhaseRow): void {
  db.prepare(`UPDATE project_phases SET ${PHASE_COLUMNS.map((c) => `${c} = @${c}`).join(", ")} WHERE id = @id`).run(row);
}

// Audit snapshots written before migrations 009, 015 and 017 lack parent_id, reminder, linked and
// pinned columns; undo restores them as top-level, unpinned tasks without a reminder or links.
const withParent = (row: TaskRow): TaskRow => ({
  ...row,
  parent_id: row.parent_id ?? null,
  owner_id: row.owner_id ?? null,
  is_pinned: row.is_pinned ?? 0,
  reminder_at: row.reminder_at ?? null,
  reminder_sent_for: row.reminder_sent_for ?? null,
  linked_id: row.linked_id ?? null,
  twin_id: row.twin_id ?? null,
});

export function insertTaskRow(db: DB, row: TaskRow): void {
  db.prepare(`INSERT INTO tasks (${TASK_COLUMNS.join(", ")}) VALUES (${TASK_COLUMNS.map((c) => `@${c}`).join(", ")})`).run(withParent(row));
}

export function writeTaskRow(db: DB, row: TaskRow): void {
  db.prepare(`UPDATE tasks SET ${TASK_COLUMNS.map((c) => `${c} = @${c}`).join(", ")} WHERE id = @id`).run(withParent(row));
}

// ---- Dependencies, progress and DTOs ----

function loadDependencies(db: DB, projectId: number): PhaseDependencyDTO[] {
  return (
    db
      .prepare(
        `SELECT d.id, d.source_phase_id, d.target_phase_id FROM phase_dependencies d
         JOIN project_phases p ON p.id = d.target_phase_id WHERE p.project_id = ? ORDER BY d.id`,
      )
      .all(projectId) as { id: number; source_phase_id: number; target_phase_id: number }[]
  ).map((d) => ({ id: d.id, sourcePhaseId: d.source_phase_id, targetPhaseId: d.target_phase_id }));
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
export function loadTaskTagIds(db: DB, taskIds: readonly number[]): Map<number, number[]> {
  const byTask = new Map<number, number[]>();
  // Chunked to stay under SQLite's bound-parameter limit.
  for (let i = 0; i < taskIds.length; i += 500) {
    const chunk = taskIds.slice(i, i + 500);
    const rows = db
      .prepare(`SELECT task_id, tag_id FROM task_tags WHERE task_id IN (${chunk.map(() => "?").join(",")}) ORDER BY tag_id`)
      .all(...chunk) as { task_id: number; tag_id: number }[];
    for (const r of rows) {
      const list = byTask.get(r.task_id);
      if (list) list.push(r.tag_id);
      else byTask.set(r.task_id, [r.tag_id]);
    }
  }
  return byTask;
}

/** The other task of each linked sub-tasks card among `rows` (task id -> partner id). */
export function loadLinkedPartners(db: DB, rows: readonly Pick<TaskRow, "id" | "linked_id">[]): Map<number, number> {
  const linkedIds = [...new Set(rows.map((r) => r.linked_id).filter((g): g is number => g !== null && g !== undefined))];
  const partners = new Map<number, number>();
  for (let i = 0; i < linkedIds.length; i += 500) {
    const chunk = linkedIds.slice(i, i + 500);
    const members = db
      .prepare(`SELECT id, linked_id FROM tasks WHERE parent_id IS NULL AND linked_id IN (${chunk.map(() => "?").join(",")}) ORDER BY id`)
      .all(...chunk) as { id: number; linked_id: number }[];
    for (const a of members) {
      const other = members.find((b) => b.linked_id === a.linked_id && b.id !== a.id);
      if (other) partners.set(a.id, other.id);
    }
  }
  return partners;
}

/** DTOs for many tasks with their tags, linked partners and backlog placement batch-loaded. */
export function toTaskDTOs(db: DB, rows: readonly TaskRow[]): TaskDTO[] {
  const tags = loadTaskTagIds(db, rows.map((r) => r.id));
  const partners = loadLinkedPartners(db, rows);
  const backlog = backlogProjects(db, rows.map((r) => r.project_id));
  const now = workspaceNow();
  return rows.map((r) => toTaskDTO(r, tags.get(r.id) ?? [], now, partners.get(r.id) ?? null, backlog.has(r.project_id)));
}

/** Ids of the projects that are the shared backlog, among `projectIds`. */
export function backlogProjects(db: DB, projectIds: readonly number[]): Set<number> {
  const ids = [...new Set(projectIds)];
  const found = new Set<number>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    for (const id of db
      .prepare(`SELECT id FROM projects WHERE is_backlog = 1 AND id IN (${chunk.map(() => "?").join(",")})`)
      .pluck()
      .all(...chunk) as number[]) {
      found.add(id);
    }
  }
  return found;
}

export function toTaskDTO(
  row: TaskRow,
  tagIds: number[],
  now: string = workspaceNow(),
  linkedPartnerId: number | null = null,
  isBacklog = false,
): TaskDTO {
  return {
    id: row.id,
    projectId: row.project_id,
    phaseId: row.phase_id,
    parentId: row.parent_id,
    orderIndex: row.order_index,
    ownerId: row.owner_id,
    title: row.title,
    description: row.description,
    status: row.status,
    isPinned: row.is_pinned === 1,
    reminderAt: row.reminder_at,
    // Sub-tasks have no reminder, so no due status.
    dueStatus: row.parent_id === null ? dueStatus({ reminderAt: row.reminder_at, done: row.status === "done", now }) : null,
    isBacklog,
    completedAt: row.completed_at,
    tagIds,
    linkedId: linkedPartnerId === null ? null : row.linked_id,
    linkedWithId: linkedPartnerId,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Phases of one project in order, with progress, blocked state and tasks. */
export function loadPhaseList(db: DB, projectId: number): PhaseListDTO {
  const phaseRows = db
    .prepare("SELECT * FROM project_phases WHERE project_id = ? ORDER BY order_index, id")
    .all(projectId) as PhaseRow[];
  const taskRows = db
    .prepare("SELECT * FROM tasks WHERE project_id = ? ORDER BY phase_id, order_index, id")
    .all(projectId) as TaskRow[];
  const dependencies = loadDependencies(db, projectId);

  const personal = isPersonalProject(db, projectId);
  const progressByPhase = new Map(phaseRows.map((p) => [p.id, phaseProgress(taskRows.filter((t) => t.phase_id === p.id))]));
  const info = new Map(phaseRows.map((p) => [p.id, { name: p.name, complete: isPhaseComplete(progressByPhase.get(p.id)!) }]));
  const today = todayISO();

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
      isBehind: personal ? false : isPhaseBehind({ startDate: p.start_date, endDate: p.end_date }, progress, today, cal),
      createdAt: p.created_at,
      updatedAt: p.updated_at,
    };
  });
  return {
    phases,
    dependencies,
    tasks: toTaskDTOs(db, taskRows),
    progress: projectProgress(phases.map((p) => p.progress)),
  };
}

export function isPhaseBlocked(db: DB, phase: PhaseRow): boolean {
  return loadPhaseList(db, phase.project_id).phases.find((p) => p.id === phase.id)?.isBlocked ?? false;
}

/** Completion bookkeeping when a task's status changes to or from done. */
export function completionPatch(before: Pick<TaskRow, "status">, after: Pick<TaskRow, "status">): Partial<Pick<TaskRow, "completed_at">> {
  if (before.status !== "done" && after.status === "done") return { completed_at: nowISO() };
  if (before.status === "done" && after.status !== "done") return { completed_at: null };
  return {};
}

// ---- Phase API ----

export function listPhases(db: DB, user: UserRow, projectId: number): PhaseListDTO {
  requireProjectRole(db, user, projectId, "viewer");
  return loadPhaseList(db, projectId);
}

function phaseDTO(db: DB, phase: PhaseRow): PhaseDTO {
  return loadPhaseList(db, phase.project_id).phases.find((p) => p.id === phase.id)!;
}

/** Start date kept in the (NOT NULL) column for personal-board phases, which have no dates. */
export const PERSONAL_PHASE_START = "2000-01-01";

export type PhaseCreateResult = PhaseDTO & { batchId: string; exceedsProjectEnd: boolean; projectStartChange: { oldStart: string; newStart: string } | null };

export function createPhase(db: DB, user: UserRow, projectId: number, input: unknown): PhaseCreateResult {
  const data = phaseCreateSchema.parse(input);
  requireProjectRole(db, user, projectId, "editor");
  return db.transaction(() => {
    const project = getProjectRow(db, projectId);
    if (project.is_backlog === 1) throw badRequest("The shared backlog has no phases to add");
    const personal = isPersonalProject(db, projectId);
    if (personal && (data.startDate !== undefined || data.endDate !== undefined)) {
      throw badRequest("Phases on your board have no dates");
    }
    const next = db.prepare("SELECT COALESCE(MAX(order_index) + 1, 0) FROM project_phases WHERE project_id = ?").pluck().get(projectId) as number;
    let startDate = PERSONAL_PHASE_START;
    let endDate: string | null = null;
    if (!personal) {
      // By default a phase starts the working day after the previous phase ends and lasts 10 working days.
      const last = db
        .prepare("SELECT end_date FROM project_phases WHERE project_id = ? ORDER BY order_index DESC, id DESC LIMIT 1")
        .pluck()
        .get(projectId) as string | null | undefined;
      const defaults = defaultPhaseDates(last ?? project.start_date, cal);
      startDate = data.startDate ?? (last ? defaults.startDate : project.start_date);
      endDate = data.endDate ?? (data.startDate !== undefined || !last ? cal.addWorkingDays(startDate, DEFAULT_PHASE_WORKING_DAYS - 1) : defaults.endDate);
      if (endDate < startDate) throw badRequest("End date must be on or after the start date");
    }
    const id = Number(
      db
        .prepare("INSERT INTO project_phases (project_id, name, description, order_index, start_date, end_date) VALUES (?, ?, ?, ?, ?, ?)")
        .run(projectId, data.name, data.description, next, startDate, endDate).lastInsertRowid,
    );
    const row = getPhaseRow(db, id);
    const batchId = randomUUID();
    const projectStartChange = personal ? null : extendProjectStart(db, user.id, batchId, projectId);
    writeAudit(db, user.id, batchId, "phase_created", "phase", id, null, row);
    return {
      ...phaseDTO(db, row),
      batchId,
      exceedsProjectEnd: !personal && endDate! > project.predicted_end_date,
      projectStartChange,
    };
  })();
}

/** The General phase every project starts with (spec §2.4): it spans the project's dates. Called inside createProject's transaction. */
export function createGeneralPhase(db: DB, projectId: number, startDate: string, endDate: string): void {
  db.prepare("INSERT INTO project_phases (project_id, name, order_index, start_date, end_date) VALUES (?, 'General', 0, ?, ?)").run(
    projectId,
    startDate,
    endDate,
  );
}

export function updatePhase(db: DB, user: UserRow, phaseId: number, input: unknown): PhaseDTO & { batchId: string } {
  const data = phaseUpdateSchema.parse(input);
  const before = getPhaseRow(db, phaseId);
  requireProjectRole(db, user, before.project_id, "editor");
  return db.transaction(() => {
    const batchId = randomUUID();
    const after: PhaseRow = {
      ...before,
      name: data.name ?? before.name,
      description: data.description ?? before.description,
    };
    if (after.name !== before.name || after.description !== before.description) {
      after.updated_at = nowISO();
      writePhaseRow(db, after);
      writeAudit(db, user.id, batchId, "phase_updated", "phase", phaseId, before, after);
    }
    return { ...phaseDTO(db, after), batchId };
  })();
}

/** Sets a new phase order. Must list every phase of the project exactly once. */
export function reorderPhases(db: DB, user: UserRow, projectId: number, input: unknown): PhaseListDTO & { batchId: string } {
  const data = phaseReorderSchema.parse(input);
  requireProjectRole(db, user, projectId, "editor");
  return db.transaction(() => {
    const rows = db.prepare("SELECT * FROM project_phases WHERE project_id = ?").all(projectId) as PhaseRow[];
    const ids = new Set(data.phaseIds);
    if (ids.size !== data.phaseIds.length || ids.size !== rows.length || rows.some((r) => !ids.has(r.id))) {
      throw badRequest("phaseIds must list each phase of the project exactly once");
    }
    const batchId = randomUUID();
    const byId = new Map(rows.map((r) => [r.id, r]));
    data.phaseIds.forEach((id, index) => {
      const before = byId.get(id)!;
      if (before.order_index === index) return;
      const after = { ...before, order_index: index, updated_at: nowISO() };
      writePhaseRow(db, after);
      writeAudit(db, user.id, batchId, "phase_updated", "phase", id, before, after);
    });
    return { ...loadPhaseList(db, projectId), batchId };
  })();
}

/** Closes gaps in the project's phase order after a delete. */
function compactPhaseOrder(db: DB, userId: number, batchId: string, projectId: number): void {
  const rows = db.prepare("SELECT * FROM project_phases WHERE project_id = ? ORDER BY order_index, id").all(projectId) as PhaseRow[];
  rows.forEach((before, index) => {
    if (before.order_index === index) return;
    const after = { ...before, order_index: index, updated_at: nowISO() };
    writePhaseRow(db, after);
    writeAudit(db, userId, batchId, "phase_updated", "phase", before.id, before, after);
  });
}

export interface PhaseDeleteResult extends PhaseScheduleResult {
  batchId: string;
}

export function deletePhase(db: DB, user: UserRow, phaseId: number, moveTasksTo: number | null): PhaseDeleteResult {
  const phase = getPhaseRow(db, phaseId);
  requireProjectRole(db, user, phase.project_id, "editor");
  return db.transaction(() => {
    const phaseCount = db.prepare("SELECT COUNT(*) FROM project_phases WHERE project_id = ?").pluck().get(phase.project_id) as number;
    if (phaseCount <= 1) throw conflict("A project needs at least one phase");
    const tasks = db.prepare("SELECT * FROM tasks WHERE phase_id = ? ORDER BY order_index, id").all(phaseId) as TaskRow[];
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, phase.project_id);
    // Its links go with it. They are removed first, so a target that only waited on this phase
    // (merging two consecutive phases) is not treated as blocked by it; and audited before the
    // phase, so undo restores the phase first, then its links, then moves the tasks back.
    const links = db
      .prepare("SELECT id, source_phase_id, target_phase_id FROM phase_dependencies WHERE source_phase_id = ? OR target_phase_id = ? ORDER BY id")
      .all(phaseId, phaseId) as PhaseDependencyRow[];
    for (const link of links) deletePhaseDependency(db, user.id, batchId, link, phase.project_id);
    let target: PhaseRow | null = null;
    if (tasks.length > 0) {
      if (moveTasksTo === null) throw conflict("This phase still has tasks. Move or delete them first.");
      target = getPhaseRow(db, moveTasksTo);
      if (target.project_id !== phase.project_id || target.id === phaseId) {
        throw badRequest("Tasks can only move to another phase of the same project");
      }
      const base = db.prepare("SELECT COUNT(*) FROM tasks WHERE phase_id = ?").pluck().get(target.id) as number;
      const targetBlocked = isPhaseBlocked(db, target);
      // To-do gate: started or finished work can't move into a blocked phase.
      if (targetBlocked && tasks.some((t) => t.status !== "todo")) requireUnblocked(db, target);
      tasks.forEach((before, i) => {
        const after: TaskRow = { ...before, phase_id: target!.id, order_index: base + i, updated_at: nowISO() };
        writeTaskRow(db, after);
        writeAudit(db, user.id, batchId, "task_updated", "task", before.id, before, after);
      });
    }
    db.prepare("DELETE FROM project_phases WHERE id = ?").run(phaseId);
    writeAudit(db, user.id, batchId, "phase_deleted", "phase", phaseId, phase, null);
    compactPhaseOrder(db, user.id, batchId, phase.project_id);
    // Moved tasks can re-block successors (the phases keep their dates).
    const into = target ? [target.id] : [];
    const result = completePhaseWrite(w, { touched: into });
    return { batchId, ...result };
  })();
}
