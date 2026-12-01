import { shiftDateTime, type ProjectChangeDTO, type WorkingCalendar } from "@powerscape/shared";
import { nowISO, type DB } from "../db/postgres.js";
import { writeAudits, type AuditEntry } from "./auditService.js";
import { writePhaseDates, writeTaskReminders, type PhaseRow, type TaskRow } from "./phaseService.js";
import { projectCalendars } from "./workspaceSettingsService.js";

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
  const cals = await projectCalendars(db, changes.map((c) => c.projectId));
  const moving = changes.filter((c) => shiftDays(c, cals.get(c.projectId)!) !== 0).map((c) => c.projectId);
  if (moving.length === 0) return { shiftedPhases: 0, shiftedTasks: 0 };
  // Unscheduled phases have no dates to carry, so they are not counted (as carryProjectContents).
  const [counts] = await db<{ phases: number; tasks: number }[]>`
    SELECT (SELECT COUNT(*) FROM project_phases WHERE project_id = ANY(${moving}::int[]) AND start_date IS NOT NULL) AS phases,
           (SELECT COUNT(*) FROM tasks WHERE project_id = ANY(${moving}::int[]) AND status <> 'done' AND reminder_at IS NOT NULL) AS tasks`;
  return { shiftedPhases: counts!.phases, shiftedTasks: counts!.tasks };
}

/**
 * Moves each changed project's phases (start and end) and its open tasks' reminders by the same
 * working days as the project start, audited under the move's batch so one undo reverses
 * everything. Done tasks keep their reminders. Reads and writes every project at once (a move
 * down a long chain carries hundreds of rows), in the order a project-by-project pass would.
 */
export async function carryProjectContents(db: DB, userId: number, batchId: string, changes: readonly ProjectChangeDTO[]): Promise<CarryCount> {
  const count: CarryCount = { shiftedPhases: 0, shiftedTasks: 0 };
  const cals = await projectCalendars(db, changes.map((c) => c.projectId));
  const moving = changes
    .map((c) => ({ change: c, cal: cals.get(c.projectId)!, days: shiftDays(c, cals.get(c.projectId)!) }))
    .filter((m) => m.days !== 0);
  // A project listed twice would carry twice, each pass reading the other's writes: keep it in order.
  if (new Set(moving.map((m) => m.change.projectId)).size < moving.length) {
    for (const c of changes) {
      const one = await carryProjectContents(db, userId, batchId, [c]);
      count.shiftedPhases += one.shiftedPhases;
      count.shiftedTasks += one.shiftedTasks;
    }
    return count;
  }
  if (moving.length === 0) return count;
  const ids = moving.map((m) => m.change.projectId);
  const now = nowISO();
  const phasesOf = groupByProject(await db<PhaseRow[]>`SELECT * FROM project_phases WHERE project_id = ANY(${ids}::int[]) ORDER BY id`);
  const tasksOf = groupByProject(
    await db<TaskRow[]>`
      SELECT * FROM tasks WHERE project_id = ANY(${ids}::int[]) AND status <> 'done' AND reminder_at IS NOT NULL ORDER BY id`,
  );
  const taskWrites: TaskRow[] = [];
  const phaseWrites: PhaseRow[] = [];
  const audits: AuditEntry[] = [];
  for (const { change, cal, days } of moving) {
    const tasks = tasksOf.get(change.projectId) ?? [];
    for (const t of tasks) {
      const after: TaskRow = { ...t, reminder_at: shiftDateTime(t.reminder_at!, days, cal), updated_at: now };
      taskWrites.push(after);
      audits.push({ action: "task_updated", entityType: "task", entityId: t.id, oldValues: t, newValues: after });
    }
    // Unscheduled phases have no dates to carry.
    const dated = (phasesOf.get(change.projectId) ?? []).filter((p) => p.start_date !== null);
    for (const p of dated) {
      const after: PhaseRow = {
        ...p,
        start_date: shifted(p.start_date!, days, cal),
        end_date: p.end_date === null ? null : shifted(p.end_date, days, cal),
        updated_at: now,
      };
      phaseWrites.push(after);
      audits.push({ action: "phase_updated", entityType: "phase", entityId: p.id, oldValues: p, newValues: after });
    }
    count.shiftedPhases += dated.length;
    count.shiftedTasks += tasks.length;
  }
  await writeTaskReminders(db, taskWrites);
  await writePhaseDates(db, phaseWrites);
  await writeAudits(db, userId, batchId, audits);
  return count;
}

function groupByProject<T extends { project_id: number }>(rows: readonly T[]): Map<number, T[]> {
  const out = new Map<number, T[]>();
  for (const r of rows) {
    const list = out.get(r.project_id);
    if (list) list.push(r);
    else out.set(r.project_id, [r]);
  }
  return out;
}
