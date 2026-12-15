import { nowISO, type DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { projectRoleFor } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { getTaskRow, insertTaskRow, writeTaskRow, type TaskRow } from "./phaseService.js";

/** Writes a task row and audits the change. */
export async function saveTask(db: DB, userId: number, batchId: string, before: TaskRow, patch: Partial<TaskRow>): Promise<TaskRow> {
  const after: TaskRow = { ...before, ...patch, updated_at: nowISO() };
  await writeTaskRow(db, after);
  await writeAudit(db, userId, batchId, "task_updated", "task", before.id, before, after);
  return after;
}

/** Inserts a new task row (its id is assigned) and audits the creation. Returns the stored row. */
export async function insertAuditedTask(db: DB, userId: number, batchId: string, row: Omit<TaskRow, "id">): Promise<TaskRow> {
  const id = await insertTaskRow(db, { ...row, id: null as unknown as number }); // the id is assigned by the database
  const created = await getTaskRow(db, id);
  await writeAudit(db, userId, batchId, "task_created", "task", id, null, created);
  return created;
}

/*
 * Linked tasks form a group around one root: a top-level task that any number of other top-level
 * tasks of the same board (its members) link to. Every card of a group shows one shared sub-task
 * list. A member's `linked_with_id` is the root's id; the root's own is null, and it counts as
 * linked while some member points at it. Only the root can take more members: a member can't link
 * anywhere else. The sub-tasks mirror the same way: each member's copy of an entry has `twin_id` =
 * the root's sub-task (the entry's head), and the head's own `twin_id` is null.
 */

/** The root of the group a top-level task belongs to, or undefined when it isn't linked. */
export async function linkRootOf(db: DB, task: Pick<TaskRow, "id" | "linked_with_id" | "parent_id">): Promise<TaskRow | undefined> {
  if (task.parent_id !== null) return undefined;
  if (task.linked_with_id !== null) return getTaskRow(db, task.linked_with_id);
  const [member] = await db`SELECT 1 FROM tasks WHERE linked_with_id = ${task.id} LIMIT 1`;
  return member ? getTaskRow(db, task.id) : undefined;
}

/** The members of the group rooted at `rootId` (not the root), oldest link first. */
export async function linkMembers(db: DB, rootId: number): Promise<TaskRow[]> {
  return db<TaskRow[]>`SELECT * FROM tasks WHERE linked_with_id = ${rootId} AND parent_id IS NULL ORDER BY id`;
}

/** Every card of the group `task` belongs to, root first; empty when it isn't linked. */
export async function linkGroup(db: DB, task: Pick<TaskRow, "id" | "linked_with_id" | "parent_id">): Promise<TaskRow[]> {
  const root = await linkRootOf(db, task);
  return root ? [root, ...(await linkMembers(db, root.id))] : [];
}

/** The other cards sharing a sub-task list with `task` (empty when it isn't linked). */
export async function linkedPartners(db: DB, task: Pick<TaskRow, "id" | "linked_with_id" | "parent_id">): Promise<TaskRow[]> {
  return (await linkGroup(db, task)).filter((t) => t.id !== task.id);
}

/** A sub-task's mirrors in the other linked cards' lists (empty when it has none). */
export async function twinsOf(db: DB, sub: Pick<TaskRow, "id" | "twin_id">): Promise<TaskRow[]> {
  const head = sub.twin_id ?? sub.id;
  return db<TaskRow[]>`SELECT * FROM tasks WHERE (id = ${head} OR twin_id = ${head}) AND id <> ${sub.id} ORDER BY (id = ${head}) DESC, id`;
}

/**
 * Refuses to take a sub-task out of its list on its own while that list is shared with linked
 * tasks: their mirrors of it would be left behind.
 */
export async function requireUnmirrored(db: DB, task: TaskRow): Promise<void> {
  if (task.parent_id === null) return;
  const parent = await getTaskRow(db, task.parent_id);
  if ((await twinsOf(db, task)).length > 0 || (await linkRootOf(db, parent))) {
    throw badRequest("This sub-task is shared with a linked task — use 'Unlink sub-tasks' on the task first");
  }
}

/**
 * Takes a task out of its link group inside the caller's audit batch, its sub-tasks losing their
 * mirrors so it keeps its own copy of the list with its own statuses. A member leaves alone (the
 * rest stay linked, and a root left without members is simply unlinked); the root leaving
 * dissolves the whole group, every card keeping its own copy. Used by Unlink, and when a linked
 * task is deleted, archived or moved off its board. Does nothing for a task that isn't linked.
 * Returns the phases whose tasks changed.
 */
export async function leaveLinked(db: DB, userId: number, batchId: string, task: TaskRow): Promise<Set<number>> {
  const touched = new Set<number>();
  const current = await getTaskRow(db, task.id);
  const group = await linkGroup(db, current);
  if (group.length === 0) return touched;
  const root = group[0]!;
  const leaving = current.id === root.id ? group : [current];
  if (leaving.length === group.length - 1) leaving.push(root); // the last member left: the root is alone
  for (const card of leaving) {
    touched.add(card.phase_id);
    const kids = await db<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${card.id} AND twin_id IS NOT NULL ORDER BY id`;
    for (const kid of kids) await saveTask(db, userId, batchId, kid, { twin_id: null });
    const row = await getTaskRow(db, card.id);
    if (row.linked_with_id !== null) await saveTask(db, userId, batchId, row, { linked_with_id: null });
  }
  return touched;
}

/**
 * Where `movingId` lands among its siblings (append when `index` is omitted), and the sibling
 * updates that keep order_index contiguous. Siblings are the phase's top-level tasks, or the
 * sub-tasks of one parent when `parentId` is given.
 *
 * The siblings are locked (FOR UPDATE), so two reorders of the same list run one after the other.
 */
export async function planOrder(
  db: DB,
  phaseId: number,
  movingId: number | null,
  index: number | undefined,
  parentId: number | null = null,
) {
  const siblings = await db<{ id: number; order_index: number }[]>`
    SELECT id, order_index FROM tasks
    WHERE phase_id = ${phaseId} AND archived_at IS NULL AND parent_id IS NOT DISTINCT FROM ${parentId}::int
      AND id IS DISTINCT FROM ${movingId}::int
    ORDER BY order_index, id
    FOR UPDATE`;
  const at = Math.min(index ?? siblings.length, siblings.length);
  const moves = new Map<number, number>();
  siblings.forEach((s, i) => {
    const position = i >= at && movingId !== null ? i + 1 : i;
    if (s.order_index !== position) moves.set(s.id, position);
  });
  return { at, moves };
}

export async function applySiblingOrder(db: DB, userId: number, batchId: string, moves: Map<number, number>): Promise<void> {
  for (const [id, position] of moves) await saveTask(db, userId, batchId, await getTaskRow(db, id), { order_index: position });
}

/** A task owner must be an active user who can access the task's project. Null (unowned) is allowed only in the backlog. */
export async function ownerOk(db: DB, projectId: number, ownerId: number | null): Promise<void> {
  if (ownerId === null) return;
  const [owner] = await db<UserRow[]>`SELECT * FROM users WHERE id = ${ownerId} AND is_active`;
  if (!owner) throw badRequest("Owner must be an active user");
  if (!(await projectRoleFor(db, owner, projectId))) throw badRequest("Owner must be a member of the project's workspace");
}
