import type { FastifyInstance } from "fastify";
import { memberAddSchema, type ProjectDetailDTO } from "@powerscape/shared";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import { requireProjectRole } from "../services/accessService.js";
import { listAudit } from "../services/auditService.js";
import { addDependency, moveProject, previewProjectMove, removeDependency, undoBatch } from "../services/moveService.js";
import {
  addMember,
  createProject,
  getProjectRow,
  listMembers,
  listProjectDependencies,
  listProjects,
  removeMember,
  toProjectDTO,
  updateProject,
} from "../services/projectService.js";

type IdParams = { Params: { id: string } };

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

export function projectRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get<{ Querystring: { includeArchived?: string } }>("/api/projects", async (req) =>
    listProjects(db, requireUser(req), req.query.includeArchived === "1"),
  );

  app.post("/api/projects", async (req, reply) => {
    const project = await createProject(db, requireUser(req), req.body as never);
    reply.code(201);
    return project;
  });

  app.get<IdParams>("/api/projects/:id", async (req): Promise<ProjectDetailDTO> => {
    const user = requireUser(req);
    const id = parseId(req.params.id);
    const role = await requireProjectRole(db, user, id, "viewer");
    return {
      project: toProjectDTO(await getProjectRow(db, id), role),
      dependencies: await listProjectDependencies(db, id),
      members: await listMembers(db, id),
    };
  });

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

  app.get<IdParams>("/api/projects/:id/members", async (req) => {
    const id = parseId(req.params.id);
    await requireProjectRole(db, requireUser(req), id, "viewer");
    return listMembers(db, id);
  });

  app.post<IdParams>("/api/projects/:id/members", async (req) => {
    const { userId, role } = memberAddSchema.parse(req.body);
    return addMember(db, requireUser(req), parseId(req.params.id), userId, role);
  });

  app.delete<{ Params: { id: string; userId: string } }>("/api/projects/:id/members/:userId", async (req) =>
    removeMember(db, requireUser(req), parseId(req.params.id), parseId(req.params.userId)),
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
