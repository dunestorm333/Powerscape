import type { TagDTO } from "@powerscape/shared";

/** Colours offered when creating or recolouring a tag. */
export const TAG_SWATCHES = ["#6366f1", "#0ea5e9", "#10b981", "#84cc16", "#f59e0b", "#f97316", "#ef4444", "#ec4899", "#a855f7", "#64748b"] as const;

export const TAG_NAME_MAX = 40;

const norm = (s: string) => s.trim().toLowerCase();

/** Tags sorted by name, case-insensitively. */
export function sortTags<T extends Pick<TagDTO, "name">>(tags: readonly T[]): T[] {
  return [...tags].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

/** Tags whose name contains `query` (case-insensitive), sorted by name. An empty query keeps all. */
export function filterTags(tags: readonly TagDTO[], query: string): TagDTO[] {
  const q = norm(query);
  return sortTags(q ? tags.filter((t) => t.name.toLowerCase().includes(q)) : tags);
}

/** The trimmed name to offer as "Create tag", or null if it is empty, too long or already exists. */
export function creatableName(tags: readonly TagDTO[], query: string): string | null {
  const name = query.trim();
  if (!name || name.length > TAG_NAME_MAX) return null;
  return tags.some((t) => norm(t.name) === norm(name)) ? null : name;
}

/** The tags for `ids`, in name order; ids with no tag (deleted meanwhile) are dropped. */
export function resolveTags(ids: readonly number[], tags: readonly TagDTO[]): TagDTO[] {
  const wanted = new Set(ids);
  return sortTags(tags.filter((t) => wanted.has(t.id)));
}

/** `ids` with `id` added, or removed if present. */
export function toggleId(ids: readonly number[], id: number): number[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}
