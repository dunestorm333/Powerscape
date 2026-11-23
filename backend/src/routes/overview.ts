import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import { requireUser } from "../middleware/auth.js";
import { resolveWorkspace } from "../services/workspaceService.js";
import { TASK_PRIORITIES, type SearchKind, type TaskPriority } from "@powerscape/shared";
import { badRequest } from "../errors.js";
import { search, tasksWithTag, teamOverview } from "../services/overviewService.js";

const KINDS: readonly string[] = ["tasks", "members", "tags", "projects", "phases"];

/** A comma list of positive integer ids, the way the search bar sends its filter chips. */
const idList = (v: string | undefined) => (v && v !== "" ? v.split(",").map(Number) : []);

/** Team overview. */
export function overviewRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get<{ Querystring: { workspaceId?: string } }>("/api/overview/team", async (req) => {
    const user = requireUser(req);
    return teamOverview(db, user, await resolveWorkspace(db, user, req.query.workspaceId));
  });

  app.get<{ Querystring: { q?: string; scope?: string; owners?: string; kinds?: string; tags?: string; projects?: string; phases?: string; completion?: string; priorities?: string; workspaceId?: string } }>("/api/search", async (req) => {
    const user = requireUser(req);
    return search(
      db,
      user,
      await resolveWorkspace(db, user, req.query.workspaceId),
      typeof req.query.q === "string" ? req.query.q : "",
      req.query.scope === "all" || req.query.scope === "roadmap" || req.query.scope === "board" || req.query.scope === "backlog" || req.query.scope === "team-board" ? req.query.scope : undefined,
      idList(req.query.owners),
      typeof req.query.kinds === "string" ? req.query.kinds.split(",").filter((k): k is SearchKind => KINDS.includes(k)) : undefined,
      {
        tags: idList(req.query.tags),
        projects: idList(req.query.projects),
        phases: idList(req.query.phases),
        completion: req.query.completion === "open" || req.query.completion === "complete" ? req.query.completion : undefined,
        priorities: typeof req.query.priorities === "string" ? req.query.priorities.split(",").filter((p): p is TaskPriority => (TASK_PRIORITIES as readonly string[]).includes(p)) : [],
      },
    );
  });

  app.get<{ Params: { id: string } }>("/api/tags/:id/tasks", async (req) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
    return tasksWithTag(db, requireUser(req), id);
  });
}
