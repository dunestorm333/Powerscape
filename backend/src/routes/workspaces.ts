import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import {
  workspaceCreateSchema,
  workspaceMemberAddSchema,
  workspaceMemberUpdateSchema,
  workspaceUpdateSchema,
} from "@powerscape/shared";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import {
  addMember,
  createWorkspace,
  deleteWorkspace,
  listMembers,
  listWorkspaces,
  removeMember,
  renameWorkspace,
  updateMemberRole,
} from "../services/workspaceService.js";

function parseId(value: string, what: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest(`Invalid ${what}`);
  return id;
}

export function workspaceManagementRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get("/api/workspaces", async (req) => ({ workspaces: await listWorkspaces(db, requireUser(req)) }));

  app.post("/api/workspaces", async (req, reply) => {
    const workspace = await createWorkspace(db, requireUser(req), workspaceCreateSchema.parse(req.body).name);
    reply.code(201);
    return workspace;
  });

  app.patch<{ Params: { id: string } }>("/api/workspaces/:id", async (req) => {
    const id = parseId(req.params.id, "workspace id");
    return renameWorkspace(db, requireUser(req), id, workspaceUpdateSchema.parse(req.body).name);
  });

  app.delete<{ Params: { id: string } }>("/api/workspaces/:id", async (req, reply) => {
    await deleteWorkspace(db, requireUser(req), parseId(req.params.id, "workspace id"));
    reply.code(204);
  });

  app.get<{ Params: { id: string } }>("/api/workspaces/:id/members", async (req) => {
    const id = parseId(req.params.id, "workspace id");
    return listMembers(db, requireUser(req), id);
  });

  app.post<{ Params: { id: string } }>("/api/workspaces/:id/members", async (req, reply) => {
    const id = parseId(req.params.id, "workspace id");
    const member = workspaceMemberAddSchema.parse(req.body);
    reply.code(201);
    return addMember(db, requireUser(req), id, member.userId, member.role);
  });

  app.patch<{ Params: { id: string; userId: string } }>("/api/workspaces/:id/members/:userId", async (req) => {
    const id = parseId(req.params.id, "workspace id");
    const userId = parseId(req.params.userId, "user id");
    return updateMemberRole(db, requireUser(req), id, userId, workspaceMemberUpdateSchema.parse(req.body).role);
  });

  app.delete<{ Params: { id: string; userId: string } }>("/api/workspaces/:id/members/:userId", async (req, reply) => {
    const id = parseId(req.params.id, "workspace id");
    const userId = parseId(req.params.userId, "user id");
    await removeMember(db, requireUser(req), id, userId);
    reply.code(204);
  });
}
