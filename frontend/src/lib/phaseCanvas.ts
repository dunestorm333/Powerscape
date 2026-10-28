/*
 * Pure logic behind the focus view's phase canvas (PROJECT_PLAN.md §2.4, §5.5): grouping and
 * ordering tasks, optimistic cache edits with recomputed progress, drop positions, default dates
 * and the date ruler's lane layout. No React, so it is unit-tested directly.
 */
import {
  daysBetween,
  derivePhaseEnd,
  effectivePhaseEnd,
  phaseProgress,
  progressOf,
  QUADRANTS,
  type ISODate,
  type MemberDTO,
  type PhaseDTO,
  type PhaseListDTO,
  type Progress,
  type Quadrant,
  type StakeholderDTO,
  type TaskDTO,
  type TaskStatus,
  type WorkingCalendar,
} from "@powerscape/shared";

const byOrder = (a: TaskDTO, b: TaskDTO) => a.orderIndex - b.orderIndex || a.id - b.id;

/** Each phase's tasks in checklist order. Every phase has an entry, even when empty. */
export function tasksByPhase(phases: readonly PhaseDTO[], tasks: readonly TaskDTO[]): Map<number, TaskDTO[]> {
  const groups = new Map<number, TaskDTO[]>(phases.map((p) => [p.id, []]));
  for (const t of tasks) groups.get(t.phaseId)?.push(t);
  for (const list of groups.values()) list.sort(byOrder);
  return groups;
}

/** Recomputes every phase's progress and derived end, and the project's progress, from its tasks. */
export function withDerived(list: PhaseListDTO): PhaseListDTO {
  const groups = tasksByPhase(list.phases, list.tasks);
  const phases = list.phases.map((p) => {
    const tasks = groups.get(p.id) ?? [];
    return { ...p, progress: phaseProgress(tasks), endDate: derivePhaseEnd(tasks.map((t) => t.dueDate)) };
  });
  const done = list.tasks.filter((t) => t.status === "done").length;
  return { ...list, phases, progress: progressOf(done, list.tasks.length) };
}

/** Applies a task edit to the cached list (optimistic update). */
export function patchTask(list: PhaseListDTO, taskId: number, patch: Partial<TaskDTO>): PhaseListDTO {
  return withDerived({ ...list, tasks: list.tasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t)) });
}

/**
 * Moves a task to `index` among the other tasks of `toPhaseId` (the API's `orderIndex`
 * semantics: the position once the task itself is taken out), renumbering both phases.
 */
export function moveTaskInList(list: PhaseListDTO, taskId: number, toPhaseId: number, index: number): PhaseListDTO {
  const moving = list.tasks.find((t) => t.id === taskId);
  if (!moving) return list;
  const groups = tasksByPhase(list.phases, list.tasks);
  const from = (groups.get(moving.phaseId) ?? []).filter((t) => t.id !== taskId);
  const to = moving.phaseId === toPhaseId ? from : (groups.get(toPhaseId) ?? []).filter((t) => t.id !== taskId);
  const at = Math.max(0, Math.min(index, to.length));
  to.splice(at, 0, { ...moving, phaseId: toPhaseId });
  const order = new Map<number, { phaseId: number; orderIndex: number }>();
  from.forEach((t, i) => order.set(t.id, { phaseId: t.phaseId, orderIndex: i }));
  to.forEach((t, i) => order.set(t.id, { phaseId: toPhaseId, orderIndex: i }));
  return withDerived({
    ...list,
    tasks: list.tasks.map((t) => {
      const o = order.get(t.id);
      return o ? { ...t, ...o } : t;
    }),
  });
}

/** Removes a task from the cached list. */
export function removeTask(list: PhaseListDTO, taskId: number): PhaseListDTO {
  return withDerived({ ...list, tasks: list.tasks.filter((t) => t.id !== taskId) });
}

/** Puts the phases in the given id order (optimistic reorder). */
export function reorderPhasesInList(list: PhaseListDTO, phaseIds: readonly number[]): PhaseListDTO {
  const rank = new Map(phaseIds.map((id, i) => [id, i]));
  const phases = [...list.phases]
    .sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity))
    .map((p, i) => ({ ...p, orderIndex: i }));
  return { ...list, phases };
}

/** Status after ticking: done tasks reopen to To do, anything else is completed. */
export function toggledStatus(status: TaskStatus): TaskStatus {
  return status === "done" ? "todo" : "done";
}

/**
 * Where a dragged item lands among rows, from the pointer's Y and the vertical midpoints of the
 * rows it could land between (the dragged row itself excluded): before the first row whose
 * midpoint is below the pointer.
 */
export function insertionIndex(midpoints: readonly number[], y: number): number {
  const i = midpoints.findIndex((m) => y < m);
  return i === -1 ? midpoints.length : i;
}

/** `ids` with `id` moved to `index` (clamped). Returns the same order when it doesn't move. */
export function moveIdTo<T>(ids: readonly T[], id: T, index: number): T[] {
  const rest = ids.filter((x) => x !== id);
  if (rest.length === ids.length) return [...ids];
  const at = Math.max(0, Math.min(index, rest.length));
  rest.splice(at, 0, id);
  return rest;
}

/** `ids` with `id` stepped one place left (-1) or right (+1), or null at either end. */
export function moveIdBy<T>(ids: readonly T[], id: T, delta: -1 | 1): T[] | null {
  const i = ids.indexOf(id);
  if (i === -1 || i + delta < 0 || i + delta >= ids.length) return null;
  return moveIdTo(ids, id, i + delta);
}

/** "5 / 7 · 71%", or "No tasks" for an empty phase (§2.4). */
export function progressLabel(progress: Progress): string {
  return progress.percent === null ? "No tasks" : `${progress.done} / ${progress.total} · ${progress.percent}%`;
}

/**
 * Default dates for a new task in `phase`: it starts on today or the phase start, whichever is
 * later (moved to a working day), and is due at the phase's current end, or a working week after
 * its start when the phase is empty or already over.
 */
export function defaultTaskDates(
  phase: Pick<PhaseDTO, "startDate" | "endDate">,
  today: ISODate,
  cal: WorkingCalendar,
): { startDate: ISODate; dueDate: ISODate } {
  let startDate = today > phase.startDate ? today : phase.startDate;
  if (!cal.isWorkingDay(startDate)) startDate = cal.addWorkingDays(startDate, 1);
  const dueDate = phase.endDate && phase.endDate >= startDate ? phase.endDate : cal.addWorkingDays(startDate, 4);
  return { startDate, dueDate };
}

/**
 * Dates for a task moving into `phase`. A task may not start before its phase (§2.4), so one that
 * would is moved to start on the phase start, keeping its length in working days. Null when its
 * dates already fit.
 */
export function datesForPhaseMove(
  task: Pick<TaskDTO, "startDate" | "dueDate">,
  phase: Pick<PhaseDTO, "startDate">,
  cal: WorkingCalendar,
): { startDate: ISODate; dueDate: ISODate } | null {
  if (task.startDate >= phase.startDate) return null;
  const length = cal.workingDaysBetween(task.startDate, task.dueDate);
  return { startDate: phase.startDate, dueDate: cal.addWorkingDays(phase.startDate, length) };
}

/** Default start for a new phase: the working day after the last phase ends, or the project start. */
export function defaultPhaseStart(
  phases: readonly Pick<PhaseDTO, "startDate" | "endDate" | "orderIndex">[],
  projectStart: ISODate,
  cal: WorkingCalendar,
): ISODate {
  const last = [...phases].sort((a, b) => a.orderIndex - b.orderIndex).at(-1);
  if (!last) return projectStart;
  const next = cal.addWorkingDays(effectivePhaseEnd(last.startDate, last.endDate), 1);
  return next > projectStart ? next : projectStart;
}

export interface OwnerOption {
  id: number;
  name: string;
}

/** People a task can be assigned to: project members and stakeholders (§2.4), by name. */
export function ownerOptions(members: readonly MemberDTO[], stakeholders: readonly StakeholderDTO[]): OwnerOption[] {
  const byId = new Map<number, OwnerOption>();
  for (const m of members) byId.set(m.userId, { id: m.userId, name: m.displayName });
  for (const s of stakeholders) if (!byId.has(s.userId)) byId.set(s.userId, { id: s.userId, name: s.displayName });
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** New tasks are owned by the current user when they can own one, else by the project owner. */
export function defaultOwnerId(options: readonly OwnerOption[], meId: number, projectOwnerId: number): number {
  if (options.some((o) => o.id === meId)) return meId;
  return projectOwnerId;
}

export function quadrantCounts(tasks: readonly Pick<TaskDTO, "quadrant" | "status">[]): Record<Quadrant, number> {
  const counts = Object.fromEntries(QUADRANTS.map((q) => [q, 0])) as Record<Quadrant, number>;
  for (const t of tasks) if (t.status !== "done") counts[t.quadrant]++;
  return counts;
}

export interface RulerBar {
  phaseId: number;
  lane: number;
  /** Position and width as percentages of the ruler. */
  left: number;
  width: number;
}

export interface RulerLayout {
  start: ISODate;
  end: ISODate;
  lanes: number;
  bars: RulerBar[];
}

/**
 * The slim date ruler across the top of the canvas: spans the project's dates (widened to any
 * phase that runs past them), with each phase as a bar under its dates. Overlapping phases stack
 * into lanes (§5.5). Dates are inclusive; an empty phase is a one-day marker on its start.
 */
export function rulerLayout(
  phases: readonly Pick<PhaseDTO, "id" | "startDate" | "endDate">[],
  projectStart: ISODate,
  projectEnd: ISODate,
): RulerLayout {
  let start = projectStart;
  let end = projectEnd < projectStart ? projectStart : projectEnd;
  for (const p of phases) {
    if (p.startDate < start) start = p.startDate;
    const e = effectivePhaseEnd(p.startDate, p.endDate);
    if (e > end) end = e;
  }
  const span = daysBetween(start, end) + 1;
  const laneEnds: ISODate[] = [];
  const bars = [...phases]
    .sort((a, b) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : a.id - b.id))
    .map((p) => {
      const e = effectivePhaseEnd(p.startDate, p.endDate);
      let lane = laneEnds.findIndex((laneEnd) => laneEnd < p.startDate);
      if (lane === -1) lane = laneEnds.push(e) - 1;
      else laneEnds[lane] = e;
      return {
        phaseId: p.id,
        lane,
        left: (daysBetween(start, p.startDate) / span) * 100,
        width: ((daysBetween(p.startDate, e) + 1) / span) * 100,
      };
    });
  return { start, end, lanes: Math.max(1, laneEnds.length), bars };
}

/** Month starts inside the ruler's range, as percentages, for the ruler's tick labels. */
export function rulerMonths(start: ISODate, end: ISODate): { date: ISODate; left: number }[] {
  const span = daysBetween(start, end) + 1;
  const months: { date: ISODate; left: number }[] = [];
  let [y, m] = start.split("-").map(Number) as [number, number];
  for (;;) {
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
    const date = `${y}-${String(m).padStart(2, "0")}-01`;
    if (date > end) break;
    months.push({ date, left: (daysBetween(start, date) / span) * 100 });
  }
  return months;
}

/** Position of the middle of `date` on the ruler as a percentage, or null when outside it. */
export function rulerOffset(layout: Pick<RulerLayout, "start" | "end">, date: ISODate): number | null {
  if (date < layout.start || date > layout.end) return null;
  return ((daysBetween(layout.start, date) + 0.5) / (daysBetween(layout.start, layout.end) + 1)) * 100;
}
