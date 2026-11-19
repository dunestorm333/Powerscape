import { randomUUID } from "node:crypto";
import { DEFAULT_ACCENT_COLOR, tagCreateSchema, tagSetSchema, tagUpdateSchema, type TagDTO, type TaskDTO } from "@powerscape/shared";
import { transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { administersWorkspace, entersWorkspace, requireProjectRole } from "./accessService.js";
import { writeAudit, type AuditRow } from "./auditService.js";
import { announceChange, type ChangeAudience } from "./changeStream.js";
import type { UserRow } from "./authService.js";
import { getTaskRow, loadTaskTagIds, taskDTO } from "./phaseService.js";

interface TagRow {
  id: number;
  name: string;
  color: string;
  created_by: number | null;
  workspace_id: number | null;
  owner_user_id: number | null;
}

/** Which list a task tag belongs to: a workspace's, or one user's personal list for My board. */
export type TagScope = { workspaceId: number } | { ownerUserId: number };

const toDTO = (r: TagRow): TagDTO => ({ id: r.id, name: r.name, color: r.color });

const scopeSql = (db: DB, scope: TagScope) =>
  "workspaceId" in scope ? db`workspace_id = ${scope.workspaceId}` : db`owner_user_id = ${scope.ownerUserId}`;

/** The tag list a task's tags come from: its workspace's, or for My board its owner's personal one. */
export async function taskTagScope(db: DB, projectId: number): Promise<TagScope> {
  const [p] = await db<{ workspace_id: number | null; personal_owner_id: number | null }[]>`
    SELECT workspace_id, personal_owner_id FROM projects WHERE id = ${projectId}`;
  if (!p) throw notFound("Project not found");
  return p.workspace_id !== null ? { workspaceId: p.workspace_id } : { ownerUserId: p.personal_owner_id! };
}

/** A tag the user can see: their own personal tag, or a tag of a workspace they may enter. */
async function getTagRow(db: DB, user: UserRow, id: number): Promise<TagRow> {
  const [row] = await db<TagRow[]>`SELECT * FROM tags WHERE id = ${id}`;
  const visible = row && (row.owner_user_id === user.id || (await entersWorkspace(db, user, row.workspace_id)));
  if (!row || !visible) throw notFound("Tag not found");
  return row;
}

/** Only the creator or an admin of the tag's workspace may change or delete it; personal tags only their owner. */
async function requireTagOwner(db: DB, user: UserRow, tag: TagRow): Promise<void> {
  if (tag.owner_user_id !== null) {
    if (tag.owner_user_id !== user.id) throw forbidden("Only the owner of a personal tag can change it");
    return;
  }
  if (tag.created_by !== user.id && !(await administersWorkspace(db, user, tag.workspace_id))) {
    throw forbidden("Only the person who created this tag or an admin can change it");
  }
}

/** Tag names are unique regardless of case (citext) within their list. */
async function requireFreeName(db: DB, scope: TagScope, name: string, exceptId: number | null): Promise<void> {
  const [clash] = await db`SELECT id FROM tags WHERE ${scopeSql(db, scope)} AND name = ${name} AND id IS DISTINCT FROM ${exceptId}::int`;
  if (clash !== undefined) throw conflict("A tag with that name already exists");
}

/** A tag list: a workspace's tags, or one user's personal tags. */
export async function listTags(db: DB, scope: TagScope): Promise<TagDTO[]> {
  return (await db<TagRow[]>`SELECT * FROM tags WHERE ${scopeSql(db, scope)} ORDER BY name, id`).map(toDTO);
}

/** Creates a tag in a list: the workspace's (`workspaceId`, which the caller has entered) or the caller's own. */
export async function createTag(db: DB, user: UserRow, workspaceId: number | null, input: unknown): Promise<TagDTO> {
  const data = tagCreateSchema.parse(input);
  const scope: TagScope =
    data.scope === "personal" ? { ownerUserId: user.id } : workspaceId !== null ? { workspaceId } : notInWorkspace();
  return transaction(db, async (tx) => {
    await requireFreeName(tx, scope, data.name, null);
    const [row] = await tx<TagRow[]>`
      INSERT INTO tags (name, color, created_by, workspace_id, owner_user_id)
      VALUES (${data.name}, ${data.color}, ${user.id},
              ${"workspaceId" in scope ? scope.workspaceId : null}, ${"ownerUserId" in scope ? scope.ownerUserId : null})
      RETURNING *`;
    await announceChange(tx, "tag", user.id, tagAudience(row!));
    return toDTO(row!);
  });
}

function notInWorkspace(): never {
  throw notFound("You aren't a member of any workspace");
}

/** Who hears about a change to a tag: its workspace's members, or the personal tag's owner. */
function tagAudience(tag: TagRow): ChangeAudience {
  return tag.workspace_id !== null ? { workspaceId: tag.workspace_id } : { userId: tag.owner_user_id! };
}

const tagScopeOf = (tag: TagRow): TagScope =>
  tag.workspace_id !== null ? { workspaceId: tag.workspace_id } : { ownerUserId: tag.owner_user_id! };

export async function updateTag(db: DB, user: UserRow, id: number, input: unknown): Promise<TagDTO> {
  const data = tagUpdateSchema.parse(input);
  return transaction(db, async (tx) => {
    const tag = await getTagRow(tx, user, id);
    await requireTagOwner(tx, user, tag);
    if (data.name !== undefined) await requireFreeName(tx, tagScopeOf(tag), data.name, id);
    const [row] = await tx<TagRow[]>`
      UPDATE tags SET name = ${data.name ?? tag.name}, color = ${data.color ?? tag.color} WHERE id = ${id} RETURNING *`;
    await announceChange(tx, "tag", user.id, tagAudience(tag));
    return toDTO(row!);
  });
}

/** Removes the tag from every task (cascade). */
export async function deleteTag(db: DB, user: UserRow, id: number): Promise<void> {
  await transaction(db, async (tx) => {
    const tag = await getTagRow(tx, user, id);
    await requireTagOwner(tx, user, tag);
    await tx`DELETE FROM tags WHERE id = ${id}`;
    await announceChange(tx, "tag", user.id, tagAudience(tag));
  });
}

/** Throws 400 unless every id is an existing tag of the list. */
export async function requireTagsExist(db: DB, tagIds: readonly number[], scope: TagScope): Promise<void> {
  const found = new Set(
    (await db<{ id: number }[]>`SELECT id FROM tags WHERE id = ANY(${tagIds as number[]}::int[]) AND ${scopeSql(db, scope)}`).map((r) => r.id),
  );
  const missing = tagIds.find((id) => !found.has(id));
  if (missing !== undefined) throw badRequest(`Tag ${missing} doesn't exist`);
}

/**
 * After tasks moved between tag lists (onto My board, or off it into a workspace): each tag is
 * swapped for the destination list's tag of the same name (regardless of case), created with the
 * same colour when missing. Audited in the move's batch against the destination project, so the
 * move's undo puts the original tags back first.
 */
export async function remapTaskTags(db: DB, userId: number, batchId: string, taskIds: readonly number[], projectId: number, to: TagScope): Promise<void> {
  const current = await loadTaskTagIds(db, taskIds);
  for (const taskId of taskIds) {
    const before = current.get(taskId) ?? [];
    if (before.length === 0) continue;
    const tags = await db<TagRow[]>`SELECT * FROM tags WHERE id = ANY(${before}::int[])`;
    const next: number[] = [];
    for (const tag of tags) {
      if ("workspaceId" in to ? tag.workspace_id === to.workspaceId : tag.owner_user_id === to.ownerUserId) {
        next.push(tag.id);
        continue;
      }
      const [match] = await db<{ id: number }[]>`SELECT id FROM tags WHERE ${scopeSql(db, to)} AND name = ${tag.name}`;
      if (match) {
        next.push(match.id);
        continue;
      }
      const [created] = await db<{ id: number }[]>`
        INSERT INTO tags (name, color, created_by, workspace_id, owner_user_id)
        VALUES (${tag.name}, ${tag.color}, ${userId},
                ${"workspaceId" in to ? to.workspaceId : null}, ${"ownerUserId" in to ? to.ownerUserId : null})
        RETURNING id`;
      next.push(created!.id);
      await announceChange(db, "tag", userId, "workspaceId" in to ? { workspaceId: to.workspaceId } : { userId: to.ownerUserId });
    }
    const sorted = [...new Set(next)].sort((a, b) => a - b);
    if (sameSet(before, sorted)) continue;
    const old: TaskTagsSnapshot = { project_id: projectId, task_id: taskId, tag_ids: before, tags: await tagRefs(db, before) };
    await replaceTaskTags(db, taskId, sorted);
    await writeAudit(db, userId, batchId, "task_tags_updated", "task_tags", taskId, old, {
      project_id: projectId,
      task_id: taskId,
      tag_ids: sorted,
      tags: await tagRefs(db, sorted),
    });
  }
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

export const SUBTASK_TAGS = "Sub-tasks don't have tags; tag their parent task instead";

/**
 * Replaces a task's tag set; one undoable audit batch. `batchId` is null when nothing changed.
 * Tags are for top-level tasks: a sub-task is matched through its parent's.
 */
export async function setTaskTags(db: DB, user: UserRow, taskId: number, input: unknown): Promise<TaskDTO & { batchId: string | null }> {
  const { tagIds } = tagSetSchema.parse(input);
  return transaction(db, async (tx) => {
    const task = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, task.project_id, "editor");
    const next = [...new Set(tagIds)].sort((a, b) => a - b);
    if (task.parent_id !== null && next.length > 0) throw badRequest(SUBTASK_TAGS);
    await requireTagsExist(tx, next, await taskTagScope(tx, task.project_id));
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

/** Drops every tag from a task becoming a sub-task, audited in `batchId` (undone with it). */
export async function clearTaskTags(db: DB, userId: number, batchId: string, taskId: number, projectId: number): Promise<void> {
  const ids = await currentTagIds(db, taskId);
  if (ids.length === 0) return;
  const old: TaskTagsSnapshot = { project_id: projectId, task_id: taskId, tag_ids: ids, tags: await tagRefs(db, ids) };
  await replaceTaskTags(db, taskId, []);
  await writeAudit(db, userId, batchId, "task_tags_updated", "task_tags", taskId, old, { project_id: projectId, task_id: taskId, tag_ids: [], tags: [] });
}

export interface TagByName {
  name: string;
  /** For a tag that has to be created; the app's accent colour when left out. */
  color?: string | undefined;
}

export interface ResolvedTagNames {
  tagIds: number[];
  /** Existing tags matched by name, regardless of case. */
  reused: TagDTO[];
  created: TagDTO[];
}

/**
 * Finds each named tag in the list a project's tasks use (regardless of case, so "Bug" reuses
 * "bug" rather than adding a near duplicate) and creates the ones that are missing. Creating needs
 * what it needs in the app: membership of the workspace, or the user's own My board.
 */
export async function resolveTagNames(db: DB, user: UserRow, projectId: number, tags: readonly TagByName[]): Promise<ResolvedTagNames> {
  const scope = await taskTagScope(db, projectId);
  const result: ResolvedTagNames = { tagIds: [], reused: [], created: [] };
  for (const wanted of tags) {
    const name = tagCreateSchema.shape.name.parse(wanted.name);
    const [match] = await db<TagRow[]>`SELECT * FROM tags WHERE ${scopeSql(db, scope)} AND name = ${name}`;
    if (match) {
      if (!result.tagIds.includes(match.id)) {
        result.tagIds.push(match.id);
        result.reused.push(toDTO(match));
      }
      continue;
    }
    if ("workspaceId" in scope ? !(await entersWorkspace(db, user, scope.workspaceId)) : scope.ownerUserId !== user.id) {
      throw forbidden(`Only members of this workspace can create its tags, so “${name}” can't be added. Use an existing tag (list_tags) instead.`);
    }
    const color = tagCreateSchema.shape.color.parse(wanted.color ?? DEFAULT_ACCENT_COLOR);
    const [row] = await db<TagRow[]>`
      INSERT INTO tags (name, color, created_by, workspace_id, owner_user_id)
      VALUES (${name}, ${color}, ${user.id},
              ${"workspaceId" in scope ? scope.workspaceId : null}, ${"ownerUserId" in scope ? scope.ownerUserId : null})
      RETURNING *`;
    await announceChange(db, "tag", user.id, tagAudience(row!));
    result.tagIds.push(row!.id);
    result.created.push(toDTO(row!));
  }
  return result;
}
