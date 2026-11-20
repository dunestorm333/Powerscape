import {
  DEFAULT_ACCENT_COLOR,
  projectTagAddSchema,
  projectTagCreateSchema,
  projectTagSetSchema,
  projectTagUpdateSchema,
  type ProjectTagDTO,
} from "@powerscape/shared";
import { randomUUID } from "node:crypto";
import { transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { administersWorkspace, entersWorkspace, rejectPersonalProject, requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { announceChange } from "./changeStream.js";

interface TagRow {
  id: number;
  name: string;
  color: string;
  created_by: number | null;
  workspace_id: number;
}

const toDTO = (r: TagRow): ProjectTagDTO => ({ id: r.id, name: r.name, color: r.color });

/** A project tag of a workspace the user may enter; 404 otherwise. */
async function getTagRow(db: DB, user: UserRow, id: number): Promise<TagRow> {
  const [row] = await db<TagRow[]>`SELECT * FROM project_tags WHERE id = ${id}`;
  if (!row || !(await entersWorkspace(db, user, row.workspace_id))) throw notFound("Tag not found");
  return row;
}

/** Only the creator, the Global Admin or an admin of the tag's workspace may change or delete a tag. */
async function requireTagOwner(db: DB, user: UserRow, tag: TagRow): Promise<void> {
  if (tag.created_by !== user.id && !(await administersWorkspace(db, user, tag.workspace_id))) {
    throw forbidden("Only the person who created this tag or an admin can change it");
  }
}

/** Tag names are unique regardless of case (citext), within a workspace's project tags. */
async function requireFreeName(db: DB, workspaceId: number, name: string, exceptId: number | null): Promise<void> {
  const [clash] = await db`
    SELECT id FROM project_tags WHERE workspace_id = ${workspaceId} AND name = ${name} AND id IS DISTINCT FROM ${exceptId}::int`;
  if (clash !== undefined) throw conflict("A project tag with that name already exists");
}

/** A workspace's project tags. */
export async function listProjectTags(db: DB, workspaceId: number): Promise<ProjectTagDTO[]> {
  return (await db<TagRow[]>`SELECT * FROM project_tags WHERE workspace_id = ${workspaceId} ORDER BY name, id`).map(toDTO);
}

export async function createProjectTag(db: DB, user: UserRow, workspaceId: number, input: unknown): Promise<ProjectTagDTO> {
  const data = projectTagCreateSchema.parse(input);
  return transaction(db, async (tx) => {
    await requireFreeName(tx, workspaceId, data.name, null);
    const [row] = await tx<TagRow[]>`
      INSERT INTO project_tags (name, color, created_by, workspace_id)
      VALUES (${data.name}, ${data.color}, ${user.id}, ${workspaceId}) RETURNING *`;
    await announceChange(tx, "project_tag", user.id, { workspaceId });
    return toDTO(row!);
  });
}

export async function updateProjectTag(db: DB, user: UserRow, id: number, input: unknown): Promise<ProjectTagDTO> {
  const data = projectTagUpdateSchema.parse(input);
  return transaction(db, async (tx) => {
    const tag = await getTagRow(tx, user, id);
    await requireTagOwner(tx, user, tag);
    if (data.name !== undefined) await requireFreeName(tx, tag.workspace_id, data.name, id);
    const [row] = await tx<TagRow[]>`
      UPDATE project_tags SET name = ${data.name ?? tag.name}, color = ${data.color ?? tag.color} WHERE id = ${id} RETURNING *`;
    // Projects take their colour from the primary tag, so every viewer's project lists refresh.
    await announceChange(tx, "project_tag", user.id, { workspaceId: tag.workspace_id });
    return toDTO(row!);
  });
}

/** Removes the tag from every project; each project that loses its primary tag promotes its earliest-added one. */
export async function deleteProjectTag(db: DB, user: UserRow, id: number): Promise<void> {
  await transaction(db, async (tx) => {
    const tag = await getTagRow(tx, user, id);
    await requireTagOwner(tx, user, tag);
    const projects = await tx<{ project_id: number }[]>`SELECT project_id FROM project_tag_links WHERE tag_id = ${id} ORDER BY project_id`;
    const batchId = randomUUID();
    for (const { project_id } of projects) {
      await tx`SELECT id FROM projects WHERE id = ${project_id} FOR UPDATE`;
      const before = await snapshot(tx, project_id);
      const remaining = before.tag_ids.filter((t) => t !== id);
      const primary = before.primary_tag_id === id ? (remaining[0] ?? null) : before.primary_tag_id;
      // The snapshot keeps the deleted tag's name and colour for the activity log.
      await tx`DELETE FROM project_tag_links WHERE project_id = ${project_id} AND tag_id = ${id}`;
      await tx`UPDATE projects SET primary_tag_id = ${primary} WHERE id = ${project_id}`;
      const after = await snapshot(tx, project_id);
      await writeAudit(tx, user.id, batchId, "project_tags_updated", "project_tags", project_id, before, after);
    }
    await tx`DELETE FROM project_tags WHERE id = ${id}`;
    await announceChange(tx, "project_tag", user.id, { workspaceId: tag.workspace_id });
  });
}

export interface ResolvedProjectTagNames {
  tagIds: number[];
  /** Existing tags matched by name, regardless of case. */
  reused: ProjectTagDTO[];
  created: ProjectTagDTO[];
}

/**
 * Finds each named tag among the project tags of a workspace (regardless of case, so "Client"
 * reuses "client") and creates the missing ones as the app does, which any member of the
 * workspace may.
 */
export async function resolveProjectTagNames(
  db: DB,
  user: UserRow,
  workspaceId: number,
  tags: readonly { name: string; color?: string | undefined }[],
): Promise<ResolvedProjectTagNames> {
  const result: ResolvedProjectTagNames = { tagIds: [], reused: [], created: [] };
  for (const wanted of tags) {
    const name = projectTagCreateSchema.shape.name.parse(wanted.name);
    const [match] = await db<TagRow[]>`SELECT * FROM project_tags WHERE workspace_id = ${workspaceId} AND name = ${name}`;
    if (match) {
      if (!result.tagIds.includes(match.id)) {
        result.tagIds.push(match.id);
        result.reused.push(toDTO(match));
      }
      continue;
    }
    if (!(await entersWorkspace(db, user, workspaceId))) {
      throw forbidden(`Only members of this workspace can create its project tags, so “${name}” can't be added. Use an existing tag (list_project_tags) instead.`);
    }
    const tag = await createProjectTag(db, user, workspaceId, { name, color: wanted.color ?? DEFAULT_ACCENT_COLOR });
    result.tagIds.push(tag.id);
    result.created.push(tag);
  }
  return result;
}

// ---- A project's tags ----

export interface ProjectTagInfo {
  /** The project's tag ids in the order they were added. */
  tagIds: number[];
  /** The primary tag's colour. */
  color: string | null;
}

export const NO_TAGS: ProjectTagInfo = { tagIds: [], color: null };

/** Tag ids (earliest added first) and the primary colour of each project. */
export async function loadProjectTagInfo(
  db: DB,
  projects: readonly { id: number; primary_tag_id: number | null }[],
): Promise<Map<number, ProjectTagInfo>> {
  const result = new Map<number, ProjectTagInfo>(projects.map((p) => [p.id, { tagIds: [], color: null }]));
  if (projects.length === 0) return result;
  const ids = projects.map((p) => p.id);
  for (const l of await db<{ project_id: number; tag_id: number }[]>`
    SELECT project_id, tag_id FROM project_tag_links WHERE project_id = ANY(${ids}::int[]) ORDER BY created_at, tag_id`) {
    result.get(l.project_id)!.tagIds.push(l.tag_id);
  }
  const primaryIds = projects.map((p) => p.primary_tag_id).filter((v): v is number => v !== null);
  const colors = new Map(
    (await db<{ id: number; color: string }[]>`SELECT id, color FROM project_tags WHERE id = ANY(${primaryIds}::int[])`).map((r) => [r.id, r.color]),
  );
  for (const p of projects) result.get(p.id)!.color = p.primary_tag_id === null ? null : (colors.get(p.primary_tag_id) ?? null);
  return result;
}

interface TagsSnapshot {
  project_id: number;
  tag_ids: number[];
  primary_tag_id: number | null;
  /** The tags' names and colours at the time, so the activity log can name a tag deleted since. */
  tags: { id: number; name: string; color: string }[];
}

async function snapshot(db: DB, projectId: number): Promise<TagsSnapshot> {
  const [p] = await db<{ primary_tag_id: number | null }[]>`SELECT primary_tag_id FROM projects WHERE id = ${projectId}`;
  const ids = (
    await db<{ tag_id: number }[]>`SELECT tag_id FROM project_tag_links WHERE project_id = ${projectId} ORDER BY created_at, tag_id`
  ).map((r) => r.tag_id);
  const tags = ids.length === 0 ? [] : await db<{ id: number; name: string; color: string }[]>`
    SELECT id, name::text AS name, color FROM project_tags WHERE id = ANY(${ids}::int[]) ORDER BY id`;
  return { project_id: projectId, tag_ids: ids, primary_tag_id: p?.primary_tag_id ?? null, tags };
}

/** Throws 400 unless every id is an existing project tag of the project's workspace. */
async function requireTagsExist(db: DB, projectId: number, tagIds: readonly number[]): Promise<void> {
  const found = new Set(
    (await db<{ id: number }[]>`
      SELECT t.id FROM project_tags t JOIN projects p ON p.workspace_id = t.workspace_id
      WHERE p.id = ${projectId} AND t.id = ANY(${tagIds as number[]}::int[])`).map((r) => r.id),
  );
  const missing = tagIds.find((id) => !found.has(id));
  if (missing !== undefined) throw badRequest(`Project tag ${missing} doesn't exist`);
}

/** Links a tag as the project's newest one (strictly later than every earlier link). */
async function linkTag(db: DB, projectId: number, tagId: number): Promise<void> {
  await db`
    INSERT INTO project_tag_links (project_id, tag_id, created_at)
    SELECT ${projectId}, ${tagId},
           GREATEST(clock_timestamp(), COALESCE(MAX(created_at) + interval '1 millisecond', clock_timestamp()))
    FROM project_tag_links WHERE project_id = ${projectId}`;
}

/** Makes the stored tag set and primary match `tagIds` / `requestedPrimary`; one activity row when something changed. */
async function applyTags(
  db: DB,
  user: UserRow,
  projectId: number,
  tagIds: readonly number[],
  requestedPrimary: number | null | undefined,
): Promise<void> {
  const before = await snapshot(db, projectId);
  const wanted = [...new Set(tagIds)];
  await requireTagsExist(db, projectId, wanted);
  if (requestedPrimary != null && !wanted.includes(requestedPrimary)) throw badRequest("The primary tag must be one of the project's tags");
  const keep = new Set(wanted);
  for (const id of before.tag_ids) if (!keep.has(id)) await db`DELETE FROM project_tag_links WHERE project_id = ${projectId} AND tag_id = ${id}`;
  for (const id of wanted) if (!before.tag_ids.includes(id)) await linkTag(db, projectId, id);
  const ordered = (await snapshot(db, projectId)).tag_ids;
  const current = before.primary_tag_id !== null && ordered.includes(before.primary_tag_id) ? before.primary_tag_id : null;
  const primary = ordered.length === 0 ? null : (requestedPrimary ?? current ?? ordered[0]!);
  await db`UPDATE projects SET primary_tag_id = ${primary} WHERE id = ${projectId}`;
  const after = await snapshot(db, projectId);
  if (JSON.stringify(before.tag_ids) === JSON.stringify(after.tag_ids) && before.primary_tag_id === after.primary_tag_id) return;
  // Merge the names of tags removed now, so the log can still name them.
  after.tags = [...after.tags, ...before.tags.filter((t) => !after.tag_ids.includes(t.id))];
  await writeAudit(db, user.id, randomUUID(), "project_tags_updated", "project_tags", projectId, before, after);
}

async function editableProject(db: DB, user: UserRow, projectId: number): Promise<void> {
  await requireProjectRole(db, user, projectId, "admin");
  await rejectPersonalProject(db, projectId);
  await db`SELECT id FROM projects WHERE id = ${projectId} FOR UPDATE`;
}

/** PUT /api/projects/:id/tags: replaces the project's tags and optionally picks its primary tag. */
export async function setProjectTags(db: DB, user: UserRow, projectId: number, input: unknown): Promise<{ tagIds: number[]; primaryTagId: number | null }> {
  const data = projectTagSetSchema.parse(input);
  return transaction(db, async (tx) => {
    await editableProject(tx, user, projectId);
    await applyTags(tx, user, projectId, data.tagIds, data.primaryTagId);
    const { tag_ids, primary_tag_id } = await snapshot(tx, projectId);
    return { tagIds: tag_ids, primaryTagId: primary_tag_id };
  });
}

/** POST /api/projects/:id/tags: adds one tag (nothing changes when it is already there). */
export async function addProjectTag(db: DB, user: UserRow, projectId: number, input: unknown): Promise<{ tagIds: number[]; primaryTagId: number | null }> {
  const { tagId } = projectTagAddSchema.parse(input);
  return transaction(db, async (tx) => {
    await editableProject(tx, user, projectId);
    const { tag_ids } = await snapshot(tx, projectId);
    await applyTags(tx, user, projectId, [...tag_ids, tagId], undefined);
    const { tag_ids: tagIds, primary_tag_id } = await snapshot(tx, projectId);
    return { tagIds, primaryTagId: primary_tag_id };
  });
}
