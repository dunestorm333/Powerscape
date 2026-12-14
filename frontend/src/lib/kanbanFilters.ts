import type { TaskPriority, TaskStatus } from "@powerscape/shared";

/** The part of a task (personal or roadmap) the Kanban filters look at. */
export interface KanbanFilterable {
  status: TaskStatus;
  tagIds: readonly number[];
  /** Who the task belongs to; only used by the Members filter. Null means unassigned. */
  ownerId?: number | null;
  /** Only used by the Priority filter; null (or absent) means none. */
  priority?: TaskPriority | null;
}

export type CompletionFilter = "all" | "open" | "done";

export interface KanbanFilterState {
  tagIds: readonly number[];
  completion: CompletionFilter;
  memberIds: readonly number[];
  priorities: readonly TaskPriority[];
  /**
   * Team Board only: the projects whose phases show, whole (none picked: every project's). The
   * board's own phases always show. It hides columns, not tasks, so tasks are never matched against it.
   */
  projectIds?: readonly number[];
  /** Team Board only: the Projects toggle is off, so only the board's own phases show. */
  hideProjects?: boolean;
  /**
   * Whether the chains (phase dependencies and task blockers) are hidden. It hides no task, so it
   * isn't a filter that Clear filters resets.
   */
  hideChains?: boolean;
}

export const NO_FILTERS: KanbanFilterState = { tagIds: [], completion: "all", memberIds: [], priorities: [] };

/** Tags match with "any": a task passes when it has at least one selected tag (no tags selected = no filter). */
export function matchesTags(task: KanbanFilterable, tagIds: readonly number[]): boolean {
  return tagIds.length === 0 || task.tagIds.some((t) => tagIds.includes(t));
}

export function matchesCompletion(task: KanbanFilterable, completion: CompletionFilter): boolean {
  return completion === "all" || (completion === "done") === (task.status === "done");
}

/** No members selected = no filter; a task without an owner never matches a member filter. */
export function matchesMembers(task: KanbanFilterable, memberIds: readonly number[]): boolean {
  return memberIds.length === 0 || (task.ownerId != null && memberIds.includes(task.ownerId));
}

/** No priorities selected = no filter; a task without a priority never matches one. */
export function matchesPriorities(task: KanbanFilterable, priorities: readonly TaskPriority[]): boolean {
  return priorities.length === 0 || (task.priority != null && priorities.includes(task.priority));
}

export function filterTasks<T extends KanbanFilterable>(tasks: readonly T[], f: KanbanFilterState): T[] {
  return tasks.filter((t) => matchesFilters(t, f));
}

export function hasActiveFilters(f: KanbanFilterState): boolean {
  return f.tagIds.length > 0 || f.completion !== "all" || f.memberIds.length > 0 || f.priorities.length > 0 || (f.projectIds?.length ?? 0) > 0 || f.hideProjects === true;
}

export function toggleId(ids: readonly number[], id: number): number[] {
  return ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id];
}

export function matchesFilters(task: KanbanFilterable, f: KanbanFilterState): boolean {
  return (
    matchesTags(task, f.tagIds) && matchesCompletion(task, f.completion) && matchesMembers(task, f.memberIds) && matchesPriorities(task, f.priorities)
  );
}

/** A sub-task as the filters see it: tags and priority are its parent's, since sub-tasks have none of their own. */
const asSubtaskOf = (parent: KanbanFilterable, sub: KanbanFilterable): KanbanFilterable => ({ ...sub, tagIds: parent.tagIds, priority: parent.priority });

/** A task matches when it does, or when any of its sub-tasks does (so filtering by a sub-task's owner shows its parent). */
export function taskMatches<T extends KanbanFilterable & { id: number }>(task: T, f: KanbanFilterState, subtasks?: ReadonlyMap<number, readonly KanbanFilterable[]>): boolean {
  return matchesFilters(task, f) || (subtasks?.get(task.id) ?? []).some((s) => matchesFilters(asSubtaskOf(task, s), f));
}

/** A phase's tasks split by the filters: `visible` are the tasks that match, `hidden` counts the others. */
export function splitHidden<T extends KanbanFilterable & { id: number }>(
  tasks: readonly T[],
  f: KanbanFilterState,
  subtasks?: ReadonlyMap<number, readonly KanbanFilterable[]>,
): { visible: T[]; hidden: number } {
  const visible = tasks.filter((t) => taskMatches(t, f, subtasks));
  return { visible, hidden: tasks.length - visible.length };
}

/** A sub-task is dimmed under a visible parent when filters are on, it doesn't match, and neither does its parent (a matching parent keeps all its sub-tasks normal). */
export function isSubtaskDimmed(parent: KanbanFilterable, sub: KanbanFilterable, f: KanbanFilterState): boolean {
  return hasActiveFilters(f) && !matchesFilters(parent, f) && !matchesFilters(asSubtaskOf(parent, sub), f);
}

/**
 * Maps a slot among the visible other tasks of a phase (what the user sees) to the index among all
 * its other tasks: before the visible task that follows the slot, or just after the last visible
 * one when the slot is at the end. Both lists are in phase order and exclude the moving task.
 */
export function toFullIndex(fullOthers: readonly { id: number }[], visibleOthers: readonly { id: number }[], at: number): number {
  const slot = Math.max(0, Math.min(at, visibleOthers.length));
  if (visibleOthers.length === fullOthers.length && visibleOthers.every((t, i) => t.id === fullOthers[i]!.id)) return slot;
  const anchor = slot < visibleOthers.length ? visibleOthers[slot] : visibleOthers.at(-1);
  if (!anchor) return fullOthers.length;
  const found = fullOthers.findIndex((t) => t.id === anchor.id);
  if (found < 0) return fullOthers.length;
  return slot < visibleOthers.length ? found : found + 1;
}
