import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import { requireUser } from "../middleware/auth.js";
import type { SearchKind } from "@powerscape/shared";
import { badRequest } from "../errors.js";
import { search, tasksWithTag, teamOverview } from "../services/overviewService.js";

const KINDS: readonly string[] = ["tasks", "members", "tags", "projects", "phases"];

/** A comma list of positive integer ids, the way the search bar sends its filter chips. */
const idList = (v: string | undefined) => (v && v !== "" ? v.split(",").map(Number) : []);

/** Phase 4 — see docs/superpowers/plans/2026-10-30-phase-4.md for the contract. */
export function overviewRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get("/api/overview/team", async (req) => teamOverview(db, requireUser(req)));

  app.get<{ Querystring: { q?: string; scope?: string; owners?: string; kinds?: string; tags?: string; projects?: string; phases?: string } }>("/api/search", async (req) =>
    search(
      db,
      requireUser(req),
      typeof req.query.q === "string" ? req.query.q : "",
      req.query.scope === "all" || req.query.scope === "roadmap" || req.query.scope === "board" || req.query.scope === "backlog" ? req.query.scope : undefined,
      idList(req.query.owners),
      typeof req.query.kinds === "string" ? req.query.kinds.split(",").filter((k): k is SearchKind => KINDS.includes(k)) : undefined,
      { tags: idList(req.query.tags), projects: idList(req.query.projects), phases: idList(req.query.phases) },
    ),
  );

  app.get<{ Params: { id: string } }>("/api/tags/:id/tasks", async (req) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
    return tasksWithTag(db, requireUser(req), id);
  });
}
