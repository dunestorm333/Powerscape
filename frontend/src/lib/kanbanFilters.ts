import type { TaskStatus } from "@powerscape/shared";

/** The part of a task (personal or roadmap) the Kanban filters look at. */
export interface KanbanFilterable {
  status: TaskStatus;
  tagIds: readonly number[];
  /** Who the task belongs to; only used by the Members filter. Null means unassigned. */
  ownerId?: number | null;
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
  return memberIds.length === 0 || (task.ownerId != null && memberIds.includes(task.ownerId));
}

export function filterTasks<T extends KanbanFilterable>(tasks: readonly T[], f: KanbanFilterState): T[] {
  return tasks.filter((t) => matchesFilters(t, f));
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

export function matchesFilters(task: KanbanFilterable, f: KanbanFilterState): boolean {
  return matchesTags(task, f.tagIds) && matchesCompletion(task, f.completion) && matchesMembers(task, f.memberIds);
}

/** A card: one task, or the two sections of a linked sub-tasks card. */
export interface FilterableCard<T extends KanbanFilterable> {
  tasks: readonly T[];
}

/** A task matches when it does, or when any of its sub-tasks does (so filtering by a sub-task's tag or owner shows its parent). */
export function sectionMatches<T extends KanbanFilterable & { id: number }>(task: T, f: KanbanFilterState, subtasks?: ReadonlyMap<number, readonly KanbanFilterable[]>): boolean {
  return matchesFilters(task, f) || (subtasks?.get(task.id) ?? []).some((s) => matchesFilters(s, f));
}

/**
 * A phase's cards split by the filters: a card shows when any of its sections matches (the
 * other section is dimmed, see `dimmedSections`); `hidden` counts the cards left out.
 */
export function splitHidden<C extends FilterableCard<KanbanFilterable & { id: number }>>(
  cards: readonly C[],
  f: KanbanFilterState,
  subtasks?: ReadonlyMap<number, readonly KanbanFilterable[]>,
): { visible: C[]; hidden: number } {
  const visible = cards.filter((c) => c.tasks.some((t) => sectionMatches(t, f, subtasks)));
  return { visible, hidden: cards.length - visible.length };
}

/** For a visible linked sub-tasks card: which sections do not match the filters (shown dimmed). Nothing is dimmed without filters or on a single card. */
export function dimmedSections<T extends KanbanFilterable & { id: number }>(
  card: FilterableCard<T>,
  f: KanbanFilterState,
  subtasks?: ReadonlyMap<number, readonly KanbanFilterable[]>,
): boolean[] {
  if (card.tasks.length < 2 || !hasActiveFilters(f)) return card.tasks.map(() => false);
  return card.tasks.map((t) => !sectionMatches(t, f, subtasks));
}

/** A sub-task is dimmed under a visible parent when filters are on, it doesn't match, and neither does its parent (a matching parent keeps all its sub-tasks normal). */
export function isSubtaskDimmed(parent: KanbanFilterable, sub: KanbanFilterable, f: KanbanFilterState): boolean {
  return hasActiveFilters(f) && !matchesFilters(parent, f) && !matchesFilters(sub, f);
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

/** The roadmap's project list narrowed to projects with at least one task carrying `tagId` (null = all). */
export function filterProjectsByTag<T extends { tagIds: readonly number[] }>(projects: readonly T[], tagId: number | null): T[] {
  return tagId === null ? [...projects] : projects.filter((p) => p.tagIds.includes(tagId));
}
