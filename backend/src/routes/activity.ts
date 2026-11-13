import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { activityRangeBound } from "@powerscape/shared";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import { projectActivity, taskActivity } from "../services/activityService.js";

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

/** `before` is the opaque cursor a previous page returned as `nextCursor`; `since`/`until` limit the dates. */
const activityQuerySchema = z.object({
  before: z.coerce.number().int().positive().optional(),
  includeTasks: z.enum(["0", "1", "true", "false"]).optional(),
  since: activityRangeBound.optional(),
  until: activityRangeBound.optional(),
});

type ActivityQuery = { Params: { id: string }; Querystring: Record<string, string | undefined> };

/** Activity logs (Phase 6.15): read-only history of a task or a project, newest first, paged. */
export function activityRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get<ActivityQuery>("/api/tasks/:id/activity", async (req) => {
    const { before, since, until } = activityQuerySchema.parse(req.query);
    return taskActivity(db, requireUser(req), parseId(req.params.id), { before, since, until });
  });

  app.get<ActivityQuery>("/api/projects/:id/activity", async (req) => {
    const { before, includeTasks, since, until } = activityQuerySchema.parse(req.query);
    return projectActivity(db, requireUser(req), parseId(req.params.id), {
      includeTasks: includeTasks === "1" || includeTasks === "true",
      before,
      since,
      until,
    });
  });
}
