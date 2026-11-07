/*
 * Pure logic behind the focus view's phase canvas (PROJECT_PLAN.md §2.4, §5.5): grouping and
 * ordering tasks into cards (a linked sub-tasks card holds two), optimistic cache edits with recomputed
 * progress, drop positions and the date ruler's lane layout. No React, so it is unit-tested directly.
 */
import {
  daysBetween,
  progressOf,
  type ISODate,
  type MemberDTO,
  type PhaseDTO,
  type PhaseListDTO,
  type Progress,
  type SubscriberDTO,
  type TaskDTO,
  type TaskStatus,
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

/** A phase with both dates set (every phase of a roadmap project; board phases have none). */
export type DatedPhase<P extends Pick<PhaseDTO, "startDate" | "endDate"> = PhaseDTO> = P & { startDate: ISODate; endDate: ISODate };

/** The phases that have dates, typed as such. */
export function datedPhases<P extends Pick<PhaseDTO, "startDate" | "endDate">>(phases: readonly P[]): DatedPhase<P>[] {
  return phases.filter((p): p is DatedPhase<P> => p.startDate !== null && p.endDate !== null);
}

/**
 * One card on the canvas: a single task, or two linked tasks drawn as sections of the same card
 * (the one with the lower order index on top). `id` is the top task's id, the card's identity.
 */
export interface Card<T extends Pick<TaskDTO, "id" | "linkedId"> = TaskDTO> {
  id: number;
  tasks: T[];
}

/**
 * Groups a phase's top-level tasks (in checklist order) into cards: tasks sharing a linked id
 * become one card at the position of the first. A linked card whose partner isn't in the list (it is
 * filtered out, or on another phase) shows as an ordinary card.
 */
export function cardsOf<T extends Pick<TaskDTO, "id" | "linkedId">>(tasks: readonly T[]): Card<T>[] {
  const byLinked = new Map<number, Card<T>>();
  const cards: Card<T>[] = [];
  for (const t of tasks) {
    const open = t.linkedId === null ? undefined : byLinked.get(t.linkedId);
    if (open && open.tasks.length < 2) {
      open.tasks.push(t);
      continue;
    }
    const card: Card<T> = { id: t.id, tasks: [t] };
    cards.push(card);
    if (t.linkedId !== null) byLinked.set(t.linkedId, card);
  }
  return cards;
}

/** The API's `orderIndex` for dropping before card number `cardIndex` of `others`: the tasks before it. */
export function taskIndexOfCard(others: readonly Card<Pick<TaskDTO, "id" | "linkedId">>[], cardIndex: number): number {
  return others.slice(0, Math.max(0, cardIndex)).reduce((n, c) => n + c.tasks.length, 0);
}

/** Ids of the tasks of the card `taskId` belongs to (the task, then its linked partner). */
function linkedIds(list: PhaseListDTO, taskId: number): number[] {
  const t = list.tasks.find((x) => x.id === taskId);
  return t?.linkedWithId != null && list.tasks.some((x) => x.id === t.linkedWithId) ? [taskId, t.linkedWithId] : [taskId];
}

/** Recomputes every phase's progress and the project's progress from its tasks; each task and sub-task counts once. */
export function withDerived(list: PhaseListDTO): PhaseListDTO {
  const phases = list.phases.map((p) => {
    const mine = list.tasks.filter((t) => t.phaseId === p.id);
    return { ...p, progress: progressOf(mine.filter((t) => t.status === "done").length, mine.length) };
  });
  return { ...list, phases, progress: progressOf(list.tasks.filter((t) => t.status === "done").length, list.tasks.length) };
}

/** Applies a task edit to the cached list (optimistic update). */
export function patchTask(list: PhaseListDTO, taskId: number, patch: Partial<TaskDTO>): PhaseListDTO {
  return withDerived({ ...list, tasks: list.tasks.map((t) => (t.id === taskId ? { ...t, ...patch } : t)) });
}

/** The same edit applied to a task and, when it is linked, to the other section too (a dock drop). */
export function patchLinked(list: PhaseListDTO, taskId: number, patch: Partial<TaskDTO>): PhaseListDTO {
  const ids = linkedIds(list, taskId);
  return withDerived({ ...list, tasks: list.tasks.map((t) => (ids.includes(t.id) ? { ...t, ...patch } : t)) });
}

/**
 * Moves a task (with its linked partner, as one card) to `index` among the other tasks of
 * `toPhaseId` (the API's `orderIndex` semantics: the position once the card is taken out),
 * renumbering both phases.
 */
export function moveTaskInList(list: PhaseListDTO, taskId: number, toPhaseId: number, index: number): PhaseListDTO {
  const moving = list.tasks.find((t) => t.id === taskId);
  if (!moving) return list;
  const ids = linkedIds(list, taskId);
  const groups = tasksByPhase(list.phases, list.tasks);
  const lifted = (phaseId: number) => (groups.get(phaseId) ?? []).filter((t) => !ids.includes(t.id));
  const group = (groups.get(moving.phaseId) ?? []).filter((t) => ids.includes(t.id));
  const from = lifted(moving.phaseId);
  const to = moving.phaseId === toPhaseId ? from : lifted(toPhaseId);
  const at = Math.max(0, Math.min(index, to.length));
  to.splice(at, 0, ...group.map((t) => ({ ...t, phaseId: toPhaseId })));
  const order = new Map<number, { phaseId: number; orderIndex: number }>();
  from.forEach((t, i) => order.set(t.id, { phaseId: t.phaseId, orderIndex: i }));
  to.forEach((t, i) => order.set(t.id, { phaseId: toPhaseId, orderIndex: i }));
  return withDerived({
    ...list,
    tasks: list.tasks.map((t) => {
      const o = order.get(t.id);
      if (o) return { ...t, ...o };
      // Sub-tasks follow their parent to its new phase.
      return t.parentId !== null && ids.includes(t.parentId) ? { ...t, phaseId: toPhaseId } : t;
    }),
  });
}

/** Where a sub-task sits among its parent's sub-tasks (saved order), for Move up / Move down; index -1 when it isn't a sub-task. */
export function subtaskPosition(tasks: readonly TaskDTO[], task: Pick<TaskDTO, "id" | "parentId">): { index: number; count: number } {
  if (task.parentId === null) return { index: -1, count: 0 };
  const siblings = tasks.filter((t) => t.parentId === task.parentId).sort(byOrder);
  return { index: siblings.findIndex((t) => t.id === task.id), count: siblings.length };
}

/**
 * The API's `orderIndex` for a sub-task dropped into slot `slot` of its parent's list, where the
 * slots count every row including the dragged one (slot 0 is before the first row, slot n after
 * the last). Null when the drop leaves it where it is.
 */
export function subtaskDropIndex(from: number, slot: number): number | null {
  if (slot === from || slot === from + 1) return null;
  return slot > from ? slot - 1 : slot;
}

/**
 * Moves a sub-task to `index` among its siblings (the API's `orderIndex`: the position once it
 * is taken out), renumbering them. On a linked sub-tasks card the other section's mirrored list
 * makes the same move, as the server does.
 */
export function moveSubtaskInList<L extends { tasks: TaskDTO[] }>(list: L, taskId: number, index: number): L {
  const moving = list.tasks.find((t) => t.id === taskId);
  if (moving?.parentId == null) return list;
  const order = new Map<number, number>();
  const reorder = (parentId: number, from: number) => {
    const siblings = list.tasks.filter((t) => t.parentId === parentId).sort(byOrder);
    const mover = siblings[from];
    if (!mover) return;
    const rest = siblings.filter((t) => t !== mover);
    rest.splice(Math.max(0, Math.min(index, rest.length)), 0, mover);
    rest.forEach((t, i) => order.set(t.id, i));
  };
  const from = subtaskPosition(list.tasks, moving).index;
  reorder(moving.parentId, from);
  const parent = list.tasks.find((t) => t.id === moving.parentId);
  const partner = parent?.linkedWithId ?? null;
  // The mirrors sit at the same places in both sections.
  if (partner !== null && list.tasks.filter((t) => t.parentId === partner).length === subtaskPosition(list.tasks, moving).count) {
    reorder(partner, from);
  }
  return { ...list, tasks: list.tasks.map((t) => (order.has(t.id) ? { ...t, orderIndex: order.get(t.id)! } : t)) };
}

/**
 * Removes a task from the cached list with its sub-tasks. The other section of a linked sub-tasks card
 * stays as an ordinary card.
 */
export function removeTask(list: PhaseListDTO, taskId: number): PhaseListDTO {
  const gone = list.tasks.find((t) => t.id === taskId);
  const partner = gone?.linkedWithId ?? null;
  return withDerived({
    ...list,
    tasks: list.tasks
      .filter((t) => t.id !== taskId && t.parentId !== taskId)
      .map((t) => (t.id === partner ? { ...t, linkedId: null, linkedWithId: null } : t)),
  });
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

/** True when an edit moves a task into Done from another status (the moment worth celebrating). */
export function completesTask(before: Pick<TaskDTO, "status">, input: { status?: unknown }): boolean {
  return input.status === "done" && before.status !== "done";
}

/**
 * True when an edit takes a task into Done and, with it, lands the last open task of its phase, so
 * the phase becomes complete (§5.3 completion confetti). The edited task counts as done itself;
 * `phaseId` in the edit wins if the save also moves the task. A phase with no tasks never counts.
 */
export function completesPhase(
  tasks: readonly Pick<TaskDTO, "id" | "phaseId" | "status">[],
  task: Pick<TaskDTO, "id" | "phaseId" | "status">,
  input: { status?: unknown; phaseId?: unknown },
): boolean {
  if (!completesTask(task, input)) return false;
  const phaseId = typeof input.phaseId === "number" ? input.phaseId : task.phaseId;
  const inPhase = tasks.filter((t) => t.phaseId === phaseId);
  if (inPhase.length === 0) return false;
  return inPhase.every((t) => t.id === task.id || t.status === "done");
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
 * into lanes (§5.5). Dates are inclusive; a phase without dates (the personal board) isn't drawn.
 */
export function rulerLayout(
  allPhases: readonly Pick<PhaseDTO, "id" | "startDate" | "endDate">[],
  projectStart: ISODate,
  projectEnd: ISODate,
): RulerLayout {
  const phases = datedPhases(allPhases);
  let start = projectStart;
  let end = projectEnd < projectStart ? projectStart : projectEnd;
  for (const p of phases) {
    if (p.startDate < start) start = p.startDate;
    if (p.endDate > end) end = p.endDate;
  }
  const span = daysBetween(start, end) + 1;
  const laneEnds: ISODate[] = [];
  const bars = [...phases]
    .sort((a, b) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : a.id - b.id))
    .map((p) => {
      const e = p.endDate;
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
