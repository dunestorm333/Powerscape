import type { TaskDTO } from "@powerscape/shared";

/**
 * What dropping a card on one of the dock's targets would remove or change on it, worked out from
 * the card's own data and what the server's move does to it. No React, so it is unit-tested directly.
 */

export type DockTarget = "pin" | "backlog" | "delegate" | "mine" | "team" | "roadmap" | "archive" | "eliminate";
/** The view the card is dragged from. */
export type DockSource = "roadmap" | "mine" | "team" | "backlog";

/** Where the card would go: a dock target, or a top-level task of a roadmap project it would nest under. */
export type DockDestination = DockTarget | { nestInto: Pick<TaskDTO, "title"> };

export interface LossContext {
  source: DockSource;
  /** The signed-in user. */
  meId: number | null;
  ownerName: (id: number | null) => string;
  /** The view's tasks: the card's sub-tasks, its parent and its linked partner are looked up here. */
  tasks: readonly TaskDTO[];
  phaseName: (id: number) => string | undefined;
  tagName: (id: number) => string | undefined;
  /**
   * Lower-cased names of the tags in the list the move swaps the card's tags into (Personal Board's own
   * list, or the workspace's); undefined while unknown, when tags that would be created can't be named.
   */
  targetTagNames?: ReadonlySet<string>;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const quote = (s: string) => `“${s}”`;
const list = (names: string[]) => names.map(quote).join(", ");

/** Moves that take the card off its view onto another board, the backlog or the roadmap. */
const MOVES: readonly DockTarget[] = ["backlog", "mine", "team", "roadmap"];

/** Whether the move swaps the card's tags into another tag list (Personal Board's and a workspace's are separate). */
function swapsTags(source: DockSource, to: DockTarget): boolean {
  return to === "mine" ? source !== "mine" : MOVES.includes(to) && source === "mine";
}

/** What leaving its current place does: the parent it stops being under, the phase or column, the link. */
function leaving(task: TaskDTO, ctx: LossContext, moveWithoutParent: boolean): string[] {
  const out: string[] = [];
  if (task.parentId !== null && moveWithoutParent) {
    const parent = ctx.tasks.find((t) => t.id === task.parentId);
    out.push(`No longer a sub-task of ${parent ? quote(parent.title) : "its task"}: it becomes a task of its own`);
  }
  const phase = ctx.phaseName(task.phaseId);
  if (ctx.source === "backlog") out.push("Leaves the backlog");
  else if (ctx.source === "roadmap") out.push(phase ? `Leaves the phase ${quote(phase)}` : "Leaves its phase");
  else {
    const board = ctx.source === "mine" ? "the Personal Board" : "the Team Board";
    out.push(phase ? `Leaves the column ${quote(phase)} on ${board}` : `Leaves ${board}`);
  }
  if (task.linkRootId !== null) {
    if (task.linkRootId === task.id && task.linkedIds.length > 1) {
      out.push(`Its sub-task list is unlinked from the ${task.linkedIds.length} tasks linked to it (each keeps a copy)`);
    } else {
      const partner = ctx.tasks.find((t) => t.id === task.linkedIds[0]);
      out.push(`Its sub-task list is unlinked from ${partner ? quote(partner.title) : "its linked task"} (each keeps a copy)`);
    }
  }
  return out;
}

/** The tag swap into another list: which names carry over and which get created there. */
function tagSwap(task: TaskDTO, ctx: LossContext, to: DockTarget): string[] {
  const names = task.tagIds.map((id) => ctx.tagName(id)).filter((n): n is string => n !== undefined);
  if (names.length === 0) return [];
  const where = to === "mine" ? "your personal tags" : "the workspace's tags";
  const missing = ctx.targetTagNames ? names.filter((n) => !ctx.targetTagNames!.has(n.toLowerCase())) : [];
  const created = missing.length > 0 ? `; ${list(missing)} ${missing.length === 1 ? "is" : "are"} created there` : "";
  return [`Its tags are swapped for ${where} of the same name${created}`];
}

function ownerChange(task: TaskDTO, ctx: LossContext, to: string): string | null {
  if (task.ownerId === ctx.meId && to === "you") return null;
  if (task.ownerId === null) return `It gets an owner: ${to}`;
  return `Owner changes from ${ctx.ownerName(task.ownerId)} to ${to}`;
}

/**
 * Everything the move would remove or change on `task`, one line each; empty when nothing is lost.
 * The card's sub-tasks, parent and linked partner are looked up in `ctx.tasks`.
 */
export function moveLosses(to: DockDestination, task: TaskDTO, ctx: LossContext): string[] {
  const subtasks = ctx.tasks.filter((t) => t.parentId === task.id);
  const out: string[] = [];
  const push = (line: string | null) => line && out.push(line);

  if (typeof to === "object") {
    // Nesting under a roadmap task: the move onto the roadmap, then what a sub-task can't keep.
    out.push(...moveLosses("roadmap", task, ctx));
    if (subtasks.length > 0) out.push(`Its ${plural(subtasks.length, "sub-task")} would be deleted`);
    if (task.status === "in_progress" || task.status === "review") out.push("Its status goes back to To do (sub-tasks are only To do or Done)");
    if (task.reminderAt) out.push("Its reminder is removed");
    const tags = task.tagIds.map((id) => ctx.tagName(id)).filter((n): n is string => n !== undefined);
    if (tags.length > 0) out.push(`Its tags (${list(tags)}) are kept but inactive while it is a sub-task`);
    out.push(`Becomes a sub-task of ${quote(to.nestInto.title)}`);
    return out;
  }

  switch (to) {
    case "pin":
      if (task.status === "done") return ["Completed tasks can't be pinned, so nothing changes"];
      push(ownerChange(task, ctx, "you"));
      break;
    case "delegate":
      if (task.ownerId !== null) out.push(`Owner changes from ${ctx.ownerName(task.ownerId)} to the person you pick`);
      break;
    case "backlog":
      out.push(...leaving(task, ctx, true));
      if (task.reminderAt) out.push("Its reminder is removed (backlog tasks have none)");
      break;
    case "mine": {
      out.push(...leaving(task, ctx, true));
      push(ownerChange(task, ctx, "you"));
      const others = subtasks.filter((s) => s.ownerId !== ctx.meId).length;
      if (others > 0) out.push(`${others === subtasks.length && others > 1 ? "All its" : "Its"} ${plural(others, "sub-task")} owned by others become${others === 1 ? "s" : ""} yours`);
      out.push("Any subscriber settings on it are reset");
      break;
    }
    case "team":
      out.push(...leaving(task, ctx, true));
      if (task.ownerId === null) out.push("It gets an owner: you");
      out.push("Any subscriber settings on it are reset");
      break;
    case "roadmap": {
      out.push(...leaving(task, ctx, true));
      if (task.ownerId === null) out.push("It gets an owner: you");
      const unowned = subtasks.filter((s) => s.ownerId === null).length;
      if (unowned > 0) out.push(`Its ${plural(unowned, "unowned sub-task")} become${unowned === 1 ? "s" : ""} yours`);
      break;
    }
    case "archive":
      if (task.parentId !== null) {
        const parent = ctx.tasks.find((t) => t.id === task.parentId);
        out.push(`Removed from ${parent ? `${quote(parent.title)}'s` : "its task's"} sub-tasks and archived`);
        break;
      }
      out.push("Taken off the board and archived");
      if (subtasks.length > 0) out.push(`Its ${plural(subtasks.length, "sub-task")} ${subtasks.length === 1 ? "is" : "are"} archived with it`);
      if (task.isPinned && task.status !== "done") out.push("Drops out of the Pinned list");
      if (task.linkRootId !== null) out.push(...leaving(task, ctx, false).filter((l) => l.startsWith("Its sub-task list")));
      break;
    case "eliminate":
      out.push("Deleted, with its comments");
      if (subtasks.length > 0) out.push(`Its ${plural(subtasks.length, "sub-task")} ${subtasks.length === 1 ? "is" : "are"} deleted too`);
      break;
  }
  if (swapsTags(ctx.source, to)) out.push(...tagSwap(task, ctx, to));
  return out;
}

/** Why `task` can't be nested under a roadmap task from the dock's picker; null when it can. */
export function nestRefusal(task: TaskDTO, tasks: readonly TaskDTO[]): string | null {
  if (task.parentId !== null) return "Sub-tasks can't move to the roadmap on their own";
  if (tasks.some((t) => t.parentId === task.id)) {
    return `${quote(task.title)} has its own sub-tasks, so it can't become a sub-task`;
  }
  return null;
}
