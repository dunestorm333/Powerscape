import { nowISO, type DB } from "../db/sqlite.js";
import { badRequest } from "../errors.js";
import { projectRoleFor } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { getTaskRow, insertTaskRow, writeTaskRow, type TaskRow } from "./phaseService.js";

/** Writes a task row and audits the change. */
export function saveTask(db: DB, userId: number, batchId: string, before: TaskRow, patch: Partial<TaskRow>): TaskRow {
  const after: TaskRow = { ...before, ...patch, updated_at: nowISO() };
  writeTaskRow(db, after);
  writeAudit(db, userId, batchId, "task_updated", "task", before.id, before, after);
  return after;
}

/** Inserts a new task row (its id is assigned) and audits the creation. Returns the stored row. */
export function insertAuditedTask(db: DB, userId: number, batchId: string, row: Omit<TaskRow, "id">): TaskRow {
  insertTaskRow(db, { ...row, id: null as unknown as number }); // the id is assigned by the database
  const id = Number(db.prepare("SELECT last_insert_rowid()").pluck().get());
  const created = getTaskRow(db, id);
  writeAudit(db, userId, batchId, "task_created", "task", id, null, created);
  return created;
}

/** The other top-level task of a linked sub-tasks card, if any. */
export function linkedPartner(db: DB, task: Pick<TaskRow, "id" | "linked_id" | "parent_id">): TaskRow | undefined {
  if (task.linked_id === null || task.parent_id !== null) return undefined;
  return db.prepare("SELECT * FROM tasks WHERE linked_id = ? AND id <> ? AND parent_id IS NULL").get(task.linked_id, task.id) as
    | TaskRow
    | undefined;
}

/** A sub-task's mirror in the other section of linked sub-tasks, if it has one. */
export function twinOf(db: DB, task: Pick<TaskRow, "twin_id">): TaskRow | undefined {
  if (task.twin_id === null) return undefined;
  return db.prepare("SELECT * FROM tasks WHERE id = ?").get(task.twin_id) as TaskRow | undefined;
}

/**
 * Ends a task's linked sub-tasks card inside the caller's audit batch: both tasks lose their linked id and
 * their sub-tasks lose their mirrors, so each is an ordinary card with ordinary sub-tasks. Used by
 * Unlink sub-tasks, and when one section is deleted or moved away. A sub-task given as `task` just loses
 * its mirror. Returns the phases whose tasks changed.
 */
export function leaveLinked(db: DB, userId: number, batchId: string, task: TaskRow): Set<number> {
  const touched = new Set<number>();
  if (task.parent_id !== null) {
    const twin = twinOf(db, task);
    if (twin) saveTask(db, userId, batchId, twin, { twin_id: null });
    if (task.twin_id !== null) saveTask(db, userId, batchId, getTaskRow(db, task.id), { twin_id: null });
    return touched;
  }
  if (task.linked_id === null) return touched;
  const partner = linkedPartner(db, task);
  for (const card of partner ? [task, partner] : [task]) {
    touched.add(card.phase_id);
    const kids = db.prepare("SELECT * FROM tasks WHERE parent_id = ? AND twin_id IS NOT NULL").all(card.id) as TaskRow[];
    for (const kid of kids) saveTask(db, userId, batchId, kid, { twin_id: null });
    saveTask(db, userId, batchId, getTaskRow(db, card.id), { linked_id: null });
  }
  return touched;
}

/**
 * Where `movingId` lands among its siblings (append when `index` is omitted), and the sibling
 * updates that keep order_index contiguous. Siblings are the phase's top-level tasks, or the
 * sub-tasks of one parent when `parentId` is given. `partnerId` is the other half of a linked sub-tasks
 * card that moves with it: both are lifted out and land side by side (`movingId` first), and an
 * index that would split someone else's linked sub-tasks card is moved to after it.
 */
export function planOrder(
  db: DB,
  phaseId: number,
  movingId: number | null,
  index: number | undefined,
  parentId: number | null = null,
  partnerId: number | null = null,
) {
  const excluded = [movingId, partnerId].filter((id): id is number => id !== null);
  const siblings = db
    .prepare(
      `SELECT id, order_index, linked_id FROM tasks WHERE phase_id = ? AND parent_id IS ?
       ${excluded.length ? `AND id NOT IN (${excluded.map(() => "?").join(",")})` : ""} ORDER BY order_index, id`,
    )
    .all(phaseId, parentId, ...excluded) as { id: number; order_index: number; linked_id: number | null }[];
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

export function applySiblingOrder(db: DB, userId: number, batchId: string, moves: Map<number, number>): void {
  for (const [id, position] of moves) saveTask(db, userId, batchId, getTaskRow(db, id), { order_index: position });
}

/** A task owner must be an active user who can access the task's project. Null (unowned) is allowed only in the backlog. */
export function ownerOk(db: DB, projectId: number, ownerId: number | null): void {
  if (ownerId === null) return;
  const owner = db.prepare("SELECT * FROM users WHERE id = ? AND is_active = 1").get(ownerId) as UserRow | undefined;
  if (!owner) throw badRequest("Owner must be an active user");
  if (!projectRoleFor(db, owner, projectId)) throw badRequest("Owner must be a member or subscriber of the project");
}
