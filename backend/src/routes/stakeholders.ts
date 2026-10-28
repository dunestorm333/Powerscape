import type { FastifyInstance } from "fastify";
import type { DB } from "../db/sqlite.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import {
  listProjectStakeholders,
  listTaskStakeholders,
  removeProjectStakeholder,
  removeTaskStakeholder,
  setProjectStakeholder,
  setTaskStakeholder,
} from "../services/stakeholderService.js";

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

/** Spec §6.1 STAKEHOLDERS. */
export function stakeholderRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get<{ Params: { id: string } }>("/api/projects/:id/stakeholders", async (req) =>
    listProjectStakeholders(db, requireUser(req), parseId(req.params.id)),
  );

  app.post<{ Params: { id: string } }>("/api/projects/:id/stakeholders", async (req, reply) => {
    const result = setProjectStakeholder(db, requireUser(req), parseId(req.params.id), req.body);
    if (result.batchId) reply.code(201);
    return result;
  });

  app.delete<{ Params: { id: string; userId: string } }>("/api/projects/:id/stakeholders/:userId", async (req) =>
    removeProjectStakeholder(db, requireUser(req), parseId(req.params.id), parseId(req.params.userId)),
  );

  app.get<{ Params: { taskId: string } }>("/api/tasks/:taskId/stakeholders", async (req) =>
    listTaskStakeholders(db, requireUser(req), parseId(req.params.taskId)),
  );

  app.post<{ Params: { taskId: string } }>("/api/tasks/:taskId/stakeholders", async (req, reply) => {
    const result = setTaskStakeholder(db, requireUser(req), parseId(req.params.taskId), req.body);
    if (result.batchId) reply.code(201);
    return result;
  });

  app.delete<{ Params: { taskId: string; userId: string } }>("/api/tasks/:taskId/stakeholders/:userId", async (req) =>
    removeTaskStakeholder(db, requireUser(req), parseId(req.params.taskId), parseId(req.params.userId)),
  );
}
