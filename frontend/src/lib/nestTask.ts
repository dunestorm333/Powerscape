import type { TaskDTO } from "@powerscape/shared";

/**
 * Turning a task into a sub-task (Make sub-task of…, or dropping a card into another card's
 * sub-task list) and back. No React, so it is unit-tested directly.
 */

type Nestable = Pick<TaskDTO, "id" | "parentId" | "linkedWithId" | "status" | "reminderAt" | "isPinned" | "title">;

/** Whether `task` may become a sub-task of `parent` (the server enforces the same rules). */
export function canNestInto(task: Nestable, parent: Nestable, tasks: readonly Nestable[]): boolean {
  if (task.id === parent.id || parent.parentId !== null) return false;
  if (task.parentId === parent.id) return false; // already there: a drop in its own list is a reorder
  // A linked task shares its list, and a sub-task of one is mirrored in its partner: unlink first.
  if (task.parentId === null) return task.linkedWithId === null;
  return !isMirrored(task, tasks);
}

/** A sub-task of a linked task, mirrored in its partner's list: it can't leave its list until they are unlinked. */
export function isMirrored(task: Pick<TaskDTO, "parentId">, tasks: readonly Pick<TaskDTO, "id" | "linkedWithId">[]): boolean {
  if (task.parentId === null) return false;
  return (tasks.find((t) => t.id === task.parentId)?.linkedWithId ?? null) !== null;
}

/** What a top-level task loses by becoming a sub-task; empty when nothing is lost (and for a sub-task moving lists). */
export function nestLosses(task: Nestable, subtaskCount: number): string[] {
  if (task.parentId !== null) return [];
  const losses: string[] = [];
  if (subtaskCount > 0) losses.push(`its ${subtaskCount} sub-task${subtaskCount === 1 ? "" : "s"} will be deleted`);
  if (task.status === "in_progress" || task.status === "review") {
    losses.push(`its status goes back to To do (sub-tasks are only To do or Done)`);
  }
  if (task.reminderAt) losses.push("its reminder will be removed");
  if (task.isPinned) losses.push("it will be unpinned");
  return losses;
}

/** The confirmation shown before nesting when something would be lost; null when nothing is. */
export function nestConfirmMessage(task: Nestable, parent: Pick<TaskDTO, "title">, subtaskCount: number): string | null {
  const losses = nestLosses(task, subtaskCount);
  if (losses.length === 0) return null;
  return [
    `Make “${task.title}” a sub-task of “${parent.title}”?`,
    "",
    ...losses.map((l) => `• ${l[0]!.toUpperCase()}${l.slice(1)}`),
    "",
    "You can undo this afterwards.",
  ].join("\n");
}
