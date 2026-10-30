import {
  defaultCalendar,
  effectivePhaseEnd,
  shiftDependentPhases,
  type PhaseDTO,
  type PhaseDateChange,
  type PhaseDependency,
  type PhaseShiftResult,
  type SchedulablePhase,
  type SchedulableTask,
  type TaskDateChange,
} from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";
import { conflict } from "../errors.js";
import { writeAudit } from "./auditService.js";
import { phasesUnblocked } from "./phaseEvents.js";
import { inDryRun } from "./writeContext.js";
import {
  getPhaseRow,
  getTaskRow,
  loadPhaseList,
  recomputePhaseEnd,
  writePhaseRow,
  writeTaskRow,
  type PhaseRow,
  type TaskRow,
} from "./phaseService.js";
import { getProjectRow } from "./projectService.js";

const cal = defaultCalendar;

// ---- Reading the project's phase schedule ----

export interface ProjectSchedule {
  phases: SchedulablePhase[];
  tasks: SchedulableTask[];
  dependencies: (PhaseDependency & { id: number })[];
}

export function loadProjectSchedule(db: DB, projectId: number): ProjectSchedule {
  const phases = (
    db.prepare("SELECT id, start_date, end_date FROM project_phases WHERE project_id = ?").all(projectId) as Pick<
      PhaseRow,
      "id" | "start_date" | "end_date"
    >[]
  ).map((p) => ({ id: p.id, startDate: p.start_date, endDate: p.end_date }));
  const tasks = (
    db.prepare("SELECT id, phase_id, start_date, due_date FROM tasks WHERE project_id = ?").all(projectId) as Pick<
      TaskRow,
      "id" | "phase_id" | "start_date" | "due_date"
    >[]
  ).map((t) => ({ id: t.id, phaseId: t.phase_id, startDate: t.start_date, dueDate: t.due_date }));
  return { phases, tasks, dependencies: loadPhaseDependencies(db, projectId) };
}

export function loadPhaseDependencies(db: DB, projectId: number): (PhaseDependency & { id: number })[] {
  return (
    db
      .prepare(
        `SELECT d.id, d.source_phase_id, d.target_phase_id FROM phase_dependencies d
         JOIN project_phases p ON p.id = d.target_phase_id WHERE p.project_id = ? ORDER BY d.id`,
      )
      .all(projectId) as { id: number; source_phase_id: number; target_phase_id: number }[]
  ).map((d) => ({ id: d.id, sourcePhaseId: d.source_phase_id, targetPhaseId: d.target_phase_id }));
}

/** Phase id -> blocked (some finish -> start predecessor still has an open task). */
export function blockedPhases(db: DB, projectId: number): Map<number, boolean> {
  const incomplete = new Set(
    db
      .prepare(
        `SELECT phase_id FROM tasks WHERE project_id = ? AND status <> 'done'
         UNION
         SELECT card.phase_id FROM subtask_card_status c JOIN tasks s ON s.id = c.subtask_id
         JOIN tasks card ON card.id = c.card_id
         WHERE s.project_id = ? AND c.status <> 'done'`,
      )
      .pluck()
      .all(projectId, projectId) as number[],
  );
  const ids = db.prepare("SELECT id FROM project_phases WHERE project_id = ?").pluck().all(projectId) as number[];
  const blocked = new Map(ids.map((id) => [id, false]));
  for (const d of loadPhaseDependencies(db, projectId)) {
    if (incomplete.has(d.sourcePhaseId)) blocked.set(d.targetPhaseId, true);
  }
  return blocked;
}

/** The To-do gate (spec §2.4): tasks of a blocked phase can't leave To do. */
export function requireUnblocked(db: DB, phase: PhaseRow): void {
  const dto = loadPhaseList(db, phase.project_id).phases.find((p) => p.id === phase.id);
  if (dto?.isBlocked) {
    throw conflict(`"${phase.name}" is waiting on ${dto.waitingOn.join(", ")}, so its tasks can't leave To do yet`, {
      waitingOn: dto.waitingOn,
    });
  }
}

// ---- Deriving phase dates ----

/**
 * One-off at startup: re-derives every phase's start and end from its tasks, for projects saved
 * before a phase's start followed its first task. Not audited, since nobody made the change.
 * Returns the number of phases whose dates changed.
 */
export function recomputeAllPhaseDates(db: DB): number {
  const before = db.prepare("SELECT id, start_date, end_date FROM project_phases").all() as Pick<PhaseRow, "id" | "start_date" | "end_date">[];
  let changed = 0;
  db.transaction(() => {
    for (const p of before) {
      recomputePhaseEnd(db, p.id);
      const after = db.prepare("SELECT start_date, end_date FROM project_phases WHERE id = ?").get(p.id) as Pick<PhaseRow, "start_date" | "end_date">;
      if (after.start_date !== p.start_date || after.end_date !== p.end_date) changed++;
    }
  })();
  return changed;
}

// ---- Writing shifts ----

/** Writes a phase/task shift (as computed by previewPhaseMove or shiftDependentPhases), audited. */
export function applyPhaseShift(db: DB, userId: number, batchId: string, projectId: number, shift: PhaseShiftResult): void {
  const now = nowISO();
  const phaseRows = new Map<number, PhaseRow>();
  for (const c of shift.phaseChanges) {
    const before = getPhaseRow(db, c.phaseId);
    // The end moves with the tasks (it is derived from them); set it now so start <= end holds.
    const after: PhaseRow = { ...before, start_date: c.newStart, end_date: c.newEnd, updated_at: now };
    phaseRows.set(c.phaseId, after);
    if (before.start_date === c.newStart) continue;
    writePhaseRow(db, after);
    writeAudit(db, userId, batchId, "phase_updated", "phase", c.phaseId, before, after);
  }
  const blocked = blockedPhases(db, projectId);
  for (const c of shift.taskChanges) {
    const before = getTaskRow(db, c.taskId);
    const after: TaskRow = { ...before, start_date: c.newStart, due_date: c.newDue, updated_at: now };
    writeTaskRow(db, after);
    writeAudit(db, userId, batchId, "task_updated", "task", c.taskId, before, after);
  }
  for (const c of shift.phaseChanges) recomputePhaseEnd(db, c.phaseId);
}

// ---- A phase/task write: blocked-state transitions, dependent shifting, results ----

export interface PhaseWrite {
  db: DB;
  userId: number;
  batchId: string;
  projectId: number;
  /** Blocked state before the write, to detect phases that became (un)blocked. */
  blockedBefore: Map<number, boolean>;
  /**
   * True for a forward user action; false for undo/redo. Only forward actions send "you can
   * start" notifications (an undo or redo merely restores an earlier state).
   */
  forward: boolean;
}

/** Call at the start of a write transaction, before anything changes. */
export function beginPhaseWrite(
  db: DB,
  userId: number,
  batchId: string,
  projectId: number,
  { forward = true }: { forward?: boolean } = {},
): PhaseWrite {
  return { db, userId, batchId, projectId, blockedBefore: blockedPhases(db, projectId), forward };
}

export interface PhaseScheduleResult {
  /** Phases moved, in schedule order (the moved phase first for a phase move). */
  phaseChanges: PhaseDateChange[];
  taskChanges: TaskDateChange[];
  /** Every phase this change touched, shifted, blocked or unblocked, as it is now. */
  phases: PhaseDTO[];
  /** True when one of those phases now ends after the project, so the UI offers to extend it. */
  exceedsProjectEnd: boolean;
  /** Set when a task now starts before the project, so the project start moved earlier to match. */
  projectStartChange: { oldStart: string; newStart: string } | null;
}

export interface CompleteOptions {
  /** Phases whose tasks changed: their derived ends are recomputed. */
  touched?: Iterable<number>;
  /** Phases whose end may have moved later: dependents are pushed to keep finish -> start. */
  shiftFrom?: Iterable<number>;
  /** A shift the caller already applied (phase move), merged into the result. */
  applied?: PhaseShiftResult;
}

/**
 * Finishes a write inside its transaction: recomputes derived phase ends, shifts dependent
 * phases (and their tasks) through finish -> start, applies blocked/unblocked transitions
 * (unblocked_at), calls the unblock hook, and builds the result.
 */
export function completePhaseWrite(w: PhaseWrite, options: CompleteOptions = {}): PhaseScheduleResult {
  const { db, projectId } = w;
  const touched = new Set(options.touched ?? []);
  for (const id of touched) recomputePhaseEnd(db, id);

  const phaseChanges = [...(options.applied?.phaseChanges ?? [])];
  const taskChanges = [...(options.applied?.taskChanges ?? [])];
  const sources = [...new Set(options.shiftFrom ?? [])];
  if (sources.length > 0) {
    const schedule = loadProjectSchedule(db, projectId);
    const existing = new Set(schedule.phases.map((p) => p.id));
    const shift = shiftDependentPhases(
      sources.filter((id) => existing.has(id)),
      schedule.phases,
      schedule.tasks,
      schedule.dependencies,
      cal,
    );
    applyPhaseShift(db, w.userId, w.batchId, projectId, shift);
    phaseChanges.push(...shift.phaseChanges);
    taskChanges.push(...shift.taskChanges);
  }

  const transitioned = reconcileBlocking(w);
  const projectStartChange = extendProjectStart(w);

  const ids = new Set([...touched, ...phaseChanges.map((c) => c.phaseId), ...transitioned]);
  const projectEnd = getProjectRow(db, projectId).predicted_end_date;
  const phases = loadPhaseList(db, projectId).phases.filter((p) => ids.has(p.id));
  return {
    phaseChanges,
    taskChanges,
    phases,
    exceedsProjectEnd: phases.some((p) => effectivePhaseEnd(p.startDate, p.endDate) > projectEnd),
    projectStartChange,
  };
}

/**
 * A task that starts before its project pulls the project start earlier to match (the project
 * contents stay where they are, unlike a project move). The project never shrinks from here:
 * moving tasks later leaves its start alone. Audited under the write's batch, so undo restores it.
 */
function extendProjectStart(w: PhaseWrite): { oldStart: string; newStart: string } | null {
  const { db, userId, batchId, projectId } = w;
  const earliest = db.prepare("SELECT MIN(start_date) FROM tasks WHERE project_id = ?").pluck().get(projectId) as string | null;
  const project = getProjectRow(db, projectId);
  if (earliest === null || earliest >= project.start_date) return null;
  db.prepare("UPDATE projects SET start_date = ?, updated_at = ? WHERE id = ?").run(earliest, nowISO(), projectId);
  writeAudit(
    db,
    userId,
    batchId,
    "project_start_extended",
    "project",
    projectId,
    { startDate: project.start_date },
    { startDate: earliest },
  );
  return { oldStart: project.start_date, newStart: earliest };
}

/**
 * Applies blocked-state transitions since `beginPhaseWrite` (spec §2.4):
 * - unblocked: `unblocked_at` = now; then, for a forward action that is not a dry run, the
 *   unblock hook runs (it writes the "you can start" notifications).
 * - (re)blocked: `unblocked_at` is cleared; tasks already started or finished keep their status.
 * Idempotent: rows already in the target state (e.g. restored by undo) are not rewritten, and
 * a phase restored with its `unblocked_at` (redo) does not count as newly unblocked.
 * Returns the ids of phases that changed state.
 */
function reconcileBlocking(w: PhaseWrite): number[] {
  const { db, userId, batchId, projectId } = w;
  const after = blockedPhases(db, projectId);
  const changed: number[] = [];
  const unblocked: number[] = [];
  const now = nowISO();
  for (const [id, blocked] of after) {
    const was = w.blockedBefore.get(id);
    if (was === undefined || was === blocked) continue;
    changed.push(id);
    const phase = getPhaseRow(db, id);
    if (!blocked) {
      if (phase.unblocked_at !== null) continue;
      const next: PhaseRow = { ...phase, unblocked_at: now, updated_at: now };
      writePhaseRow(db, next);
      writeAudit(db, userId, batchId, "phase_updated", "phase", id, phase, next);
      unblocked.push(id);
    } else {
      if (phase.unblocked_at !== null) {
        const next: PhaseRow = { ...phase, unblocked_at: null, updated_at: now };
        writePhaseRow(db, next);
        writeAudit(db, userId, batchId, "phase_updated", "phase", id, phase, next);
      }
    }
  }
  // Forward actions only: never undo/redo, never a preview (whose writes are rolled back anyway).
  if (unblocked.length > 0 && w.forward && !inDryRun(db)) phasesUnblocked(db, projectId, unblocked, batchId, userId);
  return changed;
}

// ---- Previews ----

export { dryRun } from "./writeContext.js";
