import type { FastifyInstance } from "fastify";
import type { DB } from "../db/sqlite.js";
import { requireUser } from "../middleware/auth.js";
import { search, teamOverview } from "../services/overviewService.js";

/** Phase 4 — see docs/superpowers/plans/2026-10-30-phase-4.md for the contract. */
export function overviewRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get("/api/overview/team", async (req) => teamOverview(db, requireUser(req)));

  app.get<{ Querystring: { q?: string; scope?: string } }>("/api/search", async (req) =>
    search(
      db,
      requireUser(req),
      typeof req.query.q === "string" ? req.query.q : "",
      req.query.scope === "roadmap" || req.query.scope === "board" ? req.query.scope : undefined,
    ),
  );
}
