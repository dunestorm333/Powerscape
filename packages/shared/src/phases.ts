import { addDays, shiftDateTime, type ISODate, type LocalDateTime, type WorkingCalendar } from "./calendar.js";
import { autoShift, type ScheduleDependency } from "./scheduler.js";

export type PhaseId = number;
export const TASK_STATUSES = ["todo", "in_progress", "review", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
/** A top-level task's priority, lowest first; a task may have none, and sub-tasks never do. */
export const TASK_PRIORITIES = ["low", "medium", "high"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

/** Sorts High first, then Medium, Low and no priority; ties keep their order (a stable sort). */
export function byPriority(a: { priority: TaskPriority | null }, b: { priority: TaskPriority | null }): number {
  const rank = (p: TaskPriority | null) => (p === null ? -1 : TASK_PRIORITIES.indexOf(p));
  return rank(b.priority) - rank(a.priority);
}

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

/**
 * The incomplete phases upstream of `phaseId`, following dependencies all the way back
 * (whole-chain blocking). Direct predecessors come first, then indirect ones, each
 * group in nearest-first order. A phase is "incomplete" when it has an open task, so an empty
 * phase never blocks by itself, and it blocks the phases after it only through its own upstream
 * (an empty phase can't be used to skip the chain).
 */
export function incompleteUpstream(
  phaseId: PhaseId,
  dependencies: readonly { sourcePhaseId: PhaseId; targetPhaseId: PhaseId }[],
  complete: ReadonlyMap<PhaseId, boolean>,
): { phaseId: PhaseId; direct: boolean }[] {
  const direct = new Set(dependencies.filter((d) => d.targetPhaseId === phaseId).map((d) => d.sourcePhaseId));
  const seen = new Set<PhaseId>([phaseId]);
  const out: { phaseId: PhaseId; direct: boolean }[] = [];
  let frontier = [...direct];
  while (frontier.length > 0) {
    const next: PhaseId[] = [];
    for (const id of frontier) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (complete.get(id) === false) out.push({ phaseId: id, direct: direct.has(id) });
      for (const d of dependencies) if (d.targetPhaseId === id) next.push(d.sourcePhaseId);
    }
    frontier = next;
  }
  return out.sort((a, b) => Number(b.direct) - Number(a.direct));
}

/**
 * A phase is behind when less is done than the share of its date range already elapsed.
 * Phases without tasks, without dates (the personal board) and phases that have not started are
 * never behind.
 */
export function isPhaseBehind(
  phase: { startDate: ISODate | null; endDate: ISODate | null },
  progress: Progress,
  today: ISODate,
  cal: WorkingCalendar,
): boolean {
  if (progress.percent === null || phase.startDate === null || phase.endDate === null) return false;
  if (today <= phase.startDate) return false;
  if (today > phase.endDate) return progress.done < progress.total;
  const span = cal.workingDaysBetween(phase.startDate, phase.endDate);
  if (span <= 0) return false;
  const elapsed = cal.workingDaysBetween(phase.startDate, today) / span;
  return progress.done / progress.total < elapsed;
}

/**
 * A phase is overdue when its end date is before today and at least one of its tasks is still
 * open. Empty phases, phases whose tasks are all done and undated phases (the personal
 * board, the backlog) never are. Blocked phases can be: they are still late against their dates.
 */
export function isPhaseOverdue(phase: { endDate: ISODate | null }, progress: Pick<Progress, "done" | "total">, today: ISODate): boolean {
  return phase.endDate !== null && today > phase.endDate && progress.done < progress.total;
}

/** A phase's escalation level, from calm to most urgent. */
export const PHASE_ESCALATIONS = ["on_track", "behind", "overdue"] as const;
export type PhaseEscalation = (typeof PHASE_ESCALATIONS)[number];

/**
 * Escalation of a phase from the data it already has: **overdue** past its end date with tasks
 * still open, otherwise **behind** when less is done than the share of its date range already
 * elapsed (`isPhaseBehind`, so on its end date anything incomplete is behind), otherwise
 * **on track**. Empty, undated and not-yet-started phases are always on track.
 */
export function phaseEscalation(
  phase: { startDate: ISODate | null; endDate: ISODate | null },
  progress: Progress,
  today: ISODate,
  cal: WorkingCalendar,
): PhaseEscalation {
  if (isPhaseOverdue(phase, progress, today)) return "overdue";
  if (isPhaseBehind(phase, progress, today, cal)) return "behind";
  return "on_track";
}

export interface SchedulablePhase {
  id: PhaseId;
  startDate: ISODate;
  endDate: ISODate;
}

/** An open task that may carry a reminder along with its phase. */
export interface SchedulableTask {
  id: number;
  phaseId: PhaseId;
  reminderAt: LocalDateTime | null;
}

export interface PhaseDependency {
  /** Predecessor phase. */
  sourcePhaseId: PhaseId;
  /** Successor phase. */
  targetPhaseId: PhaseId;
}

export interface ReminderChange {
  taskId: number;
  oldReminder: LocalDateTime;
  newReminder: LocalDateTime;
}

export interface PhaseDateChange {
  phaseId: PhaseId;
  oldStart: ISODate;
  oldEnd: ISODate;
  newStart: ISODate;
  newEnd: ISODate;
  /** Working days the phase's start moved by (its tasks' reminders move by the same). */
  shiftDays: number;
}

export interface PhaseShiftResult {
  /** The moved phase first, then shifted dependents in schedule order. */
  phaseChanges: PhaseDateChange[];
  /** Reminders carried along by the phases that moved. */
  reminderChanges: ReminderChange[];
}

function reminderChangesFor(tasks: readonly SchedulableTask[], phaseId: PhaseId, days: number, cal: WorkingCalendar): ReminderChange[] {
  if (days === 0) return [];
  return tasks
    .filter((t) => t.phaseId === phaseId && t.reminderAt !== null)
    .map((t) => ({ taskId: t.id, oldReminder: t.reminderAt!, newReminder: shiftDateTime(t.reminderAt!, days, cal) }));
}

/**
 * Sets `phaseId` to run from `newStart` to `newEnd` and pushes dependent phases later through
 * finish -> start dependencies, using the project auto-shift engine (each keeps its length).
 * Every phase whose start moved carries its tasks' reminders by the same number of working days.
 * Phases never pull earlier.
 */
export function previewPhaseMove(
  phaseId: PhaseId,
  newStart: ISODate,
  newEnd: ISODate,
  phases: readonly SchedulablePhase[],
  tasks: readonly SchedulableTask[],
  dependencies: readonly PhaseDependency[],
  cal: WorkingCalendar,
): PhaseShiftResult {
  const byId = new Map(phases.map((p) => [p.id, p]));
  const moved = byId.get(phaseId);
  if (!moved) throw new Error(`Unknown phase ${phaseId}`);

  const scheduled = new Map(phases.map((p) => [p.id, { id: p.id, startDate: p.startDate, endDate: p.endDate, isPinned: false }]));
  scheduled.set(phaseId, { id: phaseId, startDate: newStart, endDate: newEnd, isPinned: false });

  const deps: ScheduleDependency[] = dependencies.map((d) => ({
    sourceProjectId: d.sourcePhaseId,
    targetProjectId: d.targetPhaseId,
    type: "FS",
    lagDays: 0,
  }));
  const { changes } = autoShift(phaseId, scheduled, deps, cal);

  const next = new Map<PhaseId, { newStart: ISODate; newEnd: ISODate }>();
  if (newStart !== moved.startDate || newEnd !== moved.endDate) next.set(phaseId, { newStart, newEnd });
  for (const [id, c] of changes) next.set(id, { newStart: c.newStart, newEnd: c.newEnd });

  const phaseChanges: PhaseDateChange[] = [];
  const reminderChanges: ReminderChange[] = [];
  for (const [id, n] of next) {
    const p = byId.get(id)!;
    const shiftDays = cal.workingDaysBetween(p.startDate, n.newStart);
    reminderChanges.push(...reminderChangesFor(tasks, id, shiftDays, cal));
    phaseChanges.push({ phaseId: id, oldStart: p.startDate, oldEnd: p.endDate, newStart: n.newStart, newEnd: n.newEnd, shiftDays });
  }
  return { phaseChanges, reminderChanges };
}

/**
 * The earliest start a phase's finish -> start predecessors allow: the day after the latest
 * predecessor end (a weekend day counts, so a Saturday phase may follow a Friday one). Null
 * without predecessors. Like projects, dependents are only ever pushed later; a phase moved by
 * the user may not start before this date.
 */
export function earliestPhaseStart(
  phaseId: PhaseId,
  phases: readonly SchedulablePhase[],
  dependencies: readonly PhaseDependency[],
  _cal: WorkingCalendar,
): ISODate | null {
  const byId = new Map(phases.map((p) => [p.id, p]));
  let earliest: ISODate | null = null;
  for (const d of dependencies) {
    if (d.targetPhaseId !== phaseId) continue;
    const pred = byId.get(d.sourcePhaseId);
    if (!pred) continue;
    // Any day after the predecessor ends, weekends included (as in autoShift).
    const required = addDays(pred.endDate, 1);
    if (earliest === null || required > earliest) earliest = required;
  }
  return earliest;
}

/**
 * Pushes every phase downstream of `changedIds` later where a finish -> start dependency is
 * violated (e.g. after a new link), carrying their reminders by the same working days. The changed
 * phases themselves don't move. Each phase appears at most once in the result, with its total shift.
 */
export function shiftDependentPhases(
  changedIds: readonly PhaseId[],
  phases: readonly SchedulablePhase[],
  tasks: readonly SchedulableTask[],
  dependencies: readonly PhaseDependency[],
  cal: WorkingCalendar,
): PhaseShiftResult {
  let currentPhases = [...phases];
  const order: PhaseId[] = [];
  for (const id of changedIds) {
    const source = currentPhases.find((p) => p.id === id);
    if (!source) throw new Error(`Unknown phase ${id}`);
    const step = previewPhaseMove(id, source.startDate, source.endDate, currentPhases, tasks, dependencies, cal);
    const phaseMoves = new Map(step.phaseChanges.map((c) => [c.phaseId, c]));
    for (const c of step.phaseChanges) if (!order.includes(c.phaseId)) order.push(c.phaseId);
    currentPhases = currentPhases.map((p) => {
      const c = phaseMoves.get(p.id);
      return c ? { ...p, startDate: c.newStart, endDate: c.newEnd } : p;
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
  // Reminders follow their phase's total shift (a phase moved twice is shifted once, by the sum).
  const reminderChanges = phaseChanges.flatMap((c) => reminderChangesFor(tasks, c.phaseId, c.shiftDays, cal));
  return { phaseChanges, reminderChanges };
}

/** A phase's dates as set in one go (the project's Schedule dialog). */
export interface PhaseDateEdit {
  id: PhaseId;
  startDate: ISODate;
  endDate: ISODate;
}

/**
 * Sets every edited phase to its dates exactly as given (a no-op edit is dropped) and pushes the
 * phases that wait on them later where a finish -> start dependency is now violated. Edited
 * phases carry their tasks' reminders by the working days their start moved; pushed phases carry
 * theirs. The result lists the edited phases first, then the pushed ones. A pushed phase that was
 * itself edited means the edits break a dependency among themselves: it is listed in `blocked`
 * with the earliest start its predecessors allow, and callers refuse the save.
 */
export function previewPhaseSchedule(
  edits: readonly PhaseDateEdit[],
  phases: readonly SchedulablePhase[],
  tasks: readonly SchedulableTask[],
  dependencies: readonly PhaseDependency[],
  cal: WorkingCalendar,
): PhaseShiftResult & { blocked: { phaseId: PhaseId; earliestStart: ISODate }[] } {
  const byId = new Map(phases.map((p) => [p.id, p]));
  const changed = new Map<PhaseId, PhaseDateEdit>();
  for (const e of edits) {
    const p = byId.get(e.id);
    if (!p) throw new Error(`Unknown phase ${e.id}`);
    if (p.startDate !== e.startDate || p.endDate !== e.endDate) changed.set(e.id, e);
  }

  const edited: PhaseDateChange[] = [...changed.values()].map((e) => {
    const p = byId.get(e.id)!;
    return {
      phaseId: e.id,
      oldStart: p.startDate,
      oldEnd: p.endDate,
      newStart: e.startDate,
      newEnd: e.endDate,
      shiftDays: cal.workingDaysBetween(p.startDate, e.startDate),
    };
  });
  const withEdits = phases.map((p) => {
    const e = changed.get(p.id);
    return e ? { id: p.id, startDate: e.startDate, endDate: e.endDate } : p;
  });
  const pushed = shiftDependentPhases([...changed.keys()], withEdits, tasks, dependencies, cal);

  const blocked = pushed.phaseChanges.filter((c) => changed.has(c.phaseId)).map((c) => ({ phaseId: c.phaseId, earliestStart: c.newStart }));
  const dependents = pushed.phaseChanges.filter((c) => !changed.has(c.phaseId));
  return {
    phaseChanges: [...edited, ...dependents],
    reminderChanges: [
      ...edited.flatMap((c) => reminderChangesFor(tasks, c.phaseId, c.shiftDays, cal)),
      ...pushed.reminderChanges.filter((r) => !changed.has(tasks.find((t) => t.id === r.taskId)!.phaseId)),
    ],
    blocked,
  };
}
