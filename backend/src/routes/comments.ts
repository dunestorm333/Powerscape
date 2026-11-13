import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { COMMENT_PAGE_SIZE } from "@powerscape/shared";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import {
  addComment,
  deleteComment,
  editComment,
  listComments,
  markCommentsRead,
  mentionCandidates,
  referenceCandidates,
} from "../services/commentService.js";

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

/** `before` is a previous page's `nextBefore` (a comment id). */
const pageQuerySchema = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(COMMENT_PAGE_SIZE),
});

/** Task comments, mentions and references (Phases 6.17 and 6.18). Access matches reading the task. */
export function commentRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get<{ Params: { id: string } }>("/api/tasks/:id/comments", async (req) => {
    const { before, limit } = pageQuerySchema.parse(req.query);
    return listComments(db, requireUser(req), parseId(req.params.id), { before, limit });
  });

  app.post<{ Params: { id: string } }>("/api/tasks/:id/comments", async (req, reply) => {
    const result = await addComment(db, requireUser(req), parseId(req.params.id), req.body);
    reply.code(201);
    return result;
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id/comments/mention-candidates", async (req) =>
    mentionCandidates(db, requireUser(req), parseId(req.params.id)),
  );

  app.get<{ Params: { id: string } }>("/api/tasks/:id/reference-candidates", async (req) =>
    referenceCandidates(db, requireUser(req), parseId(req.params.id)),
  );

  app.post<{ Params: { id: string } }>("/api/tasks/:id/comments/read", async (req) =>
    markCommentsRead(db, requireUser(req), parseId(req.params.id)),
  );

  app.patch<{ Params: { id: string } }>("/api/comments/:id", async (req) =>
    editComment(db, requireUser(req), parseId(req.params.id), req.body),
  );

  app.delete<{ Params: { id: string } }>("/api/comments/:id", async (req) => deleteComment(db, requireUser(req), parseId(req.params.id)));
}
