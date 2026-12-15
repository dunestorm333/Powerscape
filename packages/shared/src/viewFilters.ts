import { z } from "zod";
import { TASK_PRIORITIES } from "./phases.js";
import { projectStatus } from "./schemas.js";

/**
 * Which view a saved filter selection belongs to: a project's focus view, a workspace's backlog,
 * Team Board or roadmap, or the user's own Personal Board.
 */
export const viewFilterKey = {
  project: (projectId: number) => `project:${projectId}`,
  backlog: (workspaceId: number) => `backlog:${workspaceId}`,
  teamBoard: (workspaceId: number) => `team:${workspaceId}`,
  roadmap: (workspaceId: number) => `roadmap:${workspaceId}`,
  myBoard: "board",
} as const;

export const VIEW_FILTER_KEY = /^(?:(?:project|backlog|team|roadmap):[1-9]\d{0,9}|board)$/;

const ids = z.array(z.number().int().positive()).max(500);

/** A Kanban view's filters: Completion, Tags, Members, Priority and (Team Board) Projects, and whether its chains are hidden. */
export const kanbanFiltersSchema = z
  .object({
    tagIds: ids,
    completion: z.enum(["all", "open", "done"]),
    memberIds: ids,
    priorities: z.array(z.enum(TASK_PRIORITIES)).max(TASK_PRIORITIES.length),
    /** Team Board only: the projects whose phases show (none picked: every project's). */
    projectIds: ids.optional(),
    /** Team Board only: projects' phases are hidden, leaving the board's own. */
    hideProjects: z.boolean().optional(),
    hideChains: z.boolean().optional(),
  })
  .strict();

/** The roadmap's filters: project tags, members and statuses, and whether the chains between projects are hidden. */
export const roadmapFiltersSchema = z
  .object({ tagIds: ids, memberIds: ids, statuses: z.array(projectStatus).max(4).optional(), hideChains: z.boolean().optional() })
  .strict();

/** The filters saved for one view; the roadmap's have their own shape. */
export function viewFiltersSchema(key: string) {
  return key.startsWith("roadmap:") ? roadmapFiltersSchema : kanbanFiltersSchema;
}

/** Every view's saved filters for the signed-in user, by view key. */
export type ViewFiltersDTO = Record<string, unknown>;
