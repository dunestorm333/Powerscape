import type {
  DateChange,
  ProjectChangeDTO,
  ProjectId,
  ScheduleDependency,
  ScheduledProject,
  ShiftResult,
} from "@powerscape/shared";
import { nowISO, type DB } from "../db/postgres.js";
import { conflict } from "../errors.js";
import { writeAudit } from "./auditService.js";
import type { ProjectRow } from "./projectService.js";

/**
 * Shared pieces of a project move, used by the roadmap's move service and by the Schedule
 * dialog (which can set the project's dates together with its phases in one batch).
 */

/** The whole graph, regardless of who can see it: the server is the source of truth. */
export async function loadSchedule(db: DB): Promise<{ projects: Map<ProjectId, ScheduledProject>; dependencies: ScheduleDependency[] }> {
  const rows = await db<Pick<ProjectRow, "id" | "start_date" | "predicted_end_date" | "is_pinned" | "status">[]>`
    SELECT id, start_date, predicted_end_date, is_pinned, status FROM projects WHERE personal_owner_id IS NULL`;
  const projects = new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        startDate: r.start_date,
        endDate: r.predicted_end_date,
        // Finished or archived work is history; treat it as fixed.
        isPinned: r.is_pinned || r.status === "completed" || r.status === "archived",
      },
    ]),
  );
  const dependencies = (await db<{ source_project_id: number; target_project_id: number; dependency_type: ScheduleDependency["type"]; lag_days: number }[]>`
    SELECT * FROM dependencies`).map((d) => ({
    sourceProjectId: d.source_project_id,
    targetProjectId: d.target_project_id,
    type: d.dependency_type,
    lagDays: d.lag_days,
  }));
  return { projects, dependencies };
}

export function toChangeList(changes: Map<ProjectId, DateChange>): ProjectChangeDTO[] {
  return [...changes].map(([projectId, change]) => ({ projectId, ...change }));
}

export async function applyDateChanges(db: DB, userId: number, batchId: string, changes: ProjectChangeDTO[]): Promise<void> {
  for (const c of changes) {
    await db`UPDATE projects SET start_date = ${c.newStart}, predicted_end_date = ${c.newEnd}, updated_at = ${nowISO()} WHERE id = ${c.projectId}`;
    await writeAudit(
      db,
      userId,
      batchId,
      "project_moved",
      "project",
      c.projectId,
      { startDate: c.oldStart, predictedEndDate: c.oldEnd },
      { startDate: c.newStart, predictedEndDate: c.newEnd },
    );
  }
}

export function conflictError(result: ShiftResult) {
  return conflict("This change would move a pinned or completed project. Unpin it or adjust the dates first.", {
    conflicts: result.conflicts,
  });
}
