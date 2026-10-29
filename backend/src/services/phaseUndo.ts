import { wouldCreateCycle } from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";
import { conflict } from "../errors.js";
import { requireProjectRole } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { writeAudit, type AuditRow } from "./auditService.js";
import {
  deletePhaseDependency,
  getPhaseDependencyRow,
  type PhaseDependencySnapshot,
} from "./phaseDependencyService.js";
import { loadPhaseDependencies } from "./phaseSchedule.js";
import { hasTaskStakeholders } from "./stakeholderService.js";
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
    } else if (hasTaskStakeholders(db, row.entity_id)) {
      // Deleting the task would cascade its stakeholder overrides away without a trace.
      throw conflict("This task has stakeholders now, so its creation can't be undone");
    }
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(row.entity_id);
    writeAudit(db, userId, undoBatchId, deletedAction, row.entity_type, row.entity_id, current, null);
    touch(current);
  } else if (row.action === deletedAction) {
    if (current) throw conflict(CHANGED);
    if (isTask) {
      const phase = db
        .prepare("SELECT 1 FROM project_phases WHERE id = ? AND project_id = ?")
        .pluck()
        .get(oldValues.phase_id, oldValues.project_id);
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
      const phase = db
        .prepare("SELECT 1 FROM project_phases WHERE id = ? AND project_id = ?")
        .pluck()
        .get(oldValues.phase_id, oldValues.project_id);
      if (!phase) throw conflict("The phase this task was in no longer exists");
      const restored: TaskRow = { ...oldValues, updated_at: nowISO() };
      // The SLA job's at-risk/breach markers describe the current clock. When the restored
      // clock is the same one, keep them, so the job doesn't notify about it a second time.
      if (restored.sla_started_at === current.sla_started_at && restored.sla_due_date === current.sla_due_date) {
        restored.sla_at_risk_at = current.sla_at_risk_at;
        restored.sla_breached_at = current.sla_breached_at;
      }
      writeTaskRow(db, restored);
    } else {
      // The phase end is derived from the tasks and recomputed once the batch is reverted; until
      // then take the snapshot's end, which is consistent with the restored start (a shifted
      // phase's start and end move together).
      writePhaseRow(db, { ...oldValues, updated_at: nowISO() });
    }
    const restored = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(row.entity_id);
    writeAudit(db, userId, undoBatchId, updatedAction, row.entity_type, row.entity_id, current, restored);
    touch(current);
    touch(oldValues);
  }
}

/**
 * Reverts one phase-dependency audit row (added -> removed, removed -> restored), re-checking
 * editor access first. A restored link reports its predecessor through `restored` so the caller
 * can push dependents that no longer satisfy it.
 */
export function undoPhaseDependencyRow(
  db: DB,
  user: UserRow,
  undoBatchId: string,
  row: AuditRow,
  restored: (projectId: number, predecessorId: number) => void,
): void {
  const values = JSON.parse((row.old_values ?? row.new_values)!) as PhaseDependencySnapshot;
  requireProjectRole(db, user, values.project_id, "editor");
  if (row.action === "phase_dependency_added") {
    const current = getPhaseDependencyRow(db, row.entity_id);
    if (!current) throw conflict("That phase link has already been removed");
    deletePhaseDependency(db, user.id, undoBatchId, current, values.project_id);
    return;
  }
  const phases = db
    .prepare("SELECT COUNT(*) FROM project_phases WHERE id IN (?, ?) AND project_id = ?")
    .pluck()
    .get(values.source_phase_id, values.target_phase_id, values.project_id) as number;
  if (phases !== 2) throw conflict("One of the phases in that link no longer exists");
  const edges = loadPhaseDependencies(db, values.project_id);
  if (edges.some((d) => d.sourcePhaseId === values.source_phase_id && d.targetPhaseId === values.target_phase_id)) {
    throw conflict("These phases are already linked");
  }
  const asProjectEdges = edges.map((d) => ({ sourceProjectId: d.sourcePhaseId, targetProjectId: d.targetPhaseId }));
  if (wouldCreateCycle(asProjectEdges, values.source_phase_id, values.target_phase_id)) {
    throw conflict("Restoring that link would now create a circular dependency");
  }
  // Keep the original id when it is still free, so the link reads the same after undo.
  const taken = getPhaseDependencyRow(db, values.id) !== undefined;
  const id = Number(
    db
      .prepare("INSERT INTO phase_dependencies (id, source_phase_id, target_phase_id) VALUES (?, ?, ?)")
      .run(taken ? null : values.id, values.source_phase_id, values.target_phase_id).lastInsertRowid,
  );
  const snapshot: PhaseDependencySnapshot = { ...values, id };
  writeAudit(db, user.id, undoBatchId, "phase_dependency_added", "phase_dependency", id, null, snapshot);
  restored(values.project_id, values.source_phase_id);
}
