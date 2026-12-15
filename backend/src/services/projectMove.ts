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
import { writeAudits } from "./auditService.js";
import type { ProjectRow } from "./projectService.js";

/**
 * Shared pieces of a project move, used by the roadmap's move service and by the Schedule
 * dialog (which can set the project's dates together with its phases in one batch).
 */

/** The whole graph, regardless of who can see it: the server is the source of truth. */
export async function loadSchedule(db: DB): Promise<{ projects: Map<ProjectId, ScheduledProject>; dependencies: ScheduleDependency[] }> {
  const rows = await db<Pick<ProjectRow, "id" | "start_date" | "predicted_end_date" | "actual_end_date" | "is_pinned" | "status">[]>`
    SELECT id, start_date, predicted_end_date, actual_end_date, is_pinned, status FROM projects WHERE personal_owner_id IS NULL`;
  const projects = new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        startDate: r.start_date,
        endDate: r.predicted_end_date,
        // Finished or archived work is history; treat it as fixed.
        isPinned: r.is_pinned || r.status === "completed" || r.status === "archived",
        // Dependents of finished work follow the day it really finished.
        completedOn: r.status === "completed" || r.status === "archived" ? r.actual_end_date : null,
        inProgress: r.status === "active",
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
  if (changes.length === 0) return;
  // One statement for every project (a move down a long chain changes hundreds); a project listed
  // twice keeps the last of its dates, as the row-by-row updates did.
  const last = new Map(changes.map((c) => [c.projectId, c]));
  const rows = [...last.values()];
  await db`
    UPDATE projects p
    SET start_date = v.start_date, predicted_end_date = v.end_date, updated_at = ${nowISO()}
    FROM unnest(${rows.map((c) => c.projectId)}::int[], ${rows.map((c) => c.newStart)}::date[], ${rows.map((c) => c.newEnd)}::date[])
      AS v(id, start_date, end_date)
    WHERE p.id = v.id`;
  await writeAudits(
    db,
    userId,
    batchId,
    changes.map((c) => ({
      action: "project_moved",
      entityType: "project",
      entityId: c.projectId,
      oldValues: { startDate: c.oldStart, predictedEndDate: c.oldEnd },
      newValues: { startDate: c.newStart, predictedEndDate: c.newEnd },
    })),
  );
}

export function conflictError(result: ShiftResult) {
  const waiting = result.conflicts.find((c) => c.waitsOn !== undefined);
  const message = waiting
    ? `This project waits on a project that is under way or completed, so it can't start before ${waiting.requiredStart}. Pick a later start date.`
    : "This change would move a pinned or completed project. Unpin it or adjust the dates first.";
  return conflict(message, {
    conflicts: result.conflicts,
  });
}
