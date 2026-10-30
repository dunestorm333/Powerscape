import type { TaskStatus } from "@powerscape/shared";
import { conflict } from "../errors.js";
import { nowISO, type DB } from "../db/sqlite.js";
import { requireProjectRole } from "./accessService.js";
import { writeAudit, type AuditRow } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { copyTaskTags } from "./tagService.js";
import { getTaskRow, insertTaskRow, writeTaskRow, type TaskRow } from "./phaseService.js";

/**
 * Linked duplicates: a group of two or more top-level cards that share their sub-tasks and tags.
 * The holder is the member whose id the shared sub-task rows keep as parent_id, so every shared
 * sub-task exists once. Sub-task rows live in the holder's phase with the holder's dates.
 */
export interface LinkGroupRow {
  id: number;
  holder_task_id: number;
}

interface GroupSnapshot extends LinkGroupRow {
  project_id: number;
}

export function getGroupRow(db: DB, id: number): LinkGroupRow | undefined {
  return db.prepare("SELECT id, holder_task_id FROM task_link_groups WHERE id = ?").get(id) as LinkGroupRow | undefined;
}

/** The task whose id the card's sub-tasks use as parent_id. */
export function subtaskHolderId(db: DB, task: Pick<TaskRow, "id" | "link_group_id">): number {
  if (task.link_group_id === null) return task.id;
  return getGroupRow(db, task.link_group_id)?.holder_task_id ?? task.id;
}

/** Every member of the card's link group, itself included (just itself when not linked). */
export function linkedMemberRows(db: DB, task: TaskRow): TaskRow[] {
  if (task.link_group_id === null) return [task];
  return db.prepare("SELECT * FROM tasks WHERE link_group_id = ? ORDER BY id").all(task.link_group_id) as TaskRow[];
}

// ---- Per-card status of shared sub-tasks ----

/** A non-holder member card's own status of a shared sub-task (the holder's is the sub-task row itself). */
export interface CardStatusRow {
  card_id: number;
  subtask_id: number;
  status: TaskStatus;
  completed_at: string | null;
}

interface CardStatusSnapshot extends CardStatusRow {
  project_id: number;
}

export function getCardStatusRow(db: DB, cardId: number, subtaskId: number): CardStatusRow | undefined {
  return db
    .prepare("SELECT card_id, subtask_id, status, completed_at FROM subtask_card_status WHERE card_id = ? AND subtask_id = ?")
    .get(cardId, subtaskId) as CardStatusRow | undefined;
}

/** The card's own status of one of its shared sub-tasks. */
export function cardStatusOf(db: DB, cardId: number, subtask: TaskRow): { status: TaskStatus; completed_at: string | null } {
  if (subtask.parent_id === cardId) return subtask;
  return getCardStatusRow(db, cardId, subtask.id) ?? subtask;
}

/** Creates, changes or (with `next` null) removes a non-holder card's status row, audited. */
export function writeCardStatus(
  db: DB,
  userId: number,
  batchId: string,
  projectId: number,
  cardId: number,
  subtaskId: number,
  next: { status: TaskStatus; completed_at: string | null } | null,
): void {
  const old = getCardStatusRow(db, cardId, subtaskId);
  if (!old && !next) return;
  if (old && next && old.status === next.status && old.completed_at === next.completed_at) return;
  if (next) {
    db.prepare(
      `INSERT INTO subtask_card_status (card_id, subtask_id, status, completed_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (card_id, subtask_id) DO UPDATE SET status = excluded.status, completed_at = excluded.completed_at`,
    ).run(cardId, subtaskId, next.status, next.completed_at);
  } else {
    db.prepare("DELETE FROM subtask_card_status WHERE card_id = ? AND subtask_id = ?").run(cardId, subtaskId);
  }
  const snap = (r: { status: TaskStatus; completed_at: string | null }): CardStatusSnapshot => ({
    project_id: projectId,
    card_id: cardId,
    subtask_id: subtaskId,
    status: r.status,
    completed_at: r.completed_at,
  });
  writeAudit(
    db,
    userId,
    batchId,
    !old ? "task_card_status_created" : !next ? "task_card_status_deleted" : "task_card_status_updated",
    "task_card_status",
    subtaskId,
    old ? snap(old) : null,
    next ? snap(next) : null,
  );
}

/** Removes every card's status row for a sub-task (it is being deleted). */
export function deleteCardStatusesOf(db: DB, userId: number, batchId: string, projectId: number, subtaskId: number): void {
  const rows = db.prepare("SELECT card_id FROM subtask_card_status WHERE subtask_id = ? ORDER BY card_id").pluck().all(subtaskId) as number[];
  for (const cardId of rows) writeCardStatus(db, userId, batchId, projectId, cardId, subtaskId, null);
}

/** Gives the given non-holder cards a To do status for a (new) shared sub-task. */
export function seedCardStatuses(db: DB, userId: number, batchId: string, projectId: number, subtaskId: number, cardIds: readonly number[]): void {
  for (const cardId of cardIds) writeCardStatus(db, userId, batchId, projectId, cardId, subtaskId, { status: "todo", completed_at: null });
}

/** Reverts one per-card status audit row (recorded under `undoBatchId`, so undoing the undo is redo). */
export function undoCardStatusRow(db: DB, user: UserRow, undoBatchId: string, row: AuditRow): void {
  const from = row.new_values === null ? null : (JSON.parse(row.new_values) as CardStatusSnapshot);
  const to = row.old_values === null ? null : (JSON.parse(row.old_values) as CardStatusSnapshot);
  const ref = (to ?? from)!;
  requireProjectRole(db, user, ref.project_id, "editor");
  const current = getCardStatusRow(db, ref.card_id, ref.subtask_id);
  const same = from === null ? !current : !!current && current.status === from.status && current.completed_at === from.completed_at;
  if (!same) throw conflict("This sub-task's status has changed since, so this can't be undone");
  writeCardStatus(db, user.id, undoBatchId, ref.project_id, ref.card_id, ref.subtask_id, to);
}

const snapshot = (g: LinkGroupRow, projectId: number): GroupSnapshot => ({ id: g.id, holder_task_id: g.holder_task_id, project_id: projectId });

/** Writes a task row (fresh from the database) with `patch`, audited. */
function saveRow(db: DB, userId: number, batchId: string, id: number, patch: Partial<TaskRow>): TaskRow {
  const before = getTaskRow(db, id);
  const after: TaskRow = { ...before, ...patch, updated_at: nowISO() };
  writeTaskRow(db, after);
  writeAudit(db, userId, batchId, "task_updated", "task", id, before, after);
  return after;
}

export function createGroup(db: DB, userId: number, batchId: string, holder: TaskRow): number {
  const id = Number(db.prepare("INSERT INTO task_link_groups (holder_task_id) VALUES (?)").run(holder.id).lastInsertRowid);
  writeAudit(db, userId, batchId, "task_link_group_created", "task_link_group", id, null, snapshot({ id, holder_task_id: holder.id }, holder.project_id));
  return id;
}

function setGroupHolder(db: DB, userId: number, batchId: string, group: LinkGroupRow, holderId: number, projectId: number): void {
  db.prepare("UPDATE task_link_groups SET holder_task_id = ? WHERE id = ?").run(holderId, group.id);
  writeAudit(
    db,
    userId,
    batchId,
    "task_link_group_updated",
    "task_link_group",
    group.id,
    snapshot(group, projectId),
    snapshot({ id: group.id, holder_task_id: holderId }, projectId),
  );
}

function deleteGroup(db: DB, userId: number, batchId: string, group: LinkGroupRow, projectId: number): void {
  db.prepare("DELETE FROM task_link_groups WHERE id = ?").run(group.id);
  writeAudit(db, userId, batchId, "task_link_group_deleted", "task_link_group", group.id, snapshot(group, projectId), null);
}

export interface DetachOptions {
  /** The card gets its own copies of the shared sub-tasks (unlink, move to board/roadmap). */
  copyChildren: boolean;
  /** Leave the card's own link_group_id alone because the caller is about to delete the row. */
  keepRow?: boolean;
}

/**
 * Removes a card from its link group inside the caller's audit batch. If it holds the shared
 * sub-tasks they are handed to another member (moved to that member's phase and dates); with
 * `copyChildren` the card then gets copies. A group left with one member dissolves. Returns the
 * phases whose tasks changed, for the caller to recompute.
 */
export function detachFromGroup(db: DB, userId: number, batchId: string, task: TaskRow, options: DetachOptions): Set<number> {
  const touched = new Set<number>();
  if (task.link_group_id === null) return touched;
  const group = getGroupRow(db, task.link_group_id);
  const members = db.prepare("SELECT * FROM tasks WHERE link_group_id = ? ORDER BY id").all(task.link_group_id) as TaskRow[];
  const others = members.filter((m) => m.id !== task.id);
  const dissolves = others.length <= 1;
  if (group) {
    const children = db.prepare("SELECT * FROM tasks WHERE parent_id = ? ORDER BY order_index, id").all(group.holder_task_id) as TaskRow[];
    // The leaving card's own status of each shared sub-task, read before anything changes.
    const own = new Map(children.map((c) => [c.id, cardStatusOf(db, task.id, c)]));
    if (group.holder_task_id === task.id && others.length > 0) {
      const next = others[0]!;
      for (const child of children) {
        touched.add(child.phase_id);
        // The new holder's own status becomes the row's status.
        const nextStatus = getCardStatusRow(db, next.id, child.id);
        saveRow(db, userId, batchId, child.id, {
          parent_id: next.id,
          phase_id: next.phase_id,
          start_date: next.start_date,
          due_date: next.due_date,
          ...(nextStatus ? { status: nextStatus.status, completed_at: nextStatus.completed_at } : {}),
        });
        writeCardStatus(db, userId, batchId, task.project_id, next.id, child.id, null);
      }
      if (children.length > 0) touched.add(next.phase_id);
      if (!dissolves) setGroupHolder(db, userId, batchId, group, next.id, task.project_id);
    }
    if (options.copyChildren) {
      const now = nowISO();
      children.forEach((child, i) => {
        const row: TaskRow = {
          ...child,
          id: null as unknown as number, // assigned by the database
          parent_id: task.id,
          link_group_id: null,
          status: own.get(child.id)!.status,
          completed_at: own.get(child.id)!.completed_at,
          phase_id: task.phase_id,
          start_date: task.start_date,
          due_date: task.due_date,
          order_index: i,
          created_at: now,
          updated_at: now,
        };
        insertTaskRow(db, row);
        const id = Number(db.prepare("SELECT last_insert_rowid()").pluck().get());
        writeAudit(db, userId, batchId, "task_created", "task", id, null, getTaskRow(db, id));
        copyTaskTags(db, userId, batchId, child.id, id, child.project_id);
      });
      if (children.length > 0) touched.add(task.phase_id);
    }
    // A card that leaves no longer has statuses of the shared sub-tasks; a dissolved group has no
    // per-card statuses at all.
    for (const child of children) {
      writeCardStatus(db, userId, batchId, task.project_id, task.id, child.id, null);
      if (dissolves) for (const m of others) writeCardStatus(db, userId, batchId, task.project_id, m.id, child.id, null);
    }
  }
  if (!options.keepRow) saveRow(db, userId, batchId, task.id, { link_group_id: null });
  if (dissolves) {
    for (const m of others) saveRow(db, userId, batchId, m.id, { link_group_id: null });
    if (group) deleteGroup(db, userId, batchId, group, task.project_id);
  }
  return touched;
}

/** Reverts one link-group audit row (recorded under `undoBatchId`, so undoing the undo is redo). */
export function undoLinkGroupRow(db: DB, user: UserRow, undoBatchId: string, row: AuditRow): void {
  const from = row.new_values === null ? null : (JSON.parse(row.new_values) as GroupSnapshot);
  const to = row.old_values === null ? null : (JSON.parse(row.old_values) as GroupSnapshot);
  requireProjectRole(db, user, (to ?? from)!.project_id, "editor");
  const current = getGroupRow(db, row.entity_id);
  const changed = "Some of these linked cards have changed since, so this can't be undone";
  if (from === null) {
    // The group was deleted: bring it back under its id.
    if (current) throw conflict(changed);
    db.prepare("INSERT INTO task_link_groups (id, holder_task_id) VALUES (?, ?)").run(to!.id, to!.holder_task_id);
    writeAudit(db, user.id, undoBatchId, "task_link_group_created", "task_link_group", row.entity_id, null, to);
  } else if (to === null) {
    // The group was created: remove it, provided it is unchanged.
    if (!current || current.holder_task_id !== from.holder_task_id) throw conflict(changed);
    db.prepare("DELETE FROM task_link_groups WHERE id = ?").run(row.entity_id);
    writeAudit(db, user.id, undoBatchId, "task_link_group_deleted", "task_link_group", row.entity_id, from, null);
  } else {
    if (!current || current.holder_task_id !== from.holder_task_id) throw conflict(changed);
    db.prepare("UPDATE task_link_groups SET holder_task_id = ? WHERE id = ?").run(to.holder_task_id, row.entity_id);
    writeAudit(db, user.id, undoBatchId, "task_link_group_updated", "task_link_group", row.entity_id, from, to);
  }
}
