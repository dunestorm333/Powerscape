import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import { requireUser } from "../middleware/auth.js";
import { badRequest } from "../errors.js";
import { getTeamBoard, moveToTeamBoard } from "../services/teamBoardService.js";
import { requireWorkspace } from "../services/workspaceService.js";

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

/** Each workspace's shared Team board: the current workspace's, or the one `?workspaceId=` names. */
export function teamBoardRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get<{ Querystring: { workspaceId?: string } }>("/api/team-board", async (req) => {
    const user = requireUser(req);
    return getTeamBoard(db, user, await requireWorkspace(db, user, req.query.workspaceId));
  });

  /** A task lands on the current workspace's Team board (or the one `?workspaceId=` names). */
  app.post<{ Params: { id: string }; Querystring: { workspaceId?: string } }>("/api/tasks/:id/move-to-team-board", async (req) => {
    const user = requireUser(req);
    return moveToTeamBoard(db, user, parseId(req.params.id), await requireWorkspace(db, user, req.query.workspaceId), req.body ?? {});
  });
}
