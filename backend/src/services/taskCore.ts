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

/** The top-level task this one is linked to (sharing a sub-task list), if any. */
export async function linkedPartner(db: DB, task: Pick<TaskRow, "linked_with_id" | "parent_id">): Promise<TaskRow | undefined> {
  if (task.linked_with_id === null || task.parent_id !== null) return undefined;
  const [partner] = await db<TaskRow[]>`SELECT * FROM tasks WHERE id = ${task.linked_with_id}`;
  return partner;
}

/** A sub-task's mirror in the linked partner's list, if it has one. */
export async function twinOf(db: DB, task: Pick<TaskRow, "twin_id">): Promise<TaskRow | undefined> {
  if (task.twin_id === null) return undefined;
  const [twin] = await db<TaskRow[]>`SELECT * FROM tasks WHERE id = ${task.twin_id}`;
  return twin;
}

/**
 * Refuses to take a sub-task out of its list on its own while that list is shared with a linked
 * task: the partner's mirror of it would be left behind.
 */
export async function requireUnmirrored(db: DB, task: TaskRow): Promise<void> {
  if (task.parent_id === null) return;
  const parent = await getTaskRow(db, task.parent_id);
  if (task.twin_id !== null || parent.linked_with_id !== null) {
    throw badRequest("This sub-task is shared with a linked task — use 'Unlink sub-tasks' on the task first");
  }
}

/**
 * Ends a task's link inside the caller's audit batch: both tasks lose `linked_with_id` and their
 * sub-tasks lose their mirrors, so each keeps its own copy of the list with its own statuses. Used
 * by Unlink, and when a linked task is deleted or moved off its board. Does nothing for a task that
 * isn't linked. Returns the phases whose tasks changed.
 */
export async function leaveLinked(db: DB, userId: number, batchId: string, task: TaskRow): Promise<Set<number>> {
  const touched = new Set<number>();
  if (task.parent_id !== null || task.linked_with_id === null) return touched;
  const partner = await linkedPartner(db, task);
  for (const card of partner ? [task, partner] : [task]) {
    touched.add(card.phase_id);
    const kids = await db<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${card.id} AND twin_id IS NOT NULL ORDER BY id`;
    for (const kid of kids) await saveTask(db, userId, batchId, kid, { twin_id: null });
    await saveTask(db, userId, batchId, await getTaskRow(db, card.id), { linked_with_id: null });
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
