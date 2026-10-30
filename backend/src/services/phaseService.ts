import { randomUUID } from "node:crypto";
import {
  defaultCalendar,
  derivePhaseEnd,
  effectivePhaseEnd,
  isPhaseBehind,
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
  type Quadrant,
  type TaskDTO,
  type TaskStatus,
} from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { workspaceToday } from "./workspaceTime.js";
import { requireProjectRole } from "./accessService.js";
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
  owner_id: number;
  title: string;
  description: string;
  status: TaskStatus;
  start_date: string;
  due_date: string;
  eisenhower_quadrant: Quadrant;
  quadrant_set_at: string;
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
  "start_date",
  "due_date",
  "eisenhower_quadrant",
  "quadrant_set_at",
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

// Audit snapshots written before migration 009 have no parent_id; undo restores them as top-level.
const withParent = (row: TaskRow): TaskRow => ({ ...row, parent_id: row.parent_id ?? null });

export function insertTaskRow(db: DB, row: TaskRow): void {
  db.prepare(`INSERT INTO tasks (${TASK_COLUMNS.join(", ")}) VALUES (${TASK_COLUMNS.map((c) => `@${c}`).join(", ")})`).run(withParent(row));
}

export function writeTaskRow(db: DB, row: TaskRow): void {
  db.prepare(`UPDATE tasks SET ${TASK_COLUMNS.map((c) => `${c} = @${c}`).join(", ")} WHERE id = @id`).run(withParent(row));
}

/**
 * A phase starts with its earliest task and ends with its latest due date (spec §2.4). While it
 * has no tasks it keeps its start and has no end.
 */
export function recomputePhaseEnd(db: DB, phaseId: number): void {
  const phase = db.prepare("SELECT start_date, end_date FROM project_phases WHERE id = ?").get(phaseId) as
    | { start_date: string; end_date: string | null }
    | undefined;
  if (!phase) return;
  const tasks = db.prepare("SELECT start_date, due_date FROM tasks WHERE phase_id = ?").all(phaseId) as { start_date: string; due_date: string }[];
  const end = derivePhaseEnd(tasks.map((t) => t.due_date));
  const start = tasks.length === 0 ? phase.start_date : tasks.reduce((min, t) => (t.start_date < min ? t.start_date : min), tasks[0]!.start_date);
  if (end !== phase.end_date || start !== phase.start_date) {
    // updated_at is left alone: undo uses it to spot edits to the phase itself, not derived changes.
    db.prepare("UPDATE project_phases SET start_date = ?, end_date = ? WHERE id = ?").run(start, end, phaseId);
  }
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

/** Names of the incomplete predecessor phases of `phaseId`. */
export function waitingOn(
  phaseId: number,
  dependencies: readonly PhaseDependencyDTO[],
  phases: ReadonlyMap<number, { name: string; complete: boolean }>,
): string[] {
  return dependencies
    .filter((d) => d.targetPhaseId === phaseId)
    .map((d) => phases.get(d.sourcePhaseId))
    .filter((p): p is { name: string; complete: boolean } => p !== undefined && !p.complete)
    .map((p) => p.name);
}

export function toTaskDTO(row: TaskRow, today: string = workspaceToday()): TaskDTO {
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
    startDate: row.start_date,
    dueDate: row.due_date,
    quadrant: row.eisenhower_quadrant,
    quadrantSetAt: row.quadrant_set_at,
    // Sub-tasks have no dates of their own, so no due status.
    dueStatus: row.parent_id === null ? dueStatus({ dueDate: row.due_date, done: row.status === "done", today }) : null,
    completedAt: row.completed_at,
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
      startDate: p.start_date,
      endDate: p.end_date,
      unblockedAt: p.unblocked_at,
      progress,
      isBlocked: waiting.length > 0,
      waitingOn: waiting,
      isBehind: isPhaseBehind({ startDate: p.start_date, endDate: p.end_date }, progress, today, cal),
      createdAt: p.created_at,
      updatedAt: p.updated_at,
    };
  });
  return {
    phases,
    dependencies,
    tasks: taskRows.map((t) => toTaskDTO(t)),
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

export function createPhase(db: DB, user: UserRow, projectId: number, input: unknown): PhaseDTO & { batchId: string } {
  const data = phaseCreateSchema.parse(input);
  requireProjectRole(db, user, projectId, "editor");
  return db.transaction(() => {
    const project = getProjectRow(db, projectId);
    const next = db.prepare("SELECT COALESCE(MAX(order_index) + 1, 0) FROM project_phases WHERE project_id = ?").pluck().get(projectId) as number;
    const last = db
      .prepare("SELECT start_date, end_date FROM project_phases WHERE project_id = ? ORDER BY order_index DESC, id DESC LIMIT 1")
      .get(projectId) as Pick<PhaseRow, "start_date" | "end_date"> | undefined;
    // Empty until it has tasks, then it takes its dates from them; meanwhile it sits where the previous phase ends.
    const startDate = last ? effectivePhaseEnd(last.start_date, last.end_date) : project.start_date;
    const id = Number(
      db
        .prepare("INSERT INTO project_phases (project_id, name, description, order_index, start_date) VALUES (?, ?, ?, ?, ?)")
        .run(projectId, data.name, data.description, next, startDate).lastInsertRowid,
    );
    const row = getPhaseRow(db, id);
    const batchId = randomUUID();
    writeAudit(db, user.id, batchId, "phase_created", "phase", id, null, row);
    return { ...phaseDTO(db, row), batchId };
  })();
}

/** The General phase every project starts with (spec §2.4). Called inside createProject's transaction. */
export function createGeneralPhase(db: DB, projectId: number, startDate: string): void {
  db.prepare("INSERT INTO project_phases (project_id, name, order_index, start_date) VALUES (?, 'General', 0, ?)").run(
    projectId,
    startDate,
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
      // Moved tasks that start before the target does pull its start back to the earliest of them;
      // the chain below then aligns the target (tasks included) with the phase before it.
      const earliestTask = tasks.reduce((min, t) => (t.start_date < min ? t.start_date : min), tasks[0]!.start_date);
      if (earliestTask < target.start_date) {
        const moved: PhaseRow = { ...target, start_date: earliestTask, updated_at: nowISO() };
        writePhaseRow(db, moved);
        writeAudit(db, user.id, batchId, "phase_updated", "phase", target.id, target, moved);
        target = moved;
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
    // Moved tasks can push the target's end (and its dependents) later, or re-block successors.
    const into = target ? [target.id] : [];
    const result = completePhaseWrite(w, { touched: into, shiftFrom: into });
    return { batchId, ...result };
  })();
}
