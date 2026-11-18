import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import { resolveWorkspace } from "../services/workspaceService.js";
import {
  archiveTask,
  deleteArchivedProject,
  deleteArchivedTask,
  listArchive,
  restoreProject,
  restoreTask,
} from "../services/archiveService.js";

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

type IdParams = { Params: { id: string } };

/** The Archived page: archived projects and tasks, to restore or delete for good. */
export function archiveRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get<{ Querystring: { workspaceId?: string } }>("/api/archive", async (req) => {
    const user = requireUser(req);
    return listArchive(db, user, await resolveWorkspace(db, user, req.query.workspaceId));
  });

  app.post<IdParams>("/api/tasks/:id/archive", async (req) => archiveTask(db, requireUser(req), parseId(req.params.id)));
  app.post<IdParams>("/api/tasks/:id/restore", async (req) => restoreTask(db, requireUser(req), parseId(req.params.id)));
  app.delete<IdParams>("/api/tasks/:id/permanent", async (req, reply) => {
    await deleteArchivedTask(db, requireUser(req), parseId(req.params.id));
    reply.code(204);
  });

  app.post<IdParams>("/api/projects/:id/restore", async (req, reply) => {
    await restoreProject(db, requireUser(req), parseId(req.params.id));
    reply.code(204);
  });
  app.delete<IdParams>("/api/projects/:id/permanent", async (req, reply) => {
    await deleteArchivedProject(db, requireUser(req), parseId(req.params.id));
    reply.code(204);
  });
}
