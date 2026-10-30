import { randomUUID } from "node:crypto";
import { tagCreateSchema, tagSetSchema, tagUpdateSchema, type TagDTO, type TaskDTO } from "@powerscape/shared";
import type { DB } from "../db/sqlite.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { requireProjectRole } from "./accessService.js";
import { writeAudit, type AuditRow } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { linkedMemberRows } from "./linkService.js";
import { getTaskRow, loadTaskTagIds, toTaskDTOs } from "./phaseService.js";

interface TagRow {
  id: number;
  name: string;
  color: string;
  created_by: number | null;
}

const toDTO = (r: TagRow): TagDTO => ({ id: r.id, name: r.name, color: r.color });

function getTagRow(db: DB, id: number): TagRow {
  const row = db.prepare("SELECT * FROM tags WHERE id = ?").get(id) as TagRow | undefined;
  if (!row) throw notFound("Tag not found");
  return row;
}

/** Only the creator or an admin may change or delete a tag. */
function requireTagOwner(user: UserRow, tag: TagRow): void {
  if (user.system_role !== "admin" && tag.created_by !== user.id) {
    throw forbidden("Only the person who created this tag or an admin can change it");
  }
}

function requireFreeName(db: DB, name: string, exceptId: number | null): void {
  const clash = db.prepare("SELECT id FROM tags WHERE name = ? COLLATE NOCASE AND id IS NOT ?").pluck().get(name, exceptId);
  if (clash !== undefined) throw conflict("A tag with that name already exists");
}

export function listTags(db: DB): TagDTO[] {
  return (db.prepare("SELECT * FROM tags ORDER BY name COLLATE NOCASE, id").all() as TagRow[]).map(toDTO);
}

export function createTag(db: DB, user: UserRow, input: unknown): TagDTO {
  const data = tagCreateSchema.parse(input);
  requireFreeName(db, data.name, null);
  const id = Number(
    db.prepare("INSERT INTO tags (name, color, created_by) VALUES (?, ?, ?)").run(data.name, data.color, user.id).lastInsertRowid,
  );
  return toDTO(getTagRow(db, id));
}

export function updateTag(db: DB, user: UserRow, id: number, input: unknown): TagDTO {
  const data = tagUpdateSchema.parse(input);
  const tag = getTagRow(db, id);
  requireTagOwner(user, tag);
  if (data.name !== undefined) requireFreeName(db, data.name, id);
  db.prepare("UPDATE tags SET name = ?, color = ? WHERE id = ?").run(data.name ?? tag.name, data.color ?? tag.color, id);
  return toDTO(getTagRow(db, id));
}

/** Removes the tag from every task (cascade). */
export function deleteTag(db: DB, user: UserRow, id: number): void {
  requireTagOwner(user, getTagRow(db, id));
  db.prepare("DELETE FROM tags WHERE id = ?").run(id);
}

/** Throws 400 unless every id is an existing tag. */
export function requireTagsExist(db: DB, tagIds: readonly number[]): void {
  for (const id of tagIds) {
    if (db.prepare("SELECT 1 FROM tags WHERE id = ?").pluck().get(id) === undefined) {
      throw badRequest(`Tag ${id} doesn't exist`);
    }
  }
}

interface TaskTagsSnapshot {
  project_id: number;
  task_id: number;
  tag_ids: number[];
}

const currentTagIds = (db: DB, taskId: number): number[] => loadTaskTagIds(db, [taskId]).get(taskId) ?? [];

function replaceTaskTags(db: DB, taskId: number, tagIds: readonly number[]): void {
  db.prepare("DELETE FROM task_tags WHERE task_id = ?").run(taskId);
  const insert = db.prepare("INSERT INTO task_tags (task_id, tag_id) VALUES (?, ?)");
  for (const id of tagIds) insert.run(taskId, id);
}

const sameSet = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Replaces a task's tag set; one undoable audit batch. `batchId` is null when nothing changed. */
export function setTaskTags(db: DB, user: UserRow, taskId: number, input: unknown): TaskDTO & { batchId: string | null } {
  const { tagIds } = tagSetSchema.parse(input);
  const task = getTaskRow(db, taskId);
  requireProjectRole(db, user, task.project_id, "editor");
  return db.transaction(() => {
    const next = [...new Set(tagIds)].sort((a, b) => a - b);
    requireTagsExist(db, next);
    let batchId: string | null = null;
    // Linked cards share their tags: the whole group changes in one batch.
    for (const member of linkedMemberRows(db, task)) {
      const before = currentTagIds(db, member.id);
      if (sameSet(before, next)) continue;
      batchId ??= randomUUID();
      replaceTaskTags(db, member.id, next);
      const snap = (ids: number[]): TaskTagsSnapshot => ({ project_id: task.project_id, task_id: member.id, tag_ids: ids });
      writeAudit(db, user.id, batchId, "task_tags_updated", "task_tags", member.id, snap(before), snap(next));
    }
    return { ...toTaskDTOs(db, [getTaskRow(db, taskId)])[0]!, batchId };
  })();
}

/** Gives a new task the tags of another, audited in `batchId` (undone with it). */
export function copyTaskTags(db: DB, userId: number, batchId: string, fromTaskId: number, toTaskId: number, projectId: number): void {
  const ids = currentTagIds(db, fromTaskId);
  if (ids.length === 0) return;
  replaceTaskTags(db, toTaskId, ids);
  const snap = (tagIds: number[]): TaskTagsSnapshot => ({ project_id: projectId, task_id: toTaskId, tag_ids: tagIds });
  writeAudit(db, userId, batchId, "task_tags_updated", "task_tags", toTaskId, snap([]), snap(ids));
}

/** Reverts one tag-set audit row (recorded under `undoBatchId`, so undoing the undo is redo). */
export function undoTaskTagsRow(db: DB, user: UserRow, undoBatchId: string, row: AuditRow): void {
  const from = JSON.parse(row.new_values!) as TaskTagsSnapshot;
  const to = JSON.parse(row.old_values!) as TaskTagsSnapshot;
  requireProjectRole(db, user, to.project_id, "editor");
  const task = db.prepare("SELECT project_id FROM tasks WHERE id = ?").get(row.entity_id) as { project_id: number } | undefined;
  if (!task || task.project_id !== to.project_id) throw conflict("This task no longer exists, so its tags can't be restored");
  const current = currentTagIds(db, row.entity_id);
  if (!sameSet(current, from.tag_ids)) throw conflict("This task's tags have changed since, so this can't be undone");
  // Tags deleted since can't come back; drop them rather than blocking the undo.
  const restored = to.tag_ids.filter((id) => db.prepare("SELECT 1 FROM tags WHERE id = ?").pluck().get(id) !== undefined);
  replaceTaskTags(db, row.entity_id, restored);
  writeAudit(
    db,
    user.id,
    undoBatchId,
    "task_tags_updated",
    "task_tags",
    row.entity_id,
    { ...from, tag_ids: current },
    { ...to, tag_ids: restored },
  );
}
