import { z } from "zod";
import type { PhaseDTO, TaskDTO } from "@powerscape/shared";
import { single, type DB, type Tx } from "../db/postgres.js";
import { projectRoleFor } from "../services/accessService.js";
import type { UserRow } from "../services/authService.js";
import { toTaskDTOs, type TaskRow } from "../services/phaseService.js";
import { groupByOwner, type OwnerGroup } from "./approval.js";
import { dateRuleMessage, mayChangeDates } from "./dateRules.js";
import { ToolResult } from "./registry.js";
import { namesForTasks, shapeTasks, type Ref } from "./shape.js";

/** Pieces shared by the write tools (Phase 6.16). */

export const id = z.number().int().positive();

/** Every write tool's description ends with the approval rule (and date tools with the date rule). */
export const APPROVAL_RULE =
  "Changes to a task or sub-task owned by another user are never applied on the first call: it changes nothing and returns a summary grouped by owner plus a confirmation token. " +
  "Show the summary to the user, wait for their reply, and only if they approve it call again with the same arguments plus `confirmation`. " +
  "An approval given up front (\"change Sam's tasks, no need to ask\") does not count: the user approves the summary as a separate step.";

export const DATE_RULE =
  "Through MCP only the project's owner, a project admin or a system admin can change project or phase start and end dates (editors can still preview).";

export function describe(line: string, { dates = false }: { dates?: boolean } = {}): string {
  return [line, ...(dates ? [DATE_RULE] : []), APPROVAL_RULE].join(" ");
}

/** The optional token input of every write tool that can touch tasks. */
export const confirmationInput = {
  confirmation: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("The token from an approval summary; pass it only after the user has seen and approved that summary"),
};

/** A handler's result: the approval summary as is, or the applied value shaped for the client. */
export async function shaped<T>(result: T | ToolResult, shape: (value: T) => Promise<unknown> | unknown): Promise<unknown> {
  return result instanceof ToolResult ? result : shape(result);
}

/** A task as write results show it: with names, its description and its sub-tasks. */
export async function shapeTask(db: DB, task: TaskDTO) {
  const children = await toTaskDTOs(db, await db<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${task.id} ORDER BY order_index, id`);
  const names = await namesForTasks(db, [task, ...children]);
  return shapeTasks([task], names, { all: children, withDescription: true })[0]!;
}

/** The phases a write touched (shifted, blocked or unblocked), briefly. */
export function shapePhaseBrief(p: PhaseDTO) {
  return { id: p.id, name: p.name, startDate: p.startDate, endDate: p.endDate, isBlocked: p.isBlocked, progress: p.progress };
}

/** A project by name when the user can see it; otherwise only that it exists. */
export async function projectRefs(db: DB, user: UserRow, projectIds: readonly number[]): Promise<Map<number, Ref>> {
  const refs = new Map<number, Ref>();
  for (const pid of new Set(projectIds)) {
    if ((await projectRoleFor(db, user, pid)) === null) {
      refs.set(pid, { id: pid, name: "A project you can't see" });
      continue;
    }
    const { name } = await single(db<{ name: string }[]>`SELECT name FROM projects WHERE id = ${pid}`);
    refs.set(pid, { id: pid, name });
  }
  return refs;
}

/** Whether the user could apply a previewed date change through MCP, and if not, who can. */
export async function datePermission(db: DB, user: UserRow, projectId: number): Promise<{ canApply: boolean; whoCanApply?: string }> {
  if (await mayChangeDates(db, user, projectId)) return { canApply: true };
  return { canApply: false, whoCanApply: await dateRuleMessage(db, projectId) };
}

export interface ShiftedTasks {
  /** Every task whose reminder the change moves. */
  total: number;
  /** Of those, yours. */
  yours: number;
  /** Unowned (backlog) tasks. */
  unowned: number;
  /** Other users' tasks the user can see, grouped by owner: mention them to the user. */
  otherUsers: OwnerGroup[];
  /** Tasks in projects the user can't see (counted only). */
  inProjectsYouCantSee: number;
}

/** Summarises tasks a move would shift as a side effect (their reminders move with their phases). */
export async function shiftedTasks(db: DB | Tx, user: UserRow, taskIds: readonly number[]): Promise<ShiftedTasks> {
  const ids = [...new Set(taskIds)];
  const rows = ids.length === 0 ? [] : await db<Pick<TaskRow, "id" | "title" | "owner_id" | "project_id">[]>`
    SELECT id, title, owner_id, project_id FROM tasks WHERE id = ANY(${ids}::int[]) ORDER BY id`;
  const visible = new Set<number>();
  for (const pid of new Set(rows.map((r) => r.project_id))) if ((await projectRoleFor(db, user, pid)) !== null) visible.add(pid);
  const seen = rows.filter((r) => visible.has(r.project_id));
  const others = seen.filter((r) => r.owner_id !== null && r.owner_id !== user.id);
  return {
    total: rows.length,
    yours: rows.filter((r) => r.owner_id === user.id).length,
    unowned: seen.filter((r) => r.owner_id === null).length,
    otherUsers: await groupByOwner(db, others.map((r) => ({ id: r.id, ownerId: r.owner_id!, title: r.title }))),
    inProjectsYouCantSee: rows.length - seen.length,
  };
}
