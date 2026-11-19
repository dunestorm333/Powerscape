import { shiftDateTime, type ProjectChangeDTO, type WorkingCalendar } from "@powerscape/shared";
import { nowISO, type DB } from "../db/postgres.js";
import { writeAudit } from "./auditService.js";
import { writePhaseRow, writeTaskRow, type PhaseRow, type TaskRow } from "./phaseService.js";
import { projectCalendar } from "./workspaceSettingsService.js";

export interface CarryCount {
  shiftedPhases: number;
  shiftedTasks: number;
}

/** Working days a project move shifts its contents by: the move of its start date. Resizes shift nothing. */
function shiftDays(c: ProjectChangeDTO, cal: WorkingCalendar): number {
  return cal.workingDaysBetween(c.oldStart, c.newStart);
}

/** The date part of `value` moved by `days` working days; a timestamp keeps its time of day. */
function shifted(value: string, days: number, cal: WorkingCalendar): string {
  return cal.addWorkingDays(value.slice(0, 10), days) + value.slice(10);
}

/** What a set of project moves would carry along, without writing anything. */
export async function countCarried(db: DB, changes: readonly ProjectChangeDTO[]): Promise<CarryCount> {
  let shiftedPhases = 0;
  let shiftedTasks = 0;
  for (const c of changes) {
    const cal = await projectCalendar(db, c.projectId);
    if (shiftDays(c, cal) === 0) continue;
    const [counts] = await db<{ phases: number; tasks: number }[]>`
      SELECT (SELECT COUNT(*) FROM project_phases WHERE project_id = ${c.projectId}) AS phases,
             (SELECT COUNT(*) FROM tasks WHERE project_id = ${c.projectId} AND status <> 'done' AND reminder_at IS NOT NULL) AS tasks`;
    shiftedPhases += counts!.phases;
    shiftedTasks += counts!.tasks;
  }
  return { shiftedPhases, shiftedTasks };
}

/**
 * Moves each changed project's phases (start and end) and its open tasks' reminders by the same
 * working days as the project start, audited under the move's batch so one undo reverses
 * everything. Done tasks keep their reminders.
 */
export async function carryProjectContents(db: DB, userId: number, batchId: string, changes: readonly ProjectChangeDTO[]): Promise<CarryCount> {
  const count: CarryCount = { shiftedPhases: 0, shiftedTasks: 0 };
  for (const c of changes) {
    const cal = await projectCalendar(db, c.projectId);
    const days = shiftDays(c, cal);
    if (days === 0) continue;
    const now = nowISO();
    const phases = await db<PhaseRow[]>`SELECT * FROM project_phases WHERE project_id = ${c.projectId} ORDER BY id`;
    const tasks = await db<TaskRow[]>`
      SELECT * FROM tasks WHERE project_id = ${c.projectId} AND status <> 'done' AND reminder_at IS NOT NULL ORDER BY id`;
    for (const t of tasks) {
      const after: TaskRow = { ...t, reminder_at: shiftDateTime(t.reminder_at!, days, cal), updated_at: now };
      await writeTaskRow(db, after);
      await writeAudit(db, userId, batchId, "task_updated", "task", t.id, t, after);
    }
    // Unscheduled phases have no dates to carry.
    const dated = phases.filter((p) => p.start_date !== null);
    for (const p of dated) {
      const after: PhaseRow = {
        ...p,
        start_date: shifted(p.start_date!, days, cal),
        end_date: p.end_date === null ? null : shifted(p.end_date, days, cal),
        updated_at: now,
      };
      await writePhaseRow(db, after);
      await writeAudit(db, userId, batchId, "phase_updated", "phase", p.id, p, after);
    }
    count.shiftedPhases += dated.length;
    count.shiftedTasks += tasks.length;
  }
  return count;
}
