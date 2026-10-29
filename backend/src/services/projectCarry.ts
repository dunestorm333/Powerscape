import { defaultCalendar, slaStatus, todayISO, type ProjectChangeDTO } from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";
import { writeAudit } from "./auditService.js";
import { recomputePhaseEnd, writePhaseRow, writeTaskRow, type PhaseRow, type TaskRow } from "./phaseService.js";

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

/** The task as it is after its project moved `days` working days (SLA window kept, markers recomputed). */
function carriedTask(t: TaskRow, days: number, now: string): TaskRow {
  const after: TaskRow = {
    ...t,
    start_date: shifted(t.start_date, days),
    due_date: shifted(t.due_date, days),
    updated_at: now,
  };
  // A clock that has started keeps its length. Done tasks never get here, so a met or missed
  // SLA stays as recorded.
  if (t.sla_started_at !== null && t.sla_due_date !== null && t.sla_days !== null) {
    after.sla_started_at = shifted(t.sla_started_at, days);
    after.sla_due_date = shifted(t.sla_due_date, days);
    const status = slaStatus(
      { slaStartedAt: after.sla_started_at, slaDueDate: after.sla_due_date, slaDays: t.sla_days, completed: null, today: todayISO() },
      cal,
    );
    // The SLA job's markers describe the old window; the job sets them again if still due.
    if (status !== "breached") after.sla_breached_at = null;
    if (status !== "breached" && status !== "at_risk") after.sla_at_risk_at = null;
  }
  return after;
}

/** What a set of project moves would carry along, without writing anything. */
export function countCarried(db: DB, changes: readonly ProjectChangeDTO[]): CarryCount {
  let shiftedPhases = 0;
  let shiftedTasks = 0;
  for (const c of changes) {
    if (shiftDays(c) === 0) continue;
    shiftedPhases += db.prepare("SELECT COUNT(*) FROM project_phases WHERE project_id = ?").pluck().get(c.projectId) as number;
    shiftedTasks += db
      .prepare("SELECT COUNT(*) FROM tasks WHERE project_id = ? AND status <> 'done'")
      .pluck()
      .get(c.projectId) as number;
  }
  return { shiftedPhases, shiftedTasks };
}

/**
 * Moves each changed project's phases and open tasks by the same working days as the project
 * start, audited under the move's batch so one undo reverses everything. Phase ends are
 * re-derived from the tasks. Done tasks keep their dates.
 */
export function carryProjectContents(db: DB, userId: number, batchId: string, changes: readonly ProjectChangeDTO[]): CarryCount {
  const count: CarryCount = { shiftedPhases: 0, shiftedTasks: 0 };
  for (const c of changes) {
    const days = shiftDays(c);
    if (days === 0) continue;
    const now = nowISO();
    const phases = db.prepare("SELECT * FROM project_phases WHERE project_id = ? ORDER BY id").all(c.projectId) as PhaseRow[];
    const tasks = db.prepare("SELECT * FROM tasks WHERE project_id = ? AND status <> 'done' ORDER BY id").all(c.projectId) as TaskRow[];
    for (const t of tasks) {
      const after = carriedTask(t, days, now);
      writeTaskRow(db, after);
      writeAudit(db, userId, batchId, "task_updated", "task", t.id, t, after);
    }
    for (const p of phases) {
      writePhaseRow(db, {
        ...p,
        start_date: shifted(p.start_date, days),
        end_date: p.end_date === null ? null : shifted(p.end_date, days),
        updated_at: now,
      });
      recomputePhaseEnd(db, p.id);
      const after = db.prepare("SELECT * FROM project_phases WHERE id = ?").get(p.id);
      writeAudit(db, userId, batchId, "phase_updated", "phase", p.id, p, after);
    }
    count.shiftedPhases += phases.length;
    count.shiftedTasks += tasks.length;
  }
  return count;
}
