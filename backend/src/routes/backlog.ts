import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import { createBacklogTask, getBacklog, moveToBacklog, reorderBacklog } from "../services/backlogService.js";

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

/** Phase 6.4: the one workspace-wide shared backlog. */
export function backlogRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get("/api/backlog", async (req) => getBacklog(db, requireUser(req)));

  app.post("/api/backlog/tasks", async (req, reply) => {
    const result = await createBacklogTask(db, requireUser(req), req.body);
    reply.code(201);
    return result;
  });

  app.post("/api/backlog/reorder", async (req) => reorderBacklog(db, requireUser(req), req.body));

  app.post<{ Params: { id: string } }>("/api/tasks/:id/move-to-backlog", async (req) =>
    moveToBacklog(db, requireUser(req), parseId(req.params.id), req.body ?? {}),
  );
}
