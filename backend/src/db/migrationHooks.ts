import { defaultCalendar, defaultPhaseDates } from "@powerscape/shared";
import type { DB } from "./sqlite.js";

/** Steps that need more than SQL, run in the migration's transaction right after its file. */
export const MIGRATION_HOOKS: Record<string, (db: DB) => void> = {
  "015_reminders_stacks.sql": giveEmptyPhasesDefaultDates,
};

/**
 * Phases that had no tasks have no end date yet. The first phase of a project (General) spans the
 * project's dates; every later one starts the working day after the previous phase ends and lasts
 * 10 working days. Personal-board phases stay undated.
 */
export function giveEmptyPhasesDefaultDates(db: DB): void {
  const projects = db
    .prepare("SELECT id, start_date, predicted_end_date FROM projects WHERE personal_owner_id IS NULL ORDER BY id")
    .all() as { id: number; start_date: string; predicted_end_date: string }[];
  const phasesOf = db.prepare(
    "SELECT id, start_date, end_date, order_index FROM project_phases WHERE project_id = ? ORDER BY order_index, id",
  );
  const set = db.prepare("UPDATE project_phases SET start_date = ?, end_date = ? WHERE id = ?");
  for (const project of projects) {
    let previousEnd: string | null = null;
    for (const phase of phasesOf.all(project.id) as { id: number; start_date: string; end_date: string | null }[]) {
      if (phase.end_date === null) {
        if (previousEnd === null) {
          set.run(project.start_date, project.predicted_end_date, phase.id);
          phase.end_date = project.predicted_end_date;
        } else {
          const dates = defaultPhaseDates(previousEnd, defaultCalendar);
          set.run(dates.startDate, dates.endDate, phase.id);
          phase.end_date = dates.endDate;
        }
      }
      previousEnd = phase.end_date;
    }
  }
}
