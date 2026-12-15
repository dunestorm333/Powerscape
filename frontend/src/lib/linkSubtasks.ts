import type { LinkCandidateDTO, SubtaskPreview, SubtasksConflictDetails, TaskDTO } from "@powerscape/shared";
import { ApiError } from "../api/client";

/** The counts of a 409 "SUBTASKS_CONFLICT" (both tasks have sub-tasks and no mode was chosen); null for any other error. */
export function subtasksConflict(err: unknown): SubtasksConflictDetails | null {
  if (!(err instanceof ApiError) || err.status !== 409 || err.code !== "SUBTASKS_CONFLICT") return null;
  const d = err.details as Partial<SubtasksConflictDetails> | undefined;
  const list = (v: unknown): SubtaskPreview[] =>
    Array.isArray(v) ? v.map((x: Partial<SubtaskPreview>) => ({ title: String(x?.title ?? ""), status: x?.status ?? "todo" })) : [];
  const subtasks = list(d?.subtasks);
  const targetSubtasks = list(d?.targetSubtasks);
  return {
    subtaskCount: Number(d?.subtaskCount ?? subtasks.length),
    targetSubtaskCount: Number(d?.targetSubtaskCount ?? targetSubtasks.length),
    subtasks,
    targetSubtasks,
    targetSharedWith: Array.isArray(d?.targetSharedWith) ? d.targetSharedWith.map(String) : [],
  };
}

/*
 * Linked tasks form groups around one root: the root can be linked to any number of tasks, and a
 * task linked to a root can't be linked to anything else. `linkRootId` is the root's id on every
 * card of a group (the root's own id on the root), null on unlinked tasks.
 */

/** Whether the task's sub-task list is shared with other tasks. */
export function isLinked(task: Pick<TaskDTO, "linkRootId">): boolean {
  return task.linkRootId !== null;
}

/** Whether "Link sub-tasks…" applies: an unlinked task, or the root of a group (which takes more). */
export function canLinkMore(task: Pick<TaskDTO, "id" | "parentId" | "linkRootId">): boolean {
  return task.parentId === null && (task.linkRootId === null || task.linkRootId === task.id);
}

/** The toast after unlinking `task`: the tasks it was unlinked from. */
export function unlinkedMessage(task: Pick<TaskDTO, "title">, partners: readonly Pick<TaskDTO, "title">[]): string {
  if (partners.length === 1) return `Unlinked sub-tasks of “${task.title}” and “${partners[0]!.title}”`;
  return `Unlinked sub-tasks of “${task.title}” from ${partners.length} tasks`;
}

/** "3 sub-tasks", "1 sub-task", "No sub-tasks". */
export function subtaskCountLabel(n: number): string {
  return n === 0 ? "No sub-tasks" : n === 1 ? "1 sub-task" : `${n} sub-tasks`;
}

/** One line under a candidate's title: phase, owner, sub-task count and links (the backlog and Personal Board have no phase worth naming). */
export function candidateMeta(c: Pick<LinkCandidateDTO, "phaseName" | "ownerName" | "subtaskCount" | "linkedCount">): string {
  const linked = c.linkedCount === 0 ? "" : c.linkedCount === 1 ? "Linked with 1 task" : `Linked with ${c.linkedCount} tasks`;
  return [c.phaseName, c.ownerName ?? "Unassigned", subtaskCountLabel(c.subtaskCount), linked].filter((x) => x !== "").join(" · ");
}

/**
 * The sub-task lists after linking, with the statuses each task ends up with. The target (the
 * destination) has every sub-task open; this task keeps the statuses of its own and receives the
 * target's as open copies. Overwrite leaves both with this task's list (open on the target).
 */
export function previewResult(
  mode: "merge" | "overwrite",
  subtasks: SubtaskPreview[],
  targetSubtasks: SubtaskPreview[],
): { task: SubtaskPreview[]; target: SubtaskPreview[] } {
  const open = (l: SubtaskPreview[]): SubtaskPreview[] => l.map((s) => ({ ...s, status: "todo" }));
  if (mode === "overwrite") return { task: [...subtasks], target: open(subtasks) };
  return { task: [...subtasks, ...open(targetSubtasks)], target: open([...subtasks, ...targetSubtasks]) };
}
