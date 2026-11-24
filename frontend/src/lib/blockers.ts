import { TASK_STATUS_LABEL, type TaskBlockerRefDTO, type TaskDTO, type TaskStatus } from "@powerscape/shared";

/** The blockers still holding `task` up: those not done yet. */
export const openBlockers = (task: Pick<TaskDTO, "blockedBy">): TaskBlockerRefDTO[] => task.blockedBy.filter((b) => !b.done);

/** How a blocker reads: its title, or a stand-in when the reader can't see it. */
export const blockerName = (ref: TaskBlockerRefDTO): string => (ref.available ? ref.title : "a task you can't see");

/** "“A”, “B” and 2 more": the names of `refs`, for a sentence. */
export function blockerList(refs: readonly TaskBlockerRefDTO[], max = 3): string {
  const names = refs.slice(0, max).map((r) => (r.available ? `“${r.title}”` : blockerName(r)));
  const more = refs.length - names.length;
  if (more > 0) return `${names.join(", ")} and ${more} more`;
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * The warning for starting or finishing a task that still waits on open blockers; null when there
 * is nothing to warn about (no open blocker, or moving back to To do).
 */
export function blockedMoveWarning(task: Pick<TaskDTO, "title" | "status" | "blockedBy">, to: TaskStatus): string | null {
  if (to === "todo" || to === task.status) return null;
  const open = openBlockers(task);
  if (open.length === 0) return null;
  return `“${task.title}” is still waiting on ${blockerList(open)}. Move it to ${TASK_STATUS_LABEL[to]} anyway?`;
}

/** Asks before a blocked task moves on; true when the move should go ahead. */
export function confirmBlockedMove(task: Pick<TaskDTO, "title" | "status" | "blockedBy">, to: TaskStatus): boolean {
  const warning = blockedMoveWarning(task, to);
  return warning === null || window.confirm(warning);
}

/** Where a blocker opens: its project's focus view, the backlog, My board or the Team board. */
export type BlockerTarget =
  | { to: "/backlog" | "/board" | "/team-board"; search: { task: number } }
  | { to: "/projects/$projectId/tasks/$taskId"; params: { projectId: string; taskId: string } };

export function blockerTarget(ref: TaskBlockerRefDTO): BlockerTarget | null {
  if (!ref.available || ref.projectId === null) return null;
  if (ref.place === "backlog") return { to: "/backlog", search: { task: ref.taskId } };
  if (ref.place === "board") return { to: "/board", search: { task: ref.taskId } };
  if (ref.place === "team-board") return { to: "/team-board", search: { task: ref.taskId } };
  return { to: "/projects/$projectId/tasks/$taskId", params: { projectId: String(ref.projectId), taskId: String(ref.taskId) } };
}
