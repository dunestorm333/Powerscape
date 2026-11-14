import type { ISODate, WorkingCalendar } from "./calendar.js";

export type ProjectId = number;
export type DependencyType = "FS" | "SS" | "FF";

export interface ScheduledProject {
  id: ProjectId;
  startDate: ISODate;
  endDate: ISODate;
  /** Pinned projects are never moved by auto-shift; violations are reported as conflicts. */
  isPinned: boolean;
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

  const dates = new Map([...projects].map(([id, p]) => [id, { start: p.startDate, end: p.endDate }]));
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
  const changes = new Map<ProjectId, DateChange>();
  if (moved.startDate !== newStart || moved.endDate !== newEnd) {
    changes.set(movedId, { oldStart: moved.startDate, oldEnd: moved.endDate, newStart, newEnd });
  }
  for (const [id, change] of result.changes) changes.set(id, change);
  return { changes, conflicts: result.conflicts };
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
