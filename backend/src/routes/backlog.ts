import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import { createBacklogTask, getBacklog, moveToBacklog, reorderBacklog } from "../services/backlogService.js";
import { requireWorkspace } from "../services/workspaceService.js";

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

type WorkspaceQuery = { Querystring: { workspaceId?: string } };

/** Each workspace's shared backlog: the current workspace's, or the one `?workspaceId=` names. */
export function backlogRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get<WorkspaceQuery>("/api/backlog", async (req) => {
    const user = requireUser(req);
    return getBacklog(db, user, await requireWorkspace(db, user, req.query.workspaceId));
  });

  app.post<WorkspaceQuery>("/api/backlog/tasks", async (req, reply) => {
    const user = requireUser(req);
    const result = await createBacklogTask(db, user, await requireWorkspace(db, user, req.query.workspaceId), req.body);
    reply.code(201);
    return result;
  });

  app.post<WorkspaceQuery>("/api/backlog/reorder", async (req) => {
    const user = requireUser(req);
    return reorderBacklog(db, user, await requireWorkspace(db, user, req.query.workspaceId), req.body);
  });

  /** A My board task lands in the current workspace's backlog (or `?workspaceId=`); others in their own. */
  app.post<{ Params: { id: string }; Querystring: { workspaceId?: string } }>("/api/tasks/:id/move-to-backlog", async (req) => {
    const user = requireUser(req);
    return moveToBacklog(db, user, parseId(req.params.id), await requireWorkspace(db, user, req.query.workspaceId), req.body ?? {});
  });
}
