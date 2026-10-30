/*
 * Pure logic behind the focus view's phase canvas (PROJECT_PLAN.md §2.4, §5.5): grouping and
 * ordering tasks, optimistic cache edits with recomputed progress, drop positions, default dates
 * and the date ruler's lane layout. No React, so it is unit-tested directly.
 */
import {
  daysBetween,
  derivePhaseEnd,
  effectivePhaseEnd,
  progressOf,
  QUADRANTS,
  type ISODate,
  type MemberDTO,
  type PhaseDTO,
  type PhaseListDTO,
  type Progress,
  type Quadrant,
  type SubscriberDTO,
  type TaskDTO,
  type TaskStatus,
  type WorkingCalendar,
} from "@powerscape/shared";

const byOrder = (a: TaskDTO, b: TaskDTO) => a.orderIndex - b.orderIndex || a.id - b.id;

/**
 * Each phase's top-level tasks in checklist order (sub-tasks hang under their parent, see
 * `subtasksByParent`). Every phase has an entry, even when empty.
 */
export function tasksByPhase(phases: readonly PhaseDTO[], tasks: readonly TaskDTO[]): Map<number, TaskDTO[]> {
  const groups = new Map<number, TaskDTO[]>(phases.map((p) => [p.id, []]));
  for (const t of tasks) if (t.parentId === null) groups.get(t.phaseId)?.push(t);
  for (const list of groups.values()) list.sort(byOrder);
  return groups;
}

/** Sub-tasks by parent id, each in order. */
export function subtasksByParent(tasks: readonly TaskDTO[]): Map<number, TaskDTO[]> {
  const groups = new Map<number, TaskDTO[]>();
  for (const t of tasks) {
    if (t.parentId !== null) groups.set(t.parentId, [...(groups.get(t.parentId) ?? []), t]);
  }
  for (const list of groups.values()) list.sort(byOrder);
  return groups;
}

type CardStatus = { taskId: number; status: TaskStatus; completedAt: string | null };

/** A sub-task's per-card statuses, or [] when it isn't shared (older cached data may lack the field). */
const cardStatusesOf = (t: Pick<TaskDTO, "status"> & { cardStatuses?: CardStatus[] }): CardStatus[] => t.cardStatuses ?? [];

/**
 * A sub-task's status under card `cardId`: that card's own entry when the sub-task is shared by
 * linked cards, else the row's own status (§Phase 4 revision 4).
 */
export function statusFor(task: Pick<TaskDTO, "status" | "cardStatuses">, cardId: number | null | undefined): TaskStatus {
  if (cardId === null || cardId === undefined) return task.status;
  return cardStatusesOf(task).find((e) => e.taskId === cardId)?.status ?? task.status;
}

/** The sub-task as shown under card `cardId`: its status and completion are that card's. */
export function forCard(task: TaskDTO, cardId: number | null | undefined): TaskDTO {
  if (cardId === null || cardId === undefined) return task;
  const entry = cardStatusesOf(task).find((e) => e.taskId === cardId);
  return entry ? { ...task, status: entry.status, completedAt: entry.completedAt } : task;
}

/** Whether changing this sub-task's status under a card must name the card (`forCardId`). */
export const isCardScoped = (task: Pick<TaskDTO, "status" | "cardStatuses">): boolean => cardStatusesOf(task).length > 0;

/** One progress entry: a task, or a (card, shared sub-task) pair, counted in the phase of its card. */
export interface ProgressEntry {
  phaseId: number;
  quadrant: Quadrant;
  status: TaskStatus;
}

/**
 * The progress entries of `tasks`. A shared sub-task adds one per member card, with that card's
 * own status, attributed to the phase and quadrant of the CARD (not of the holder whose phase the
 * shared row sits in); falls back to the row's own when the card isn't in `tasks`.
 */
export function progressEntries(tasks: readonly Pick<TaskDTO, "id" | "phaseId" | "quadrant" | "status" | "cardStatuses">[]): ProgressEntry[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out: ProgressEntry[] = [];
  for (const t of tasks) {
    const entries = cardStatusesOf(t);
    if (entries.length === 0) {
      out.push({ phaseId: t.phaseId, quadrant: t.quadrant, status: t.status });
      continue;
    }
    for (const e of entries) {
      const card = byId.get(e.taskId);
      out.push({ phaseId: card?.phaseId ?? t.phaseId, quadrant: card?.quadrant ?? t.quadrant, status: e.status });
    }
  }
  return out;
}

/** Done and total of progress entries, optionally only those in `phaseId`. */
export function countEntries(
  tasks: readonly Pick<TaskDTO, "id" | "phaseId" | "quadrant" | "status" | "cardStatuses">[],
  phaseId?: number,
): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const e of progressEntries(tasks)) {
    if (phaseId !== undefined && e.phaseId !== phaseId) continue;
    total++;
    if (e.status === "done") done++;
  }
  return { done, total };
}

/** Recomputes every phase's progress and derived end, and the project's progress, from its tasks. */
export function withDerived(list: PhaseListDTO): PhaseListDTO {
  // Progress counts every task of the phase, sub-tasks included; a linked card's shared sub-task
  // entries count in that card's phase. The derived end follows the tasks' rows.
  const entries = progressEntries(list.tasks);
  const phases = list.phases.map((p) => {
    const mine = entries.filter((e) => e.phaseId === p.id);
    const done = mine.filter((e) => e.status === "done").length;
    const tasks = list.tasks.filter((t) => t.phaseId === p.id);
    return { ...p, progress: progressOf(done, mine.length), endDate: derivePhaseEnd(tasks.map((t) => t.dueDate)) };
  });
  const all = countEntries(list.tasks);
  return { ...list, phases, progress: progressOf(all.done, all.total) };
}

/**
 * Sets a shared sub-task's status for one card only: that card's entry changes, and the row's own
 * status too when the card is the holder (the row's status is the holder's).
 */
export function setCardStatus(list: PhaseListDTO, taskId: number, cardId: number, status: TaskStatus, now = new Date().toISOString()): PhaseListDTO {
  const completedAt = status === "done" ? now : null;
  return withDerived({
    ...list,
    tasks: list.tasks.map((t) => {
      if (t.id !== taskId) return t;
      const cardStatuses = cardStatusesOf(t).map((e) => (e.taskId === cardId ? { ...e, status, completedAt } : e));
      return t.parentId === cardId ? { ...t, cardStatuses, status, completedAt } : { ...t, cardStatuses };
    }),
  });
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
      if (o) return { ...t, ...o };
      // Sub-tasks follow their parent to its new phase.
      return t.parentId === taskId ? { ...t, phaseId: toPhaseId } : t;
    }),
  });
}

/**
 * Removes a task from the cached list. Its sub-tasks go with it, unless it is linked: then the
 * shared sub-tasks are handed to another member of the group (which becomes the holder) and the
 * group dissolves when one card is left.
 */
export function removeTask(list: PhaseListDTO, taskId: number): PhaseListDTO {
  const gone = list.tasks.find((t) => t.id === taskId);
  const heir = gone && gone.linkedTaskIds && gone.linkedTaskIds.length > 0 ? gone.linkedTaskIds[0] : null;
  if (!gone || heir === null) {
    return withDerived({ ...list, tasks: list.tasks.filter((t) => t.id !== taskId && t.parentId !== taskId) });
  }
  const wasHolder = gone.subtaskHolderId === taskId;
  const heirTask = list.tasks.find((t) => t.id === heir);
  const dissolves = gone.linkedTaskIds.length === 1;
  const tasks = list.tasks
    .filter((t) => t.id !== taskId)
    .map((t) => {
      if (t.parentId === gone.subtaskHolderId) {
        // A shared sub-task: the gone card's status entry goes; a new holder's status becomes the row's own.
        const entries = cardStatusesOf(t);
        const heirEntry = entries.find((e) => e.taskId === heir);
        const kept = dissolves ? [] : entries.filter((e) => e.taskId !== taskId);
        if (!wasHolder) return { ...t, cardStatuses: kept };
        return {
          ...t,
          parentId: heir,
          phaseId: heirTask?.phaseId ?? t.phaseId,
          cardStatuses: kept,
          ...(heirEntry ? { status: heirEntry.status, completedAt: heirEntry.completedAt } : {}),
        };
      }
      if (!gone.linkedTaskIds.includes(t.id)) return t;
      const linkedTaskIds = t.linkedTaskIds.filter((id) => id !== taskId);
      const subtaskHolderId = wasHolder ? heir : t.subtaskHolderId;
      // A group left with one card dissolves.
      return linkedTaskIds.length === 0
        ? { ...t, linkGroupId: null, linkedTaskIds, subtaskHolderId: t.id }
        : { ...t, linkedTaskIds, subtaskHolderId };
    });
  return withDerived({ ...list, tasks });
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
 * The due date of the task a new task in `phaseId` follows: the latest-due task of that phase,
 * or, when it has none, of the nearest earlier phase that has tasks. Null when there is none.
 */
export function previousTaskDue(
  phases: readonly Pick<PhaseDTO, "id" | "orderIndex">[],
  tasks: readonly Pick<TaskDTO, "phaseId" | "dueDate">[],
  phaseId: number,
): ISODate | null {
  const ordered = [...phases].sort((a, b) => a.orderIndex - b.orderIndex);
  for (let i = ordered.findIndex((p) => p.id === phaseId); i >= 0; i--) {
    const dues = tasks.filter((t) => t.phaseId === ordered[i]!.id).map((t) => t.dueDate);
    if (dues.length > 0) return dues.reduce((a, b) => (a > b ? a : b));
  }
  return null;
}

/**
 * Default dates for a new task in `phase`: it starts a working day after the previous task is due
 * (`previousDue`, even across phases) and is due a working week later. Without a previous task it
 * starts on today or the phase start, whichever is later (moved to a working day), and is due at
 * the phase's current end, or a working week after its start when the phase is empty or over.
 */
export function defaultTaskDates(
  phase: Pick<PhaseDTO, "startDate" | "endDate">,
  previousDue: ISODate | null,
  today: ISODate,
  cal: WorkingCalendar,
): { startDate: ISODate; dueDate: ISODate } {
  if (previousDue) {
    const startDate = cal.addWorkingDays(previousDue, 1);
    return { startDate, dueDate: cal.addWorkingDays(startDate, 4) };
  }
  let startDate = today > phase.startDate ? today : phase.startDate;
  if (!cal.isWorkingDay(startDate)) startDate = cal.addWorkingDays(startDate, 1);
  const dueDate = phase.endDate && phase.endDate >= startDate ? phase.endDate : cal.addWorkingDays(startDate, 4);
  return { startDate, dueDate };
}

export interface OwnerOption {
  id: number;
  name: string;
}

/** People a task can be assigned to: project members and subscribers (§2.4), by name. */
export function ownerOptions(members: readonly MemberDTO[], subscribers: readonly SubscriberDTO[]): OwnerOption[] {
  const byId = new Map<number, OwnerOption>();
  for (const m of members) byId.set(m.userId, { id: m.userId, name: m.displayName });
  for (const s of subscribers) if (!byId.has(s.userId)) byId.set(s.userId, { id: s.userId, name: s.displayName });
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** New tasks are owned by the current user when they can own one, else by the project owner. */
export function defaultOwnerId(options: readonly OwnerOption[], meId: number, projectOwnerId: number): number {
  if (options.some((o) => o.id === meId)) return meId;
  return projectOwnerId;
}

export function quadrantCounts(
  tasks: readonly Pick<TaskDTO, "id" | "phaseId" | "quadrant" | "status" | "cardStatuses">[],
): Record<Quadrant, number> {
  const counts = Object.fromEntries(QUADRANTS.map((q) => [q, 0])) as Record<Quadrant, number>;
  // A sub-task shared by linked cards is open once per card that hasn't finished it.
  for (const e of progressEntries(tasks)) if (e.status !== "done") counts[e.quadrant]++;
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
 * into lanes (§5.5). Dates are inclusive; a phase without tasks isn't drawn.
 */
export function rulerLayout(
  allPhases: readonly Pick<PhaseDTO, "id" | "startDate" | "endDate">[],
  projectStart: ISODate,
  projectEnd: ISODate,
): RulerLayout {
  const phases = allPhases.filter((p) => p.endDate !== null);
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
