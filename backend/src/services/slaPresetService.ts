import { QUADRANTS, slaPresetsUpdateSchema, type Quadrant, type QuadrantSlaDTO } from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";
import { requireSystemAdmin } from "./accessService.js";
import type { UserRow } from "./authService.js";

interface QuadrantSlaRow {
  quadrant: Quadrant;
  target_working_days: number;
  updated_by: number | null;
  updated_at: string;
}

/** The SLA target per quadrant (spec §2.6), in matrix order. Readable by every signed-in user. */
export function listSlaPresets(db: DB): QuadrantSlaDTO[] {
  const rows = new Map(
    (db.prepare("SELECT * FROM quadrant_slas").all() as QuadrantSlaRow[]).map((r) => [r.quadrant, r]),
  );
  return QUADRANTS.filter((q) => rows.has(q)).map((q) => {
    const r = rows.get(q)!;
    return { quadrant: q, targetWorkingDays: r.target_working_days, updatedBy: r.updated_by, updatedAt: r.updated_at };
  });
}

/**
 * System admins only. A change applies to tasks classified afterwards: tasks keep the SLA length
 * (`sla_days`) and due date they were given, so nothing else is rewritten here.
 */
export function updateSlaPresets(db: DB, user: UserRow, input: unknown): QuadrantSlaDTO[] {
  requireSystemAdmin(user);
  const data = slaPresetsUpdateSchema.parse(input);
  db.transaction(() => {
    const update = db.prepare(
      "UPDATE quadrant_slas SET target_working_days = ?, updated_by = ?, updated_at = ? WHERE quadrant = ? AND target_working_days <> ?",
    );
    const now = nowISO();
    for (const [quadrant, days] of Object.entries(data) as [Quadrant, number][]) {
      update.run(days, user.id, now, quadrant, days);
    }
  })();
  return listSlaPresets(db);
}
