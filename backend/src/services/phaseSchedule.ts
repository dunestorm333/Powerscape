import {
  incompleteUpstream,
  shiftDependentPhases,
  type PhaseDTO,
  type PhaseDateChange,
  type PhaseDependency,
  type PhaseShiftResult,
  type ReminderChange,
  type SchedulablePhase,
  type SchedulableTask,
} from "@powerscape/shared";
import { inDryRun, nowISO, single, type DB } from "../db/postgres.js";
import { conflict, notFound } from "../errors.js";
import { writeAudit, writeAudits, type AuditEntry } from "./auditService.js";
import { phasesUnblocked } from "./phaseEvents.js";
import {
  getPhaseRow,
  getTaskRow,
  loadPhaseList,
  PHASE_ARCHIVED,
  writePhaseDates,
  writePhaseRow,
  writeTaskReminders,
  writeTaskRow,
  type PhaseRow,
  type TaskRow,
} from "./phaseService.js";
import { getProjectRow } from "./projectService.js";
import { projectCalendar } from "./workspaceSettingsService.js";

// ---- Reading the project's phase schedule ----

export interface ProjectSchedule {
  phases: SchedulablePhase[];
  tasks: SchedulableTask[];
  dependencies: (PhaseDependency & { id: number })[];
}

/** The ids of a project's unscheduled phases (no dates yet). */
export async function unscheduledPhaseIds(db: DB, projectId: number): Promise<Set<number>> {
  const rows = await db<{ id: number }[]>`
    SELECT id FROM project_phases WHERE project_id = ${projectId} AND start_date IS NULL AND archived_at IS NULL`;
  return new Set(rows.map((r) => r.id));
}

/**
 * Gives unscheduled phases their first dates, exactly as given. They have no dependencies and no
 * dates to shift reminders from, so nothing else moves (and they aren't reported as shifted).
 * Audited as a phase date change, so undo makes them unscheduled again.
 */
export async function placeUnscheduledPhases(
  db: DB,
  userId: number,
  batchId: string,
  edits: readonly { id: number; startDate: string; endDate: string }[],
): Promise<void> {
  const now = nowISO();
  for (const e of edits) {
    const before = await getPhaseRow(db, e.id);
    const after: PhaseRow = { ...before, start_date: e.startDate, end_date: e.endDate, updated_at: now };
    await writePhaseRow(db, after);
    await writeAudit(db, userId, batchId, "phase_updated", "phase", e.id, before, after);
  }
}

export async function loadProjectSchedule(db: DB, projectId: number): Promise<ProjectSchedule> {
  // Unscheduled phases take no part: they have no dates to shift and no dependencies. Nor do
  // archived ones: they keep their dates while archived, and their links (left out below with them)
  // neither push nor are pushed until the phase is restored.
  const phases = (
    await db<{ id: number; start_date: string; end_date: string | null }[]>`
      SELECT id, start_date, end_date FROM project_phases
      WHERE project_id = ${projectId} AND start_date IS NOT NULL AND archived_at IS NULL ORDER BY id`
  ).map((p) => ({ id: p.id, startDate: p.start_date, endDate: p.end_date ?? p.start_date }));
  // Open tasks with a reminder: the ones that move with their phase.
  const tasks = (
    await db<Pick<TaskRow, "id" | "phase_id" | "reminder_at">[]>`
      SELECT id, phase_id, reminder_at FROM tasks
      WHERE project_id = ${projectId} AND archived_at IS NULL AND reminder_at IS NOT NULL AND status <> 'done' ORDER BY id`
  ).map((t) => ({ id: t.id, phaseId: t.phase_id, reminderAt: t.reminder_at }));
  // A link to a phase that is unscheduled again (its scheduling undone) waits until it has dates.
  const dated = new Set(phases.map((p) => p.id));
  const dependencies = (await loadPhaseDependencies(db, projectId)).filter((d) => dated.has(d.sourcePhaseId) && dated.has(d.targetPhaseId));
  return { phases, tasks, dependencies };
}

/**
 * Every phase link of the project, archived phases' included: cycle checks need them, since an
 * archived phase comes back with its links. Scheduling and blocking leave those out themselves.
 */
export async function loadPhaseDependencies(db: DB, projectId: number): Promise<(PhaseDependency & { id: number })[]> {
  const rows = await db<{ id: number; source_phase_id: number; target_phase_id: number }[]>`
    SELECT d.id, d.source_phase_id, d.target_phase_id FROM phase_dependencies d
    JOIN project_phases p ON p.id = d.target_phase_id WHERE p.project_id = ${projectId} ORDER BY d.id`;
  return rows.map((d) => ({ id: d.id, sourcePhaseId: d.source_phase_id, targetPhaseId: d.target_phase_id }));
}

/**
 * Phase id -> blocked (some phase upstream, through any number of links, still has an open task).
 * Archived phases and their links take no part: a phase that waited on an archived one (or on a
 * chain through it) is no longer held up by it until it is restored.
 */
export async function blockedPhases(db: DB, projectId: number): Promise<Map<number, boolean>> {
  const incomplete = new Set(
    (await db<{ phase_id: number }[]>`SELECT DISTINCT phase_id FROM tasks WHERE project_id = ${projectId} AND archived_at IS NULL AND status <> 'done'`).map(
      (r) => r.phase_id,
    ),
  );
  const ids = (
    await db<{ id: number }[]>`SELECT id FROM project_phases WHERE project_id = ${projectId} AND archived_at IS NULL ORDER BY id`
  ).map((r) => r.id);
  const blocked = new Map(ids.map((id) => [id, false]));
  const complete = new Map(ids.map((id) => [id, !incomplete.has(id)]));
  const live = new Set(ids);
  const deps = (await loadPhaseDependencies(db, projectId)).filter((d) => live.has(d.sourcePhaseId) && live.has(d.targetPhaseId));
  for (const id of new Set(deps.map((d) => d.targetPhaseId))) {
    if (incompleteUpstream(id, deps, complete).length > 0) blocked.set(id, true);
  }
  return blocked;
}

/** The To-do gate: tasks of a blocked phase can't leave To do. */
export async function requireUnblocked(db: DB, phase: PhaseRow): Promise<void> {
  const dto = (await loadPhaseList(db, phase.project_id)).phases.find((p) => p.id === phase.id);
  if (dto?.isBlocked) {
    throw conflict(`"${phase.name}" is waiting on ${dto.waitingOn.join(", ")}, so its tasks can't leave To do yet`, {
      waitingOn: dto.waitingOn,
    });
  }
}

// ---- Writing shifts ----

/**
 * Writes a phase shift (as computed by previewPhaseMove or shiftDependentPhases): the phases'
 * new dates and their tasks' moved reminders, audited. A moved reminder is a new value, so a
 * reminder that already fired is armed again.
 */
export async function applyPhaseShift(db: DB, userId: number, batchId: string, shift: PhaseShiftResult): Promise<void> {
  const now = nowISO();
  const phaseIds = shift.phaseChanges.map((c) => c.phaseId);
  const taskIds = shift.reminderChanges.map((c) => c.taskId);
  // A row listed twice would read its own earlier write: keep that rare case row by row.
  if (new Set(phaseIds).size < phaseIds.length || new Set(taskIds).size < taskIds.length) {
    for (const c of shift.phaseChanges) {
      const before = await getPhaseRow(db, c.phaseId);
      if (before.start_date === c.newStart && before.end_date === c.newEnd) continue;
      const after: PhaseRow = { ...before, start_date: c.newStart, end_date: c.newEnd, updated_at: now };
      await writePhaseRow(db, after);
      await writeAudit(db, userId, batchId, "phase_updated", "phase", c.phaseId, before, after);
    }
    for (const c of shift.reminderChanges) await applyReminderChange(db, userId, batchId, c, now);
    return;
  }

  // Every row in one read and one write per table (a shift down a long chain moves many).
  const phases = await rowsById(db<PhaseRow[]>`SELECT * FROM project_phases WHERE id = ANY(${phaseIds}::int[])`);
  const tasks = await rowsById(db<TaskRow[]>`SELECT * FROM tasks WHERE id = ANY(${taskIds}::int[])`);
  const audits: AuditEntry[] = [];
  const phaseWrites: PhaseRow[] = [];
  for (const c of shift.phaseChanges) {
    const before = phases.get(c.phaseId);
    if (!before) throw notFound("Phase not found");
    // As getPhaseRow: an archived phase is never moved.
    if (before.archived_at !== null) throw conflict(PHASE_ARCHIVED);
    if (before.start_date === c.newStart && before.end_date === c.newEnd) continue;
    const after: PhaseRow = { ...before, start_date: c.newStart, end_date: c.newEnd, updated_at: now };
    phaseWrites.push(after);
    audits.push({ action: "phase_updated", entityType: "phase", entityId: c.phaseId, oldValues: before, newValues: after });
  }
  const taskWrites: TaskRow[] = [];
  for (const c of shift.reminderChanges) {
    const before = tasks.get(c.taskId);
    if (!before) throw notFound("Task not found");
    const after: TaskRow = { ...before, reminder_at: c.newReminder, updated_at: now };
    taskWrites.push(after);
    audits.push({ action: "task_updated", entityType: "task", entityId: c.taskId, oldValues: before, newValues: after });
  }
  await writePhaseDates(db, phaseWrites);
  await writeTaskReminders(db, taskWrites);
  await writeAudits(db, userId, batchId, audits);
}

async function rowsById<T extends { id: number }>(query: PromiseLike<readonly T[]>): Promise<Map<number, T>> {
  return new Map((await query).map((r) => [r.id, r]));
}

async function applyReminderChange(db: DB, userId: number, batchId: string, c: ReminderChange, now: string): Promise<void> {
  const before = await getTaskRow(db, c.taskId);
  const after: TaskRow = { ...before, reminder_at: c.newReminder, updated_at: now };
  await writeTaskRow(db, after);
  await writeAudit(db, userId, batchId, "task_updated", "task", c.taskId, before, after);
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
export async function beginPhaseWrite(
  db: DB,
  userId: number,
  batchId: string,
  projectId: number,
  { forward = true }: { forward?: boolean } = {},
): Promise<PhaseWrite> {
  return { db, userId, batchId, projectId, blockedBefore: await blockedPhases(db, projectId), forward };
}

export interface PhaseScheduleResult {
  /** Phases moved, in schedule order (the moved phase first for a phase move). */
  phaseChanges: PhaseDateChange[];
  /** Reminders moved with them. */
  reminderChanges: ReminderChange[];
  /** Every phase this change touched, shifted, blocked or unblocked, as it is now. */
  phases: PhaseDTO[];
  /** True when one of those phases now ends after the project, so the UI offers to extend it. */
  exceedsProjectEnd: boolean;
  /** Set when a phase now starts before the project, so the project start moved earlier to match. */
  projectStartChange: { oldStart: string; newStart: string } | null;
}

export interface CompleteOptions {
  /** Phases this change touched; they are reported in the result. */
  touched?: Iterable<number>;
  /** Phases whose end may have moved later (a new link): dependents are pushed to keep finish -> start. */
  shiftFrom?: Iterable<number>;
  /** A shift the caller already applied (phase move), merged into the result. */
  applied?: PhaseShiftResult;
  /** The caller set the project's start explicitly, so a phase before it must not pull it earlier. */
  keepProjectStart?: boolean;
}

/**
 * Finishes a write inside its transaction: shifts dependent phases (and their reminders) through
 * finish -> start, applies blocked/unblocked transitions (unblocked_at), calls the unblock hook,
 * and builds the result.
 */
export async function completePhaseWrite(w: PhaseWrite, options: CompleteOptions = {}): Promise<PhaseScheduleResult> {
  const { db, projectId } = w;
  const touched = new Set(options.touched ?? []);

  const phaseChanges = [...(options.applied?.phaseChanges ?? [])];
  const reminderChanges = [...(options.applied?.reminderChanges ?? [])];
  const sources = [...new Set(options.shiftFrom ?? [])];
  if (sources.length > 0) {
    const schedule = await loadProjectSchedule(db, projectId);
    const existing = new Set(schedule.phases.map((p) => p.id));
    const shift = shiftDependentPhases(
      sources.filter((id) => existing.has(id)),
      schedule.phases,
      schedule.tasks,
      schedule.dependencies,
      await projectCalendar(db, projectId),
    );
    await applyPhaseShift(db, w.userId, w.batchId, shift);
    phaseChanges.push(...shift.phaseChanges);
    reminderChanges.push(...shift.reminderChanges);
  }

  const transitioned = await reconcileBlocking(w);
  const projectStartChange = options.keepProjectStart ? null : await extendProjectStart(db, w.userId, w.batchId, projectId);

  const ids = new Set([...touched, ...phaseChanges.map((c) => c.phaseId), ...transitioned]);
  const projectEnd = (await getProjectRow(db, projectId)).predicted_end_date;
  const phases = (await loadPhaseList(db, projectId)).phases.filter((p) => ids.has(p.id));
  return {
    phaseChanges,
    reminderChanges,
    phases,
    exceedsProjectEnd: phases.some((p) => p.endDate !== null && p.endDate > projectEnd),
    projectStartChange,
  };
}

/**
 * A phase that starts before its project pulls the project start earlier to match (the project
 * contents stay where they are, unlike a project move). The project never shrinks from here:
 * moving phases later leaves its start alone. Audited under the write's batch, so undo restores
 * it. Personal projects are undated and never extended.
 */
export async function extendProjectStart(
  db: DB,
  userId: number,
  batchId: string,
  projectId: number,
): Promise<{ oldStart: string; newStart: string } | null> {
  const project = await getProjectRow(db, projectId);
  if (project.personal_owner_id !== null) return null;
  const { earliest } = await single(db<{ earliest: string | null }[]>`
    SELECT MIN(start_date) AS earliest FROM project_phases WHERE project_id = ${projectId} AND archived_at IS NULL`);
  if (earliest === null || earliest >= project.start_date) return null;
  await db`UPDATE projects SET start_date = ${earliest}, updated_at = ${nowISO()} WHERE id = ${projectId}`;
  await writeAudit(
    db,
    userId,
    batchId,
    "project_start_extended",
    "project",
    projectId,
    // The end date is unchanged; it is recorded so the activity log can show the project's dates.
    { startDate: project.start_date, predictedEndDate: project.predicted_end_date },
    { startDate: earliest, predictedEndDate: project.predicted_end_date },
  );
  return { oldStart: project.start_date, newStart: earliest };
}

/**
 * Applies blocked-state transitions since `beginPhaseWrite`:
 * - unblocked: `unblocked_at` = now; then, for a forward action that is not a dry run, the
 *   unblock hook runs (it writes the "you can start" notifications).
 * - (re)blocked: `unblocked_at` is cleared; tasks already started or finished keep their status.
 * Idempotent: rows already in the target state (e.g. restored by undo) are not rewritten, and
 * a phase restored with its `unblocked_at` (redo) does not count as newly unblocked.
 * Returns the ids of phases that changed state.
 */
async function reconcileBlocking(w: PhaseWrite): Promise<number[]> {
  const { db, userId, batchId, projectId } = w;
  const after = await blockedPhases(db, projectId);
  const changed: number[] = [];
  const unblocked: number[] = [];
  const now = nowISO();
  for (const [id, blocked] of after) {
    const was = w.blockedBefore.get(id);
    if (was === undefined || was === blocked) continue;
    changed.push(id);
    const phase = await getPhaseRow(db, id);
    if (!blocked) {
      if (phase.unblocked_at !== null) continue;
      const next: PhaseRow = { ...phase, unblocked_at: now, updated_at: now };
      await writePhaseRow(db, next);
      await writeAudit(db, userId, batchId, "phase_updated", "phase", id, phase, next);
      unblocked.push(id);
    } else {
      if (phase.unblocked_at !== null) {
        const next: PhaseRow = { ...phase, unblocked_at: null, updated_at: now };
        await writePhaseRow(db, next);
        await writeAudit(db, userId, batchId, "phase_updated", "phase", id, phase, next);
      }
    }
  }
  // Forward actions only: never undo/redo, never a preview (whose writes are rolled back anyway).
  if (unblocked.length > 0 && w.forward && !inDryRun()) await phasesUnblocked(db, projectId, unblocked, batchId, userId);
  return changed;
}

// ---- Previews ----

export { dryRun } from "../db/postgres.js";
