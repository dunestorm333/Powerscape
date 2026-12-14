import type { FastifyInstance } from "fastify";
import { DASHBOARD_SCOPES, type DashboardScope } from "@powerscape/shared";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import { dashboard } from "../services/dashboardService.js";
import { resolveWorkspace } from "../services/workspaceService.js";

/** The Home dashboard. */
export function dashboardRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get<{ Querystring: { scope?: string; workspaceId?: string } }>("/api/dashboard", async (req) => {
    const user = requireUser(req);
    const scope = req.query.scope ?? "mine";
    if (!(DASHBOARD_SCOPES as readonly string[]).includes(scope)) throw badRequest("Invalid scope");
    return dashboard(db, user, await resolveWorkspace(db, user, req.query.workspaceId), scope as DashboardScope);
  });
}
