import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import { requireUser } from "../middleware/auth.js";
import { getWorkspaceSettings, updateWorkspaceSettings } from "../services/workspaceSettingsService.js";

export function workspaceRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get("/api/workspace/settings", async (req) => {
    requireUser(req);
    return getWorkspaceSettings(db);
  });

  app.patch("/api/workspace/settings", async (req) => updateWorkspaceSettings(db, requireUser(req), req.body));
}
