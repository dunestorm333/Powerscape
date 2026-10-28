import { nowISO, type DB } from "../db/sqlite.js";
import { conflict } from "../errors.js";
import { requireProjectRole } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { writeAudit, type AuditRow } from "./auditService.js";
import {
  insertPhaseRow,
  insertTaskRow,
  writePhaseRow,
  writeTaskRow,
  type PhaseRow,
  type TaskRow,
} from "./phaseService.js";

const CHANGED = "Some of these phases or tasks have changed since, so this can't be undone";

/**
 * Reverts one phase/task audit row, recording the reversal under `undoBatchId` so that undoing
 * the undo works as redo. Rows store full snapshots, so a revert restores them exactly; the
 * row must still match what the original change left behind. Phase ends are derived, so
 * touched phases are collected for the caller to recompute afterwards.
 */
export function undoPhaseTaskRow(db: DB, user: UserRow, undoBatchId: string, row: AuditRow, touched: Set<number>): void {
  const userId = user.id;
  const oldValues = row.old_values === null ? null : JSON.parse(row.old_values);
  const newValues = row.new_values === null ? null : JSON.parse(row.new_values);
  // Access is re-checked now: a user demoted or removed since can no longer undo (or redo) there.
  // The enclosing transaction rolls back any rows already reverted in this batch.
  requireProjectRole(db, user, (oldValues ?? newValues).project_id as number, "editor");
  const isTask = row.entity_type === "task";
  const table = isTask ? "tasks" : "project_phases";
  const current = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(row.entity_id) as (TaskRow & PhaseRow) | undefined;
  const touch = (r: { id: number; phase_id?: number } | null | undefined) => {
    if (r) touched.add(isTask ? r.phase_id! : r.id);
  };

  const [createdAction, updatedAction, deletedAction] = isTask
    ? (["task_created", "task_updated", "task_deleted"] as const)
    : (["phase_created", "phase_updated", "phase_deleted"] as const);

  if (row.action === createdAction) {
    // Undo a create: delete the row, provided nothing else has changed it or hangs off it.
    if (!current || current.updated_at !== newValues.updated_at) throw conflict(CHANGED);
    if (!isTask) {
      const tasks = db.prepare("SELECT COUNT(*) FROM tasks WHERE phase_id = ?").pluck().get(row.entity_id) as number;
      if (tasks > 0) throw conflict("This phase has tasks now, so its creation can't be undone");
    }
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(row.entity_id);
    writeAudit(db, userId, undoBatchId, deletedAction, row.entity_type, row.entity_id, current, null);
    touch(current);
  } else if (row.action === deletedAction) {
    if (current) throw conflict(CHANGED);
    if (isTask) {
      const phase = db.prepare("SELECT 1 FROM project_phases WHERE id = ?").pluck().get(oldValues.phase_id);
      if (!phase) throw conflict("The phase this task was in no longer exists");
      insertTaskRow(db, oldValues);
    } else {
      insertPhaseRow(db, oldValues);
    }
    writeAudit(db, userId, undoBatchId, createdAction, row.entity_type, row.entity_id, null, oldValues);
    touch(oldValues);
  } else {
    if (!current || current.updated_at !== newValues.updated_at) throw conflict(CHANGED);
    if (isTask) {
      const phase = db.prepare("SELECT 1 FROM project_phases WHERE id = ?").pluck().get(oldValues.phase_id);
      if (!phase) throw conflict("The phase this task was in no longer exists");
      writeTaskRow(db, { ...oldValues, updated_at: nowISO() });
    } else {
      // The phase end is derived from the tasks, so keep whatever it is now.
      writePhaseRow(db, { ...oldValues, end_date: current.end_date, updated_at: nowISO() });
    }
    const restored = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(row.entity_id);
    writeAudit(db, userId, undoBatchId, updatedAction, row.entity_type, row.entity_id, current, restored);
    touch(current);
    touch(oldValues);
  }
}
