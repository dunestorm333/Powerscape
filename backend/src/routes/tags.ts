import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import { createTag, deleteTag, listTags, setTaskTags, updateTag } from "../services/tagService.js";

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

export function tagRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get("/api/tags", async (req) => {
    requireUser(req);
    return listTags(db);
  });

  app.post("/api/tags", async (req, reply) => {
    const tag = await createTag(db, requireUser(req), req.body);
    reply.code(201);
    return tag;
  });

  app.patch<{ Params: { id: string } }>("/api/tags/:id", async (req) =>
    updateTag(db, requireUser(req), parseId(req.params.id), req.body),
  );

  app.delete<{ Params: { id: string } }>("/api/tags/:id", async (req, reply) => {
    await deleteTag(db, requireUser(req), parseId(req.params.id));
    reply.code(204);
  });

  app.put<{ Params: { id: string } }>("/api/tasks/:id/tags", async (req) =>
    setTaskTags(db, requireUser(req), parseId(req.params.id), req.body),
  );
}
