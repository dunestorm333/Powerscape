import { wouldCreateCycle } from "@powerscape/shared";
import { nowISO, single, type DB } from "../db/postgres.js";
import { conflict } from "../errors.js";
import { requireProjectRole, requireReschedule } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { writeAudit, type AuditRow } from "./auditService.js";
import {
  deletePhaseDependency,
  getPhaseDependencyRow,
  type PhaseDependencySnapshot,
} from "./phaseDependencyService.js";
import { loadPhaseDependencies } from "./phaseSchedule.js";
import { hasTaskSubscribers } from "./subscriberService.js";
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
 * row must still match what the original change left behind. Touched phases are collected for the caller.
 */
export async function undoPhaseTaskRow(
  db: DB,
  user: UserRow,
  undoBatchId: string,
  row: AuditRow,
  touched: Set<number>,
  /** Projects a project move shifted, whose phases and reminders follow its undo on a view. */
  followers: ReadonlySet<number> = new Set(),
): Promise<void> {
  const userId = user.id;
  const oldValues = row.old_values;
  const newValues = row.new_values;
  // Access is re-checked now: a user demoted or removed since can no longer undo (or redo) there.
  // The enclosing transaction rolls back any rows already reverted in this batch.
  const projectId = (oldValues ?? newValues).project_id as number;
  await requireProjectRole(db, user, projectId, followers.has(projectId) ? "viewer" : "editor");
  const isTask = row.entity_type === "task";
  const table = db(isTask ? "tasks" : "project_phases");
  const select = async () => (await db<(TaskRow & PhaseRow)[]>`SELECT * FROM ${table} WHERE id = ${row.entity_id}`)[0];
  const current = await select();
  const touch = (r: { id: number; phase_id?: number } | null | undefined) => {
    if (r) touched.add(isTask ? r.phase_id! : r.id);
  };

  const [createdAction, updatedAction, deletedAction] = isTask
    ? (["task_created", "task_updated", "task_deleted"] as const)
    : (["phase_created", "phase_updated", "phase_deleted"] as const);

  const requirePhase = async () => {
    const [phase] = await db`SELECT 1 FROM project_phases WHERE id = ${oldValues.phase_id} AND project_id = ${oldValues.project_id}`;
    if (!phase) throw conflict("The phase this task was in no longer exists");
  };

  if (row.action === createdAction) {
    // Undo a create: delete the row, provided nothing else has changed it or hangs off it.
    if (!current || current.updated_at !== newValues.updated_at) throw conflict(CHANGED);
    if (!isTask) {
      const [task] = await db`SELECT 1 FROM tasks WHERE phase_id = ${row.entity_id} LIMIT 1`;
      if (task) throw conflict("This phase has tasks now, so its creation can't be undone");
    } else if (await hasTaskSubscribers(db, row.entity_id)) {
      // Deleting the task would cascade its subscriber overrides away without a trace.
      throw conflict("This task has subscribers now, so its creation can't be undone");
    }
    await db`DELETE FROM ${table} WHERE id = ${row.entity_id}`;
    await writeAudit(db, userId, undoBatchId, deletedAction, row.entity_type, row.entity_id, current, null);
    touch(current);
  } else if (row.action === deletedAction) {
    if (current) throw conflict(CHANGED);
    if (isTask) {
      await requirePhase();
      await insertTaskRow(db, oldValues);
    } else {
      await insertPhaseRow(db, oldValues);
    }
    await writeAudit(db, userId, undoBatchId, createdAction, row.entity_type, row.entity_id, null, oldValues);
    touch(oldValues);
  } else {
    if (!current || current.updated_at !== newValues.updated_at) throw conflict(CHANGED);
    if (isTask) {
      await requirePhase();
      const restored: TaskRow = { ...oldValues, updated_at: nowISO() };
      // A reminder that already fired stays fired when the reminder itself isn't what is restored
      // (the snapshot predates the notification and would arm it again).
      if (restored.reminder_at === current.reminder_at) restored.reminder_sent_for = current.reminder_sent_for;
      await writeTaskRow(db, restored);
    } else {
      await writePhaseRow(db, { ...oldValues, updated_at: nowISO() });
    }
    const restored = await select();
    await writeAudit(db, userId, undoBatchId, updatedAction, row.entity_type, row.entity_id, current, restored);
    touch(current);
    touch(oldValues);
  }
}

/**
 * Reverts one phase-dependency audit row (added -> removed, removed -> restored), re-checking
 * editor access first. A restored link reports its predecessor through `restored` so the caller
 * can push dependents that no longer satisfy it.
 */
export async function undoPhaseDependencyRow(
  db: DB,
  user: UserRow,
  undoBatchId: string,
  row: AuditRow,
  restored: (projectId: number, predecessorId: number) => void,
): Promise<void> {
  const values = (row.old_values ?? row.new_values) as PhaseDependencySnapshot;
  // Adding or removing a phase link is for those who reschedule; so is undoing one.
  await requireReschedule(db, user, values.project_id);
  if (row.action === "phase_dependency_added") {
    const current = await getPhaseDependencyRow(db, row.entity_id);
    if (!current) throw conflict("That phase link has already been removed");
    await deletePhaseDependency(db, user.id, undoBatchId, current, values.project_id);
    return;
  }
  const { phases } = await single(db<{ phases: number }[]>`
    SELECT COUNT(*) AS phases FROM project_phases
    WHERE id IN (${values.source_phase_id}, ${values.target_phase_id}) AND project_id = ${values.project_id}`);
  if (phases !== 2) throw conflict("One of the phases in that link no longer exists");
  const edges = await loadPhaseDependencies(db, values.project_id);
  if (edges.some((d) => d.sourcePhaseId === values.source_phase_id && d.targetPhaseId === values.target_phase_id)) {
    throw conflict("These phases are already linked");
  }
  const asProjectEdges = edges.map((d) => ({ sourceProjectId: d.sourcePhaseId, targetProjectId: d.targetPhaseId }));
  if (wouldCreateCycle(asProjectEdges, values.source_phase_id, values.target_phase_id)) {
    throw conflict("Restoring that link would now create a circular dependency");
  }
  // Keep the original id when it is still free, so the link reads the same after undo.
  const taken = (await getPhaseDependencyRow(db, values.id)) !== undefined;
  const [inserted] = taken
    ? await db<{ id: number }[]>`
        INSERT INTO phase_dependencies (source_phase_id, target_phase_id)
        VALUES (${values.source_phase_id}, ${values.target_phase_id}) RETURNING id`
    : await db<{ id: number }[]>`
        INSERT INTO phase_dependencies (id, source_phase_id, target_phase_id)
        VALUES (${values.id}, ${values.source_phase_id}, ${values.target_phase_id}) RETURNING id`;
  const id = inserted!.id;
  const snapshot: PhaseDependencySnapshot = { ...values, id };
  await writeAudit(db, user.id, undoBatchId, "phase_dependency_added", "phase_dependency", id, null, snapshot);
  restored(values.project_id, values.source_phase_id);
}
