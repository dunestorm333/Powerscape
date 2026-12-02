import type { PhaseDTO, TaskDTO } from "@powerscape/shared";

/**
 * The address that opens a task's panel on its own board: the backlog, the Personal Board, the Team
 * board (for one of the board's own columns) or its roadmap project. Sub-tasks link to themselves.
 * `personal` and `teamBoard` say which board the canvas shows; `phase` is the task's column as the canvas has it; on the Team Board it says whether the column
 * belongs to a roadmap project, whose own view opens the task.
 */
export function taskPath(
  task: Pick<TaskDTO, "id" | "projectId" | "isBacklog">,
  opts: { personal: boolean; teamBoard: boolean; phase?: Pick<PhaseDTO, "board"> },
): string {
  if (task.isBacklog) return `/backlog?task=${task.id}`;
  if (opts.personal) return `/board?task=${task.id}`;
  if (opts.teamBoard && !opts.phase?.board?.project) return `/team-board?task=${task.id}`;
  return `/projects/${task.projectId}/tasks/${task.id}`;
}

/** The task's full link, to share: `taskPath` on this app's origin. */
export function taskUrl(...args: Parameters<typeof taskPath>): string {
  return new URL(taskPath(...args), window.location.origin).href;
}
