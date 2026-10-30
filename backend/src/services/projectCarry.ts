import { defaultCalendar, shiftDateTime, type ProjectChangeDTO } from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";
import { writeAudit } from "./auditService.js";
import { writePhaseRow, writeTaskRow, type PhaseRow, type TaskRow } from "./phaseService.js";

const cal = defaultCalendar;

export interface CarryCount {
  shiftedPhases: number;
  shiftedTasks: number;
}

/** Working days a project move shifts its contents by: the move of its start date. Resizes shift nothing. */
function shiftDays(c: ProjectChangeDTO): number {
  return cal.workingDaysBetween(c.oldStart, c.newStart);
}

/** The date part of `value` moved by `days` working days; a timestamp keeps its time of day. */
function shifted(value: string, days: number): string {
  return cal.addWorkingDays(value.slice(0, 10), days) + value.slice(10);
}

/** What a set of project moves would carry along, without writing anything. */
export function countCarried(db: DB, changes: readonly ProjectChangeDTO[]): CarryCount {
  let shiftedPhases = 0;
  let shiftedTasks = 0;
  for (const c of changes) {
    if (shiftDays(c) === 0) continue;
    shiftedPhases += db.prepare("SELECT COUNT(*) FROM project_phases WHERE project_id = ?").pluck().get(c.projectId) as number;
    shiftedTasks += db
      .prepare("SELECT COUNT(*) FROM tasks WHERE project_id = ? AND status <> 'done' AND reminder_at IS NOT NULL")
      .pluck()
      .get(c.projectId) as number;
  }
  return { shiftedPhases, shiftedTasks };
}

/**
 * Moves each changed project's phases (start and end) and its open tasks' reminders by the same
 * working days as the project start, audited under the move's batch so one undo reverses
 * everything. Done tasks keep their reminders.
 */
export function carryProjectContents(db: DB, userId: number, batchId: string, changes: readonly ProjectChangeDTO[]): CarryCount {
  const count: CarryCount = { shiftedPhases: 0, shiftedTasks: 0 };
  for (const c of changes) {
    const days = shiftDays(c);
    if (days === 0) continue;
    const now = nowISO();
    const phases = db.prepare("SELECT * FROM project_phases WHERE project_id = ? ORDER BY id").all(c.projectId) as PhaseRow[];
    const tasks = db
      .prepare("SELECT * FROM tasks WHERE project_id = ? AND status <> 'done' AND reminder_at IS NOT NULL ORDER BY id")
      .all(c.projectId) as TaskRow[];
    for (const t of tasks) {
      const after: TaskRow = { ...t, reminder_at: shiftDateTime(t.reminder_at!, days, cal), updated_at: now };
      writeTaskRow(db, after);
      writeAudit(db, userId, batchId, "task_updated", "task", t.id, t, after);
    }
    for (const p of phases) {
      const after: PhaseRow = {
        ...p,
        start_date: shifted(p.start_date, days),
        end_date: p.end_date === null ? null : shifted(p.end_date, days),
        updated_at: now,
      };
      writePhaseRow(db, after);
      writeAudit(db, userId, batchId, "phase_updated", "phase", p.id, p, after);
    }
    count.shiftedPhases += phases.length;
    count.shiftedTasks += tasks.length;
  }
  return count;
}
