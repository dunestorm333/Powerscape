import type { ProjectStatus } from "@powerscape/shared";

/** The statuses the roadmap can filter by, in order (archived projects aren't on it). */
export const ROADMAP_STATUSES = ["planning", "active", "completed"] as const satisfies readonly ProjectStatus[];

/**
 * The roadmap's filter selections: project tags, members and statuses, and whether
 * the chains between projects are hidden. Hiding chains hides no project, so it isn't a filter
 * that Clear filters resets.
 */
export interface RoadmapFilterState {
  tagIds: readonly number[];
  memberIds: readonly number[];
  /** Absent in selections saved before the Status filter: none picked. */
  statuses?: readonly ProjectStatus[];
  hideChains?: boolean;
}

export const NO_ROADMAP_FILTERS: RoadmapFilterState = { tagIds: [], memberIds: [] };

/** The part of a roadmap project the filters look at. */
export interface RoadmapFilterable {
  tagIds: readonly number[];
  ownerId: number;
  status?: ProjectStatus;
}

export function hasRoadmapFilters(f: RoadmapFilterState): boolean {
  return f.tagIds.length > 0 || f.memberIds.length > 0 || (f.statuses?.length ?? 0) > 0;
}

/**
 * Same matching as the Kanban filters: any selected tag within Project tags, any selected member
 * (the owner or a project member) within Members, any selected status within Status, and every
 * section that has a selection must match.
 * `memberIds` are the project's members; the owner always counts.
 */
export function matchesRoadmapFilters(project: RoadmapFilterable, f: RoadmapFilterState, memberIds: readonly number[] = []): boolean {
  const tagOk = f.tagIds.length === 0 || project.tagIds.some((t) => f.tagIds.includes(t));
  const memberOk = f.memberIds.length === 0 || f.memberIds.includes(project.ownerId) || memberIds.some((m) => f.memberIds.includes(m));
  const statuses = f.statuses ?? [];
  const statusOk = statuses.length === 0 || (project.status !== undefined && statuses.includes(project.status));
  return tagOk && memberOk && statusOk;
}
