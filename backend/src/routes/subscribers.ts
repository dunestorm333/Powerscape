import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import {
  listProjectSubscribers,
  listTaskSubscribers,
  removeProjectSubscriber,
  removeTaskSubscriber,
  setProjectSubscriber,
  setTaskSubscriber,
} from "../services/subscriberService.js";

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

/** Project and task subscribers. */
export function subscriberRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get<{ Params: { id: string } }>("/api/projects/:id/subscribers", async (req) =>
    listProjectSubscribers(db, requireUser(req), parseId(req.params.id)),
  );

  app.post<{ Params: { id: string } }>("/api/projects/:id/subscribers", async (req, reply) => {
    const result = await setProjectSubscriber(db, requireUser(req), parseId(req.params.id), req.body);
    if (result.batchId) reply.code(201);
    return result;
  });

  app.delete<{ Params: { id: string; userId: string } }>("/api/projects/:id/subscribers/:userId", async (req) =>
    removeProjectSubscriber(db, requireUser(req), parseId(req.params.id), parseId(req.params.userId)),
  );

  app.get<{ Params: { taskId: string } }>("/api/tasks/:taskId/subscribers", async (req) =>
    listTaskSubscribers(db, requireUser(req), parseId(req.params.taskId)),
  );

  app.post<{ Params: { taskId: string } }>("/api/tasks/:taskId/subscribers", async (req, reply) => {
    const result = await setTaskSubscriber(db, requireUser(req), parseId(req.params.taskId), req.body);
    if (result.batchId) reply.code(201);
    return result;
  });

  app.delete<{ Params: { taskId: string; userId: string } }>("/api/tasks/:taskId/subscribers/:userId", async (req) =>
    removeTaskSubscriber(db, requireUser(req), parseId(req.params.taskId), parseId(req.params.userId)),
  );
}
