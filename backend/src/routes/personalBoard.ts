import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import { getPersonalProject, moveToBoard, moveToRoadmap } from "../services/personalBoardService.js";

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

/** The signed-in user's personal board: a hidden project; see docs/superpowers/plans/2026-10-30-phase-4.md. */
export function personalBoardRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  type Params = { Params: { id: string } };

  app.get("/api/personal-project", async (req) => getPersonalProject(db, requireUser(req)));

  app.post<Params>("/api/tasks/:id/move-to-board", async (req) =>
    moveToBoard(db, requireUser(req), parseId(req.params.id), req.body ?? {}),
  );

  app.post<Params>("/api/tasks/:id/move-to-roadmap", async (req) =>
    moveToRoadmap(db, requireUser(req), parseId(req.params.id), req.body),
  );
}
