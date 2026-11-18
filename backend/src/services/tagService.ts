import { randomUUID } from "node:crypto";
import { tagCreateSchema, tagSetSchema, tagUpdateSchema, type TagDTO, type TaskDTO } from "@powerscape/shared";
import { transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { requireProjectRole, seesEveryProject } from "./accessService.js";
import { writeAudit, type AuditRow } from "./auditService.js";
import { announceChange } from "./changeStream.js";
import type { UserRow } from "./authService.js";
import { getTaskRow, loadTaskTagIds, taskDTO } from "./phaseService.js";

interface TagRow {
  id: number;
  name: string;
  color: string;
  created_by: number | null;
}

const toDTO = (r: TagRow): TagDTO => ({ id: r.id, name: r.name, color: r.color });

async function getTagRow(db: DB, id: number): Promise<TagRow> {
  const [row] = await db<TagRow[]>`SELECT * FROM tags WHERE id = ${id}`;
  if (!row) throw notFound("Tag not found");
  return row;
}

/** Only the creator or an admin may change or delete a tag. */
function requireTagOwner(user: UserRow, tag: TagRow): void {
  if (!seesEveryProject(user) && tag.created_by !== user.id) {
    throw forbidden("Only the person who created this tag or an admin can change it");
  }
}

/** Tag names are unique regardless of case (citext). */
async function requireFreeName(db: DB, name: string, exceptId: number | null): Promise<void> {
  const [clash] = await db`SELECT id FROM tags WHERE name = ${name} AND id IS DISTINCT FROM ${exceptId}::int`;
  if (clash !== undefined) throw conflict("A tag with that name already exists");
}

export async function listTags(db: DB): Promise<TagDTO[]> {
  return (await db<TagRow[]>`SELECT * FROM tags ORDER BY name, id`).map(toDTO);
}

export async function createTag(db: DB, user: UserRow, input: unknown): Promise<TagDTO> {
  const data = tagCreateSchema.parse(input);
  return transaction(db, async (tx) => {
    await requireFreeName(tx, data.name, null);
    const [row] = await tx<TagRow[]>`
      INSERT INTO tags (name, color, created_by) VALUES (${data.name}, ${data.color}, ${user.id}) RETURNING *`;
    await announceChange(tx, "tag", user.id);
    return toDTO(row!);
  });
}

export async function updateTag(db: DB, user: UserRow, id: number, input: unknown): Promise<TagDTO> {
  const data = tagUpdateSchema.parse(input);
  return transaction(db, async (tx) => {
    const tag = await getTagRow(tx, id);
    requireTagOwner(user, tag);
    if (data.name !== undefined) await requireFreeName(tx, data.name, id);
    const [row] = await tx<TagRow[]>`
      UPDATE tags SET name = ${data.name ?? tag.name}, color = ${data.color ?? tag.color} WHERE id = ${id} RETURNING *`;
    await announceChange(tx, "tag", user.id);
    return toDTO(row!);
  });
}

/** Removes the tag from every task (cascade). */
export async function deleteTag(db: DB, user: UserRow, id: number): Promise<void> {
  await transaction(db, async (tx) => {
    requireTagOwner(user, await getTagRow(tx, id));
    await tx`DELETE FROM tags WHERE id = ${id}`;
    await announceChange(tx, "tag", user.id);
  });
}

/** Throws 400 unless every id is an existing tag. */
export async function requireTagsExist(db: DB, tagIds: readonly number[]): Promise<void> {
  const found = new Set((await db<{ id: number }[]>`SELECT id FROM tags WHERE id = ANY(${tagIds as number[]}::int[])`).map((r) => r.id));
  const missing = tagIds.find((id) => !found.has(id));
  if (missing !== undefined) throw badRequest(`Tag ${missing} doesn't exist`);
}

interface TaskTagsSnapshot {
  project_id: number;
  task_id: number;
  tag_ids: number[];
  /** The tags' names and colours at the time, so the activity log can name a tag deleted since. */
  tags?: { id: number; name: string; color: string }[];
}

async function tagRefs(db: DB, tagIds: readonly number[]): Promise<{ id: number; name: string; color: string }[]> {
  if (tagIds.length === 0) return [];
  return db<{ id: number; name: string; color: string }[]>`
    SELECT id, name, color FROM tags WHERE id = ANY(${tagIds as number[]}::int[]) ORDER BY id`;
}

const currentTagIds = async (db: DB, taskId: number): Promise<number[]> => (await loadTaskTagIds(db, [taskId])).get(taskId) ?? [];

async function replaceTaskTags(db: DB, taskId: number, tagIds: readonly number[]): Promise<void> {
  await db`DELETE FROM task_tags WHERE task_id = ${taskId}`;
  for (const id of tagIds) await db`INSERT INTO task_tags (task_id, tag_id) VALUES (${taskId}, ${id})`;
}

const sameSet = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Replaces a task's tag set; one undoable audit batch. `batchId` is null when nothing changed. */
export async function setTaskTags(db: DB, user: UserRow, taskId: number, input: unknown): Promise<TaskDTO & { batchId: string | null }> {
  const { tagIds } = tagSetSchema.parse(input);
  return transaction(db, async (tx) => {
    const task = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, task.project_id, "editor");
    const next = [...new Set(tagIds)].sort((a, b) => a - b);
    await requireTagsExist(tx, next);
    let batchId: string | null = null;
    const before = await currentTagIds(tx, task.id);
    if (!sameSet(before, next)) {
      batchId = randomUUID();
      const snap = async (ids: number[]): Promise<TaskTagsSnapshot> => ({
        project_id: task.project_id,
        task_id: task.id,
        tag_ids: ids,
        tags: await tagRefs(tx, ids),
      });
      const old = await snap(before);
      await replaceTaskTags(tx, task.id, next);
      await writeAudit(tx, user.id, batchId, "task_tags_updated", "task_tags", task.id, old, await snap(next));
    }
    return { ...(await taskDTO(tx, taskId)), batchId };
  });
}

/** Gives a new task the tags of another, audited in `batchId` (undone with it). */
export async function copyTaskTags(db: DB, userId: number, batchId: string, fromTaskId: number, toTaskId: number, projectId: number): Promise<void> {
  const ids = await currentTagIds(db, fromTaskId);
  if (ids.length === 0) return;
  await replaceTaskTags(db, toTaskId, ids);
  const snap = async (tagIds: number[]): Promise<TaskTagsSnapshot> => ({
    project_id: projectId,
    task_id: toTaskId,
    tag_ids: tagIds,
    tags: await tagRefs(db, tagIds),
  });
  await writeAudit(db, userId, batchId, "task_tags_updated", "task_tags", toTaskId, await snap([]), await snap(ids));
}

/** Reverts one tag-set audit row (recorded under `undoBatchId`, so undoing the undo is redo). */
export async function undoTaskTagsRow(db: DB, user: UserRow, undoBatchId: string, row: AuditRow): Promise<void> {
  const from = row.new_values as TaskTagsSnapshot;
  const to = row.old_values as TaskTagsSnapshot;
  await requireProjectRole(db, user, to.project_id, "editor");
  const [task] = await db<{ project_id: number }[]>`SELECT project_id FROM tasks WHERE id = ${row.entity_id}`;
  if (!task || task.project_id !== to.project_id) throw conflict("This task no longer exists, so its tags can't be restored");
  const current = await currentTagIds(db, row.entity_id);
  if (!sameSet(current, from.tag_ids)) throw conflict("This task's tags have changed since, so this can't be undone");
  // Tags deleted since can't come back; drop them rather than blocking the undo.
  const existing = new Set((await db<{ id: number }[]>`SELECT id FROM tags WHERE id = ANY(${to.tag_ids}::int[])`).map((r) => r.id));
  const restored = to.tag_ids.filter((id) => existing.has(id));
  await replaceTaskTags(db, row.entity_id, restored);
  await writeAudit(
    db,
    user.id,
    undoBatchId,
    "task_tags_updated",
    "task_tags",
    row.entity_id,
    { ...from, tag_ids: current, tags: await tagRefs(db, current) },
    { ...to, tag_ids: restored, tags: await tagRefs(db, restored) },
  );
}
