import type { ISODate, WorkingCalendar } from "./calendar.js";

export type ProjectId = number;
export type DependencyType = "FS" | "SS" | "FF";

export interface ScheduledProject {
  id: ProjectId;
  startDate: ISODate;
  endDate: ISODate;
  /** Pinned projects are never moved by auto-shift; violations are reported as conflicts. */
  isPinned: boolean;
  /**
   * The day a completed project actually finished. Its dependents are scheduled from this day
   * rather than its planned `endDate`, so a chain moves up when work finishes early.
   */
  completedOn?: ISODate | null;
  /** Under way (Active): projects waiting on it can't be moved to start before it ends. */
  inProgress?: boolean;
}

/** The day a project's dependents count from: when it actually finished, else its planned end. */
function chainEnd(p: ScheduledProject): ISODate {
  return p.completedOn ?? p.endDate;
}

export interface ScheduleDependency {
  /** Predecessor. */
  sourceProjectId: ProjectId;
  /** Successor. */
  targetProjectId: ProjectId;
  type: DependencyType;
  /** Working days; negative = lead. */
  lagDays: number;
}

export interface DateChange {
  oldStart: ISODate;
  oldEnd: ISODate;
  newStart: ISODate;
  newEnd: ISODate;
}

export interface Conflict {
  projectId: ProjectId;
  requiredStart: ISODate;
  /**
   * Set when the moved project itself would start before `waitsOn`, a project it waits on that is
   * under way (its planned end) or completed (the day it really finished): work can't be planned
   * before what it waits on is done.
   */
  waitsOn?: ProjectId;
}

export interface ShiftResult {
  changes: Map<ProjectId, DateChange>;
  conflicts: Conflict[];
}

function groupBy<T, K>(items: readonly T[], key: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const group = groups.get(k);
    if (group) group.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

/**
 * Pushes every project downstream of `movedId` later where a dependency is violated.
 * `projects` must already contain the moved project's new dates. Dependents are only
 * ever pushed later, never pulled earlier. Inputs are never mutated.
 */
export function autoShift(
  movedId: ProjectId,
  projects: ReadonlyMap<ProjectId, ScheduledProject>,
  dependencies: readonly ScheduleDependency[],
  cal: WorkingCalendar,
): ShiftResult {
  const outgoing = groupBy(dependencies, (d) => d.sourceProjectId);
  const incoming = groupBy(dependencies, (d) => d.targetProjectId);

  // 1. Everything downstream of the moved project.
  const affected = new Set<ProjectId>();
  const stack = [movedId];
  while (stack.length > 0) {
    for (const d of outgoing.get(stack.pop()!) ?? []) {
      if (!affected.has(d.targetProjectId)) {
        affected.add(d.targetProjectId);
        stack.push(d.targetProjectId);
      }
    }
  }
  if (affected.has(movedId)) throw new Error("Dependency cycle detected");

  // 2. Topological order of the affected subgraph (Kahn's algorithm), so a project
  //    is processed only after every affected predecessor has its final dates.
  const inDegree = new Map<ProjectId, number>();
  for (const id of affected) {
    inDegree.set(id, (incoming.get(id) ?? []).filter((d) => affected.has(d.sourceProjectId)).length);
  }
  const ready = [...affected].filter((id) => inDegree.get(id) === 0);

  const dates = new Map([...projects].map(([id, p]) => [id, { start: p.startDate, end: chainEnd(p) }]));
  const changes = new Map<ProjectId, DateChange>();
  const conflicts: Conflict[] = [];
  let processed = 0;

  while (ready.length > 0) {
    const id = ready.shift()!;
    processed++;
    const p = projects.get(id);
    if (!p) throw new Error(`Unknown project ${id} in dependencies`);
    const duration = cal.workingDaysBetween(p.startDate, p.endDate);

    // 3. Earliest start satisfying all incoming constraints; never earlier than the current start.
    let earliestStart = p.startDate;
    for (const d of incoming.get(id) ?? []) {
      const pred = dates.get(d.sourceProjectId);
      if (!pred) throw new Error(`Unknown project ${d.sourceProjectId} in dependencies`);
      // FS is met by any start after the predecessor's end (plus lag), weekends included: a
      // Saturday event after a Friday finish is not a violation. Only a violated link pushes,
      // and then to the next working day.
      if (d.type === "FS" && p.startDate > cal.addWorkingDays(pred.end, d.lagDays)) continue;
      const required =
        d.type === "FS"
          ? cal.addWorkingDays(pred.end, 1 + d.lagDays)
          : d.type === "SS"
            ? cal.addWorkingDays(pred.start, d.lagDays)
            : // FF: end >= pred.end + lag
              cal.addWorkingDays(pred.end, d.lagDays - duration);
      if (required > earliestStart) earliestStart = required;
    }

    if (earliestStart > p.startDate) {
      if (p.isPinned) {
        // 4. Pinned projects don't move; report instead.
        conflicts.push({ projectId: id, requiredStart: earliestStart });
      } else {
        const newEnd = cal.addWorkingDays(earliestStart, duration);
        dates.set(id, { start: earliestStart, end: newEnd });
        changes.set(id, { oldStart: p.startDate, oldEnd: p.endDate, newStart: earliestStart, newEnd });
      }
    }

    for (const d of outgoing.get(id) ?? []) {
      const next = d.targetProjectId;
      inDegree.set(next, inDegree.get(next)! - 1);
      if (inDegree.get(next) === 0) ready.push(next);
    }
  }

  if (processed !== affected.size) throw new Error("Dependency cycle detected");

  return { changes, conflicts };
}

/**
 * Whether a link holds between a predecessor's and a successor's dates, as autoShift reads it: FS
 * any start after the predecessor's end (plus lag), SS a start on or after its start (plus lag),
 * FF an end on or after its end (plus lag).
 */
export function linkMet(
  d: Pick<ScheduleDependency, "type" | "lagDays">,
  pred: { start: ISODate; end: ISODate },
  succ: { start: ISODate; end: ISODate },
  cal: WorkingCalendar,
): boolean {
  if (d.type === "FS") return succ.start > cal.addWorkingDays(pred.end, d.lagDays);
  if (d.type === "SS") return succ.start >= cal.addWorkingDays(pred.start, d.lagDays);
  return succ.end >= cal.addWorkingDays(pred.end, d.lagDays);
}

/** Everything downstream of `fromId`, each after all of its downstream predecessors. */
function downstreamInOrder(fromId: ProjectId, dependencies: readonly ScheduleDependency[]): ProjectId[] {
  const outgoing = groupBy(dependencies, (d) => d.sourceProjectId);
  const affected = new Set<ProjectId>();
  const stack = [fromId];
  while (stack.length > 0) {
    for (const d of outgoing.get(stack.pop()!) ?? []) {
      if (!affected.has(d.targetProjectId)) {
        affected.add(d.targetProjectId);
        stack.push(d.targetProjectId);
      }
    }
  }
  if (affected.has(fromId)) throw new Error("Dependency cycle detected");
  const inDegree = new Map<ProjectId, number>();
  for (const id of affected) inDegree.set(id, 0);
  for (const d of dependencies) if (affected.has(d.targetProjectId) && affected.has(d.sourceProjectId)) inDegree.set(d.targetProjectId, inDegree.get(d.targetProjectId)! + 1);
  const ready = [...affected].filter((id) => inDegree.get(id) === 0);
  const order: ProjectId[] = [];
  while (ready.length > 0) {
    const id = ready.shift()!;
    order.push(id);
    for (const d of outgoing.get(id) ?? []) {
      inDegree.set(d.targetProjectId, inDegree.get(d.targetProjectId)! - 1);
      if (inDegree.get(d.targetProjectId) === 0) ready.push(d.targetProjectId);
    }
  }
  if (order.length !== affected.size) throw new Error("Dependency cycle detected");
  return order;
}

/**
 * Moves the chain downstream of `fromId` earlier after its dates moved up, typically because it
 * was completed before its planned end (`before` has the dates it was scheduled from, `projects`
 * the dates it is scheduled from now). Each project in `movable` moves up by as much as the
 * earliest start its predecessors allow moved up, so any gap it was planned with is kept, and
 * never before `notBefore`. Others keep their dates but their dependents still follow. Only ever
 * pulls earlier; pushes later are autoShift's.
 */
export function pullChainEarlier(
  fromId: ProjectId,
  before: ReadonlyMap<ProjectId, ScheduledProject>,
  projects: ReadonlyMap<ProjectId, ScheduledProject>,
  dependencies: readonly ScheduleDependency[],
  movable: ReadonlySet<ProjectId>,
  notBefore: ISODate,
  cal: WorkingCalendar,
): Map<ProjectId, DateChange> {
  const incoming = groupBy(dependencies, (d) => d.targetProjectId);
  const span = (p: ScheduledProject) => ({ start: p.startDate, end: chainEnd(p) });
  const oldDates = new Map([...before].map(([id, p]) => [id, span(p)]));
  const newDates = new Map([...projects].map(([id, p]) => [id, span(p)]));
  const floor = cal.isWorkingDay(notBefore) ? notBefore : cal.addWorkingDays(notBefore, 1);

  // The earliest start each of a project's links allows, given its predecessors' dates.
  const earliest = (id: ProjectId, dates: Map<ProjectId, { start: ISODate; end: ISODate }>, duration: number): ISODate | null => {
    let required: ISODate | null = null;
    for (const d of incoming.get(id) ?? []) {
      const pred = dates.get(d.sourceProjectId);
      if (!pred) throw new Error(`Unknown project ${d.sourceProjectId} in dependencies`);
      const r =
        d.type === "FS"
          ? cal.addWorkingDays(pred.end, 1 + d.lagDays)
          : d.type === "SS"
            ? cal.addWorkingDays(pred.start, d.lagDays)
            : cal.addWorkingDays(pred.end, d.lagDays - duration);
      if (required === null || r > required) required = r;
    }
    return required;
  };

  const changes = new Map<ProjectId, DateChange>();
  for (const id of downstreamInOrder(fromId, dependencies)) {
    const p = projects.get(id);
    if (!p) throw new Error(`Unknown project ${id} in dependencies`);
    if (!movable.has(id) || p.isPinned) continue;
    const duration = cal.workingDaysBetween(p.startDate, p.endDate);
    const was = earliest(id, oldDates, duration);
    const now = earliest(id, newDates, duration);
    if (was === null || now === null || now >= was) continue;
    let start = cal.addWorkingDays(p.startDate, -cal.workingDaysBetween(now, was));
    if (start < now) start = now;
    if (start < floor) start = floor;
    if (!cal.isWorkingDay(start)) start = cal.addWorkingDays(start, 1);
    if (start >= p.startDate) continue;
    const end = cal.addWorkingDays(start, duration);
    newDates.set(id, { start, end: p.completedOn ?? end });
    changes.set(id, { oldStart: p.startDate, oldEnd: p.endDate, newStart: start, newEnd: end });
  }
  return changes;
}

/**
 * Applies a user move to `movedId` and runs auto-shift. The returned changes include
 * the moved project itself (first), followed by shifted dependents in schedule order.
 */
export function previewMove(
  movedId: ProjectId,
  newStart: ISODate,
  newEnd: ISODate,
  projects: ReadonlyMap<ProjectId, ScheduledProject>,
  dependencies: readonly ScheduleDependency[],
  cal: WorkingCalendar,
): ShiftResult {
  const moved = projects.get(movedId);
  if (!moved) throw new Error(`Unknown project ${movedId}`);
  const withMove = new Map(projects);
  withMove.set(movedId, { ...moved, startDate: newStart, endDate: newEnd });
  const result = autoShift(movedId, withMove, dependencies, cal);
  const conflicts = [...finishedBefore(moved, newStart, newEnd, projects, dependencies, cal), ...result.conflicts];
  const changes = new Map<ProjectId, DateChange>();
  if (moved.startDate !== newStart || moved.endDate !== newEnd) {
    changes.set(movedId, { oldStart: moved.startDate, oldEnd: moved.endDate, newStart, newEnd });
  }
  for (const [id, change] of result.changes) changes.set(id, change);
  return { changes, conflicts };
}

/**
 * The links from active or completed projects that moving `moved` earlier would break: it can't
 * start (or, FF, finish) before each ends, which for a completed one is the day it really
 * finished. Only a move earlier is refused, so a project already in the way can still be moved later.
 */
function finishedBefore(
  moved: ScheduledProject,
  newStart: ISODate,
  newEnd: ISODate,
  projects: ReadonlyMap<ProjectId, ScheduledProject>,
  dependencies: readonly ScheduleDependency[],
  cal: WorkingCalendar,
): Conflict[] {
  if (newStart >= moved.startDate && newEnd >= moved.endDate) return [];
  const duration = cal.workingDaysBetween(newStart, newEnd);
  const conflicts: Conflict[] = [];
  for (const d of dependencies) {
    if (d.targetProjectId !== moved.id) continue;
    const pred = projects.get(d.sourceProjectId);
    if (!pred || (!pred.completedOn && !pred.inProgress)) continue;
    const end = chainEnd(pred);
    let required: ISODate;
    if (d.type === "FS") {
      // As in autoShift: any start after the finish (plus lag) meets it, weekends included.
      if (newStart > cal.addWorkingDays(end, d.lagDays)) continue;
      required = cal.addWorkingDays(end, 1 + d.lagDays);
    } else if (d.type === "SS") {
      required = cal.addWorkingDays(pred.startDate, d.lagDays);
    } else {
      required = cal.addWorkingDays(end, d.lagDays - duration);
    }
    if (newStart < required) conflicts.push({ projectId: moved.id, requiredStart: required, waitsOn: pred.id });
  }
  return conflicts;
}

/** True if adding predecessor → successor would create a cycle (including a self-link). */
export function wouldCreateCycle(
  dependencies: readonly Pick<ScheduleDependency, "sourceProjectId" | "targetProjectId">[],
  predecessorId: ProjectId,
  successorId: ProjectId,
): boolean {
  if (predecessorId === successorId) return true;
  const outgoing = groupBy(dependencies, (d) => d.sourceProjectId);
  const seen = new Set<ProjectId>();
  const stack = [successorId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (id === predecessorId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const d of outgoing.get(id) ?? []) stack.push(d.targetProjectId);
  }
  return false;
}
