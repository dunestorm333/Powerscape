/** Creates the "Default" workspace's tags, and tags tasks with them (or with personal tags on My board). */
import { createProjectTag } from "../../../src/services/projectTagService.js";
import { createTag, setTaskTags } from "../../../src/services/tagService.js";
import type { UserRow } from "../../../src/services/authService.js";
import type { SeedContext } from "../context.js";
import { extraTags, PROJECT_TAGS, TAGS, type TagKey } from "../data/tags.js";
import { chance, pick } from "../random.js";

export type TagTask = (actor: UserRow, taskId: number, tags: readonly TagKey[], extra?: readonly TagKey[], personal?: boolean) => Promise<void>;

export interface SeededTags {
  /** Project tag ids by name. */
  projectTagIds: Map<string, number>;
  tagTask: TagTask;
}

export async function seedTags({ sql, admin, defaultWorkspace }: SeedContext): Promise<SeededTags> {
  const projectTagIds = new Map<string, number>();
  for (const tag of PROJECT_TAGS) projectTagIds.set(tag.name, (await createProjectTag(sql, admin, defaultWorkspace, tag)).id);
  const tagIds = new Map<TagKey, number>();
  for (const tag of TAGS) tagIds.set(tag.key, (await createTag(sql, admin, defaultWorkspace, { name: tag.name, color: tag.color })).id);

  /** Each person's personal tags for My board, made on first use with the workspace tag's name and colour. */
  const personalTagIds = new Map<string, number>();
  async function personalTag(owner: UserRow, key: TagKey): Promise<number | undefined> {
    const id = `${owner.id}:${key}`;
    const tag = TAGS.find((t) => t.key === key);
    if (!tag) return undefined;
    if (!personalTagIds.has(id)) {
      personalTagIds.set(id, (await createTag(sql, owner, null, { name: tag.name, color: tag.color, scope: "personal" })).id);
    }
    return personalTagIds.get(id);
  }

  /**
   * Attaches a phase's tags plus anything the task asks for, with one extra tag now and then. On
   * My board (`personal`) the tags are the actor's personal ones.
   */
  async function tagTask(actor: UserRow, taskId: number, tags: readonly TagKey[], extra: readonly TagKey[] = [], personal = false): Promise<void> {
    const keys = new Set<TagKey>([...tags, ...extra]);
    if (extra.length === 0 && chance(0.2)) keys.add(pick(extraTags));
    const ids: number[] = [];
    for (const key of keys) {
      const id = personal ? await personalTag(actor, key) : tagIds.get(key);
      if (id !== undefined) ids.push(id);
    }
    if (ids.length > 0) await setTaskTags(sql, actor, taskId, { tagIds: ids });
  }

  return { projectTagIds, tagTask };
}
