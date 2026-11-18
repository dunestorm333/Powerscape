import type { FastifyInstance } from "fastify";
import { memberAddSchema, type ProjectDetailDTO } from "@powerscape/shared";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import { requireWorkspace, resolveWorkspace } from "../services/workspaceService.js";
import { requireProjectRole } from "../services/accessService.js";
import { listAudit } from "../services/auditService.js";
import { addDependency, moveProject, previewProjectMove, removeDependency, undoBatch } from "../services/moveService.js";
import {
  addMember,
  createProject,
  getProjectDetail,
  listProjectMembers,
  listProjects,
  removeMember,
  updateProject,
} from "../services/projectService.js";

type IdParams = { Params: { id: string } };

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

export function projectRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get<{ Querystring: { includeArchived?: string; workspaceId?: string } }>("/api/projects", async (req) => {
    const user = requireUser(req);
    return listProjects(db, user, req.query.includeArchived === "1", await resolveWorkspace(db, user, req.query.workspaceId));
  });

  app.post<{ Querystring: { workspaceId?: string } }>("/api/projects", async (req, reply) => {
    const user = requireUser(req);
    const explicit = req.query.workspaceId ? await requireWorkspace(db, user, req.query.workspaceId) : undefined;
    const project = await createProject(db, user, req.body as never, explicit);
    reply.code(201);
    return project;
  });

  app.get<IdParams>("/api/projects/:id", async (req): Promise<ProjectDetailDTO> =>
    getProjectDetail(db, requireUser(req), parseId(req.params.id)),
  );

  app.patch<IdParams>("/api/projects/:id", async (req) =>
    updateProject(db, requireUser(req), parseId(req.params.id), req.body),
  );

  // Archive rather than delete, so history and undo stay intact.
  app.delete<IdParams>("/api/projects/:id", async (req) =>
    updateProject(db, requireUser(req), parseId(req.params.id), { status: "archived" }),
  );

  app.post<IdParams>("/api/projects/:id/move/preview", async (req) =>
    previewProjectMove(db, requireUser(req), parseId(req.params.id), req.body),
  );

  app.post<IdParams>("/api/projects/:id/move", async (req) =>
    moveProject(db, requireUser(req), parseId(req.params.id), req.body),
  );

  // ---- Dependencies ----

  app.post<IdParams>("/api/projects/:id/dependencies", async (req, reply) => {
    const result = await addDependency(db, requireUser(req), parseId(req.params.id), req.body);
    reply.code(201);
    return result;
  });

  app.delete<{ Params: { id: string; depId: string } }>("/api/projects/:id/dependencies/:depId", async (req) => ({
    batchId: await removeDependency(db, requireUser(req), parseId(req.params.id), parseId(req.params.depId)),
  }));

  // ---- Members ----

  app.get<IdParams>("/api/projects/:id/members", async (req) =>
    listProjectMembers(db, requireUser(req), parseId(req.params.id)),
  );

  app.post<IdParams>("/api/projects/:id/members", async (req) => {
    const { userId, role, keepExisting } = memberAddSchema.parse(req.body);
    return addMember(db, requireUser(req), parseId(req.params.id), userId, role, keepExisting);
  });

  // ?reassignTo=<userId> hands the removed member's tasks in this project to another member first.
  app.delete<{ Params: { id: string; userId: string }; Querystring: { reassignTo?: string } }>("/api/projects/:id/members/:userId", async (req) =>
    removeMember(
      db,
      requireUser(req),
      parseId(req.params.id),
      parseId(req.params.userId),
      req.query.reassignTo === undefined ? undefined : parseId(req.query.reassignTo),
    ),
  );

  // ---- Audit / undo ----

  app.get<{ Querystring: { entityType?: string; entityId?: string } }>("/api/audit", async (req) => {
    const user = requireUser(req);
    if (req.query.entityType !== "project" || !req.query.entityId) {
      throw badRequest("entityType=project and entityId are required");
    }
    const id = parseId(req.query.entityId);
    await requireProjectRole(db, user, id, "viewer");
    return listAudit(db, "project", id);
  });

  app.post<{ Params: { batchId: string } }>("/api/audit/batches/:batchId/undo", async (req) =>
    undoBatch(db, requireUser(req), req.params.batchId),
  );
}
