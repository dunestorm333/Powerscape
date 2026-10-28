import type { ISODate, WorkingCalendar } from "./calendar.js";
import { autoShift, type ScheduleDependency } from "./scheduler.js";

export type PhaseId = number;
export const TASK_STATUSES = ["todo", "in_progress", "review", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface Progress {
  done: number;
  total: number;
  /** Whole-number percentage, or null when there are no tasks ("No tasks"). */
  percent: number | null;
}

export function progressOf(done: number, total: number): Progress {
  return { done, total, percent: total === 0 ? null : Math.round((done / total) * 100) };
}

/** Phase progress = done tasks / all tasks. */
export function phaseProgress(tasks: readonly { status: TaskStatus }[]): Progress {
  return progressOf(tasks.filter((t) => t.status === "done").length, tasks.length);
}

/** Project progress = done tasks / all tasks across every phase (not an average of percentages). */
export function projectProgress(phases: readonly Pick<Progress, "done" | "total">[]): Progress {
  return progressOf(
    phases.reduce((n, p) => n + p.done, 0),
    phases.reduce((n, p) => n + p.total, 0),
  );
}

/** A phase is complete when every task is done; an empty phase counts as complete. */
export function isPhaseComplete(progress: Pick<Progress, "done" | "total">): boolean {
  return progress.done === progress.total;
}

/** Phase end = latest task due date; null when the phase has no tasks. Never client-supplied. */
export function derivePhaseEnd(dueDates: readonly ISODate[]): ISODate | null {
  if (dueDates.length === 0) return null;
  return dueDates.reduce((latest, d) => (d > latest ? d : latest));
}

/** For scheduling an empty phase counts as ending on its start date. */
export function effectivePhaseEnd(startDate: ISODate, endDate: ISODate | null): ISODate {
  return endDate ?? startDate;
}

/**
 * A phase is behind when less is done than the share of its date range already elapsed.
 * Empty phases and phases that have not started are never behind.
 */
export function isPhaseBehind(
  phase: { startDate: ISODate; endDate: ISODate | null },
  progress: Progress,
  today: ISODate,
  cal: WorkingCalendar,
): boolean {
  if (progress.percent === null || phase.endDate === null) return false;
  if (today <= phase.startDate) return false;
  if (today > phase.endDate) return progress.done < progress.total;
  const span = cal.workingDaysBetween(phase.startDate, phase.endDate);
  if (span <= 0) return false;
  const elapsed = cal.workingDaysBetween(phase.startDate, today) / span;
  return progress.done / progress.total < elapsed;
}

export interface SchedulablePhase {
  id: PhaseId;
  startDate: ISODate;
  /** Derived end (latest task due date), or null when the phase has no tasks. */
  endDate: ISODate | null;
}

export interface SchedulableTask {
  id: number;
  phaseId: PhaseId;
  startDate: ISODate;
  dueDate: ISODate;
}

export interface PhaseDependency {
  /** Predecessor phase. */
  sourcePhaseId: PhaseId;
  /** Successor phase. */
  targetPhaseId: PhaseId;
}

export interface TaskDateChange {
  taskId: number;
  oldStart: ISODate;
  oldDue: ISODate;
  newStart: ISODate;
  newDue: ISODate;
}

export interface PhaseDateChange {
  phaseId: PhaseId;
  oldStart: ISODate;
  /** Derived end (null for an empty phase). */
  oldEnd: ISODate | null;
  newStart: ISODate;
  newEnd: ISODate | null;
  /** Working days the phase moved by. */
  shiftDays: number;
}

export interface PhaseShiftResult {
  /** The moved phase first, then shifted dependents in schedule order. */
  phaseChanges: PhaseDateChange[];
  taskChanges: TaskDateChange[];
}

/**
 * Moves `phaseId` to start on `newStart` and pushes dependent phases later through
 * finish -> start dependencies, using the project auto-shift engine. Every moved phase carries
 * all of its tasks by the same number of working days. Phases never pull earlier.
 */
export function previewPhaseMove(
  phaseId: PhaseId,
  newStart: ISODate,
  phases: readonly SchedulablePhase[],
  tasks: readonly SchedulableTask[],
  dependencies: readonly PhaseDependency[],
  cal: WorkingCalendar,
): PhaseShiftResult {
  const byId = new Map(phases.map((p) => [p.id, p]));
  const moved = byId.get(phaseId);
  if (!moved) throw new Error(`Unknown phase ${phaseId}`);

  const scheduled = new Map(
    phases.map((p) => [
      p.id,
      { id: p.id, startDate: p.startDate, endDate: effectivePhaseEnd(p.startDate, p.endDate), isPinned: false },
    ]),
  );
  const shiftDays = cal.workingDaysBetween(moved.startDate, newStart);
  const movedEnd = cal.addWorkingDays(effectivePhaseEnd(moved.startDate, moved.endDate), shiftDays);
  scheduled.set(phaseId, { id: phaseId, startDate: newStart, endDate: movedEnd, isPinned: false });

  const deps: ScheduleDependency[] = dependencies.map((d) => ({
    sourceProjectId: d.sourcePhaseId,
    targetProjectId: d.targetPhaseId,
    type: "FS",
    lagDays: 0,
  }));
  const { changes } = autoShift(phaseId, scheduled, deps, cal);

  const shifts = new Map<PhaseId, { newStart: ISODate; days: number }>();
  if (newStart !== moved.startDate) shifts.set(phaseId, { newStart, days: shiftDays });
  for (const [id, c] of changes) {
    shifts.set(id, { newStart: c.newStart, days: cal.workingDaysBetween(byId.get(id)!.startDate, c.newStart) });
  }

  const phaseChanges: PhaseDateChange[] = [];
  const taskChanges: TaskDateChange[] = [];
  for (const [id, shift] of shifts) {
    const p = byId.get(id)!;
    const moves = tasks
      .filter((t) => t.phaseId === id)
      .map((t) => ({
        taskId: t.id,
        oldStart: t.startDate,
        oldDue: t.dueDate,
        newStart: cal.addWorkingDays(t.startDate, shift.days),
        newDue: cal.addWorkingDays(t.dueDate, shift.days),
      }));
    taskChanges.push(...moves);
    phaseChanges.push({
      phaseId: id,
      oldStart: p.startDate,
      oldEnd: p.endDate,
      newStart: shift.newStart,
      newEnd: p.endDate === null ? null : derivePhaseEnd(moves.map((m) => m.newDue)),
      shiftDays: shift.days,
    });
  }
  return { phaseChanges, taskChanges };
}

/**
 * The earliest start a phase's finish -> start predecessors allow: the next working day after
 * the latest predecessor end (an empty predecessor ends on its start). Null without predecessors.
 * Like projects, dependents are only ever pushed later; a phase moved by the user may not start
 * before this date.
 */
export function earliestPhaseStart(
  phaseId: PhaseId,
  phases: readonly SchedulablePhase[],
  dependencies: readonly PhaseDependency[],
  cal: WorkingCalendar,
): ISODate | null {
  const byId = new Map(phases.map((p) => [p.id, p]));
  let earliest: ISODate | null = null;
  for (const d of dependencies) {
    if (d.targetPhaseId !== phaseId) continue;
    const pred = byId.get(d.sourcePhaseId);
    if (!pred) continue;
    const required = cal.addWorkingDays(effectivePhaseEnd(pred.startDate, pred.endDate), 1);
    if (earliest === null || required > earliest) earliest = required;
  }
  return earliest;
}

/**
 * Pushes every phase downstream of `changedIds` later where a finish -> start dependency is now
 * violated (e.g. after a task due date moved a phase end), carrying their tasks by the same
 * working days. The changed phases themselves don't move. `phases` and `tasks` must already hold
 * the changed dates. Each phase appears at most once in the result, with its total shift.
 */
export function shiftDependentPhases(
  changedIds: readonly PhaseId[],
  phases: readonly SchedulablePhase[],
  tasks: readonly SchedulableTask[],
  dependencies: readonly PhaseDependency[],
  cal: WorkingCalendar,
): PhaseShiftResult {
  let currentPhases = [...phases];
  let currentTasks = [...tasks];
  const order: PhaseId[] = [];
  for (const id of changedIds) {
    const source = currentPhases.find((p) => p.id === id);
    if (!source) throw new Error(`Unknown phase ${id}`);
    const step = previewPhaseMove(id, source.startDate, currentPhases, currentTasks, dependencies, cal);
    const phaseMoves = new Map(step.phaseChanges.map((c) => [c.phaseId, c]));
    const taskMoves = new Map(step.taskChanges.map((c) => [c.taskId, c]));
    for (const c of step.phaseChanges) if (!order.includes(c.phaseId)) order.push(c.phaseId);
    currentPhases = currentPhases.map((p) => {
      const c = phaseMoves.get(p.id);
      return c ? { ...p, startDate: c.newStart, endDate: c.newEnd } : p;
    });
    currentTasks = currentTasks.map((t) => {
      const c = taskMoves.get(t.id);
      return c ? { ...t, startDate: c.newStart, dueDate: c.newDue } : t;
    });
  }

  const original = new Map(phases.map((p) => [p.id, p]));
  const finalPhases = new Map(currentPhases.map((p) => [p.id, p]));
  const phaseChanges: PhaseDateChange[] = order.map((id) => {
    const before = original.get(id)!;
    const after = finalPhases.get(id)!;
    return {
      phaseId: id,
      oldStart: before.startDate,
      oldEnd: before.endDate,
      newStart: after.startDate,
      newEnd: after.endDate,
      shiftDays: cal.workingDaysBetween(before.startDate, after.startDate),
    };
  });
  const moved = new Set(order);
  const originalTasks = new Map(tasks.map((t) => [t.id, t]));
  const taskChanges: TaskDateChange[] = currentTasks
    .filter((t) => moved.has(t.phaseId))
    .map((t) => {
      const before = originalTasks.get(t.id)!;
      return { taskId: t.id, oldStart: before.startDate, oldDue: before.dueDate, newStart: t.startDate, newDue: t.dueDate };
    })
    .filter((c) => c.oldStart !== c.newStart || c.oldDue !== c.newDue);
  // Tasks follow their phases' schedule order, like previewPhaseMove.
  const rank = new Map(order.map((id, i) => [id, i]));
  const phaseOf = new Map(tasks.map((t) => [t.id, t.phaseId]));
  taskChanges.sort((a, b) => rank.get(phaseOf.get(a.taskId)!)! - rank.get(phaseOf.get(b.taskId)!)!);
  return { phaseChanges, taskChanges };
}
