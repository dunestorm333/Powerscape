import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import { requireUser } from "../middleware/auth.js";
import { getTeamBoard } from "../services/teamBoardService.js";
import { requireWorkspace } from "../services/workspaceService.js";

/** Each workspace's shared Team board: the current workspace's, or the one `?workspaceId=` names. */
export function teamBoardRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get<{ Querystring: { workspaceId?: string } }>("/api/team-board", async (req) => {
    const user = requireUser(req);
    return getTeamBoard(db, user, await requireWorkspace(db, user, req.query.workspaceId));
  });
}
