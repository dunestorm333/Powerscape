import type { TaskStatus } from "@powerscape/shared";

/** The part of a task (personal or roadmap) the Kanban filters look at. */
export interface KanbanFilterable {
  status: TaskStatus;
  tagIds: readonly number[];
  /** Who the task belongs to; only used by the Members filter. */
  ownerId?: number;
}

export type CompletionFilter = "all" | "open" | "done";

export interface KanbanFilterState {
  tagIds: readonly number[];
  completion: CompletionFilter;
  memberIds: readonly number[];
}

export const NO_FILTERS: KanbanFilterState = { tagIds: [], completion: "all", memberIds: [] };

/** Tags match with "any": a task passes when it has at least one selected tag (no tags selected = no filter). */
export function matchesTags(task: KanbanFilterable, tagIds: readonly number[]): boolean {
  return tagIds.length === 0 || task.tagIds.some((t) => tagIds.includes(t));
}

export function matchesCompletion(task: KanbanFilterable, completion: CompletionFilter): boolean {
  return completion === "all" || (completion === "done") === (task.status === "done");
}

/** No members selected = no filter; a task without an owner never matches a member filter. */
export function matchesMembers(task: KanbanFilterable, memberIds: readonly number[]): boolean {
  return memberIds.length === 0 || (task.ownerId !== undefined && memberIds.includes(task.ownerId));
}

export function filterTasks<T extends KanbanFilterable>(tasks: readonly T[], f: KanbanFilterState): T[] {
  return tasks.filter((t) => matchesTags(t, f.tagIds) && matchesCompletion(t, f.completion) && matchesMembers(t, f.memberIds));
}

export function hasActiveFilters(f: KanbanFilterState): boolean {
  return f.tagIds.length > 0 || f.completion !== "all" || f.memberIds.length > 0;
}

/** The initial filters: the `?tag=` search param pre-selects that tag. */
export function initialFilters(tagParam: number | undefined): KanbanFilterState {
  return tagParam === undefined ? NO_FILTERS : { ...NO_FILTERS, tagIds: [tagParam] };
}

export function toggleId(ids: readonly number[], id: number): number[] {
  return ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id];
}

/** A phase's tasks split by the filters: what to show and how many are hidden. */
export function splitHidden<T extends KanbanFilterable>(tasks: readonly T[], f: KanbanFilterState): { visible: T[]; hidden: number } {
  const visible = filterTasks(tasks, f);
  return { visible, hidden: tasks.length - visible.length };
}

/**
 * Maps a slot among the visible other tasks of a phase (what the user sees) to the index among all
 * its other tasks: before the visible task that follows the slot, or just after the last visible
 * one when the slot is at the end. Both lists are in phase order and exclude the moving task.
 */
export function toFullIndex(fullOthers: readonly { id: number }[], visibleOthers: readonly { id: number }[], at: number): number {
  const slot = Math.max(0, Math.min(at, visibleOthers.length));
  if (visibleOthers.length === fullOthers.length) return slot;
  const anchor = slot < visibleOthers.length ? visibleOthers[slot] : visibleOthers.at(-1);
  if (!anchor) return fullOthers.length;
  const found = fullOthers.findIndex((t) => t.id === anchor.id);
  if (found < 0) return fullOthers.length;
  return slot < visibleOthers.length ? found : found + 1;
}
