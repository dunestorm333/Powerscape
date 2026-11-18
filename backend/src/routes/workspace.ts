import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import { workspaceSwitchSchema } from "@powerscape/shared";
import { requireUser } from "../middleware/auth.js";
import { notFound } from "../errors.js";
import { currentWorkspaceId, setCurrentWorkspace } from "../services/workspaceService.js";
import { getWorkspaceSettings, updateWorkspaceSettings } from "../services/workspaceSettingsService.js";

export function workspaceRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  /** Settings > General reads the current workspace's calendar and zone. */
  app.get("/api/workspace/settings", async (req) => {
    const user = requireUser(req);
    const workspaceId = await currentWorkspaceId(db, user);
    if (workspaceId === null) throw notFound("Workspace not found");
    return getWorkspaceSettings(db, workspaceId);
  });

  app.patch("/api/workspace/settings", async (req) => {
    const user = requireUser(req);
    const workspaceId = await currentWorkspaceId(db, user);
    if (workspaceId === null) throw notFound("Workspace not found");
    return updateWorkspaceSettings(db, user, workspaceId, req.body);
  });

  /** Remembers which workspace the user is working in. */
  app.put("/api/me/workspace", async (req) => {
    const user = requireUser(req);
    const { workspaceId } = workspaceSwitchSchema.parse(req.body);
    return { currentWorkspaceId: await setCurrentWorkspace(db, user, workspaceId) };
  });
}
