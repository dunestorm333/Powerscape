import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import { requireUser } from "../middleware/auth.js";
import { listViewFilters, saveViewFilters } from "../services/viewFiltersService.js";

/** The signed-in user's filter selections, remembered per view. */
export function viewFilterRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get("/api/me/filters", async (req) => listViewFilters(db, requireUser(req)));

  app.put<{ Params: { key: string } }>("/api/me/filters/:key", async (req) => ({
    filters: await saveViewFilters(db, requireUser(req), req.params.key, req.body),
  }));
}
