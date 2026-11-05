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

/** The other top-level task of a linked sub-tasks card, if any. */
export async function linkedPartner(db: DB, task: Pick<TaskRow, "id" | "linked_id" | "parent_id">): Promise<TaskRow | undefined> {
  if (task.linked_id === null || task.parent_id !== null) return undefined;
  const [partner] = await db<TaskRow[]>`
    SELECT * FROM tasks WHERE linked_id = ${task.linked_id} AND id <> ${task.id} AND parent_id IS NULL`;
  return partner;
}

/** A sub-task's mirror in the other section of linked sub-tasks, if it has one. */
export async function twinOf(db: DB, task: Pick<TaskRow, "twin_id">): Promise<TaskRow | undefined> {
  if (task.twin_id === null) return undefined;
  const [twin] = await db<TaskRow[]>`SELECT * FROM tasks WHERE id = ${task.twin_id}`;
  return twin;
}

/**
 * Ends a task's linked sub-tasks card inside the caller's audit batch: both tasks lose their linked id and
 * their sub-tasks lose their mirrors, so each is an ordinary card with ordinary sub-tasks. Used by
 * Unlink sub-tasks, and when one section is deleted or moved away. A sub-task given as `task` just loses
 * its mirror. Returns the phases whose tasks changed.
 */
export async function leaveLinked(db: DB, userId: number, batchId: string, task: TaskRow): Promise<Set<number>> {
  const touched = new Set<number>();
  if (task.parent_id !== null) {
    const twin = await twinOf(db, task);
    if (twin) await saveTask(db, userId, batchId, twin, { twin_id: null });
    if (task.twin_id !== null) await saveTask(db, userId, batchId, await getTaskRow(db, task.id), { twin_id: null });
    return touched;
  }
  if (task.linked_id === null) return touched;
  const partner = await linkedPartner(db, task);
  for (const card of partner ? [task, partner] : [task]) {
    touched.add(card.phase_id);
    const kids = await db<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${card.id} AND twin_id IS NOT NULL ORDER BY id`;
    for (const kid of kids) await saveTask(db, userId, batchId, kid, { twin_id: null });
    await saveTask(db, userId, batchId, await getTaskRow(db, card.id), { linked_id: null });
  }
  return touched;
}

/**
 * Where `movingId` lands among its siblings (append when `index` is omitted), and the sibling
 * updates that keep order_index contiguous. Siblings are the phase's top-level tasks, or the
 * sub-tasks of one parent when `parentId` is given. `partnerId` is the other half of a linked sub-tasks
 * card that moves with it: both are lifted out and land side by side (`movingId` first), and an
 * index that would split someone else's linked sub-tasks card is moved to after it.
 *
 * The siblings are locked (FOR UPDATE), so two reorders of the same list run one after the other.
 */
export async function planOrder(
  db: DB,
  phaseId: number,
  movingId: number | null,
  index: number | undefined,
  parentId: number | null = null,
  partnerId: number | null = null,
) {
  const excluded = [movingId, partnerId].filter((id): id is number => id !== null);
  const siblings = await db<{ id: number; order_index: number; linked_id: number | null }[]>`
    SELECT id, order_index, linked_id FROM tasks
    WHERE phase_id = ${phaseId} AND parent_id IS NOT DISTINCT FROM ${parentId}::int
      AND NOT (id = ANY(${excluded}::int[]))
    ORDER BY order_index, id
    FOR UPDATE`;
  let at = Math.min(index ?? siblings.length, siblings.length);
  const before = siblings[at - 1];
  const after = siblings[at];
  if (parentId === null && before && after && before.linked_id !== null && before.linked_id === after.linked_id) at++;
  const width = movingId === null ? 0 : partnerId === null ? 1 : 2;
  const moves = new Map<number, number>();
  siblings.forEach((s, i) => {
    const position = i >= at && width ? i + width : i;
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
  if (!(await projectRoleFor(db, owner, projectId))) throw badRequest("Owner must be a member or subscriber of the project");
}
