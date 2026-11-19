import { randomUUID } from "node:crypto";
import {
  autoShift,
  dependencyCreateSchema,
  moveSchema,
  previewMove,
  wouldCreateCycle,
  type DependencyResultDTO,
  type MoveResultDTO,
  type ProjectChangeDTO,
  type UndoResultDTO,
} from "@powerscape/shared";
import { nowISO, readTransaction, transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { administersProjectWorkspace, rejectPersonalProject, requireProjectRole, requireReschedule, RESCHEDULE_FORBIDDEN } from "./accessService.js";
import { markUndo, writeAudit, type AuditRow } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { carryProjectContents, countCarried } from "./projectCarry.js";
import { applyDateChanges, conflictError, loadSchedule, toChangeList } from "./projectMove.js";
import { beginPhaseWrite, completePhaseWrite, type PhaseWrite } from "./phaseSchedule.js";
import { undoTaskTagsRow } from "./tagService.js";
import { undoPhaseDependencyRow, undoPhaseTaskRow } from "./phaseUndo.js";
import { notifyProjectsDelayed } from "./notificationService.js";
import { changedDates, projectCalendar, requireWorkingDates } from "./workspaceSettingsService.js";
import { getProjectRow, toDependencyDTO, type DependencyRow } from "./projectService.js";
import { SUBSCRIBER_ACTIONS, undoSubscriberRow } from "./subscriberService.js";

export async function previewProjectMove(db: DB, user: UserRow, projectId: number, input: unknown): Promise<MoveResultDTO> {
  const data = moveSchema.parse(input);
  return readTransaction(db, async (tx) => {
    await requireReschedule(tx, user, projectId, { preview: true });
    const { projects, dependencies } = await loadSchedule(tx);
    const cal = await projectCalendar(tx, projectId);
    const current = projects.get(projectId);
    requireWorkingDates(cal, "Projects", ...changedDates([data.startDate, current?.startDate], [data.predictedEndDate, current?.endDate]));
    const result = previewMove(projectId, data.startDate, data.predictedEndDate, projects, dependencies, cal);
    const changes = toChangeList(result.changes);
    return { changes, conflicts: result.conflicts, ...(await countCarried(tx, changes)) };
  });
}

/** `preview` is for a move run only to be rolled back: editors may run it too. */
export async function moveProject(db: DB, user: UserRow, projectId: number, input: unknown, opts: { preview?: boolean } = {}): Promise<MoveResultDTO> {
  const data = moveSchema.parse(input);
  return transaction(db, async (tx) => {
    await requireReschedule(tx, user, projectId, opts);
    const { projects, dependencies } = await loadSchedule(tx);
    const cal = await projectCalendar(tx, projectId);
    const current = projects.get(projectId);
    requireWorkingDates(cal, "Projects", ...changedDates([data.startDate, current?.startDate], [data.predictedEndDate, current?.endDate]));
    const result = previewMove(projectId, data.startDate, data.predictedEndDate, projects, dependencies, cal);
    if (result.conflicts.length > 0) throw conflictError(result);
    const batchId = randomUUID();
    const changes = toChangeList(result.changes);
    await applyDateChanges(tx, user.id, batchId, changes);
    const carried = await carryProjectContents(tx, user.id, batchId, changes);
    await notifyProjectsDelayed(tx, user.id, changes, await getProjectRow(tx, projectId), projectId);
    return { changes, conflicts: [], ...carried, batchId };
  });
}

export async function addDependency(db: DB, user: UserRow, successorId: number, input: unknown): Promise<DependencyResultDTO> {
  const data = dependencyCreateSchema.parse(input);

  return transaction(db, async (tx) => {
    await requireProjectRole(tx, user, successorId, "editor");
    await requireProjectRole(tx, user, data.predecessorId, "editor");
    await rejectPersonalProject(tx, successorId);
    await rejectPersonalProject(tx, data.predecessorId);
    // Pinned dates never move, so a pinned project can't wait on another or be waited on.
    const predecessor = await getProjectRow(tx, data.predecessorId);
    const successor = await getProjectRow(tx, successorId);
    // A project lives in one workspace, so links never cross them.
    if (predecessor.workspace_id !== successor.workspace_id) throw badRequest("Projects in different workspaces can't be linked");
    if (predecessor.is_pinned || successor.is_pinned) {
      throw conflict("Projects with pinned dates can't be chained. Unpin it first");
    }
    const existing = await tx<DependencyRow[]>`SELECT source_project_id, target_project_id FROM dependencies`;
    if (existing.some((d) => d.source_project_id === data.predecessorId && d.target_project_id === successorId)) {
      throw conflict("These projects are already linked");
    }
    const edges = existing.map((d) => ({ sourceProjectId: d.source_project_id, targetProjectId: d.target_project_id }));
    if (wouldCreateCycle(edges, data.predecessorId, successorId)) {
      throw badRequest("That link would create a circular dependency");
    }
    // One chain per project: each project leads on to at most one other and waits on at
    // most one, so linked projects form single lines.
    if (existing.some((d) => d.source_project_id === data.predecessorId)) {
      throw conflict("That project is already chained to another project. Remove that link first");
    }
    if (existing.some((d) => d.target_project_id === successorId)) {
      throw conflict("This project already waits on another project. Remove that link first");
    }

    const [inserted] = await tx<DependencyRow[]>`
      INSERT INTO dependencies (source_project_id, target_project_id, dependency_type, lag_days)
      VALUES (${data.predecessorId}, ${successorId}, ${data.type}, ${data.lagDays})
      RETURNING *`;
    const dependency = toDependencyDTO(inserted!);
    const batchId = randomUUID();
    await writeAudit(tx, user.id, batchId, "dependency_added", "dependency", dependency.id, null, dependency);

    // A new link may already be violated; shift everything downstream of the predecessor.
    const { projects, dependencies } = await loadSchedule(tx);
    const result = autoShift(data.predecessorId, projects, dependencies, await projectCalendar(tx, data.predecessorId));
    if (result.conflicts.length > 0) throw conflictError(result);
    const changes = toChangeList(result.changes);
    await applyDateChanges(tx, user.id, batchId, changes);
    const carried = await carryProjectContents(tx, user.id, batchId, changes);
    await notifyProjectsDelayed(tx, user.id, changes, await getProjectRow(tx, data.predecessorId), null);
    return { dependency, changes, ...carried, batchId };
  });
}

export async function removeDependency(db: DB, user: UserRow, projectId: number, dependencyId: number): Promise<string> {
  return transaction(db, async (tx) => {
    const [row] = await tx<DependencyRow[]>`SELECT * FROM dependencies WHERE id = ${dependencyId}`;
    if (!row || (row.source_project_id !== projectId && row.target_project_id !== projectId)) {
      throw notFound("Dependency not found");
    }
    await requireProjectRole(tx, user, row.source_project_id, "editor");
    await requireProjectRole(tx, user, row.target_project_id, "editor");
    const batchId = randomUUID();
    await tx`DELETE FROM dependencies WHERE id = ${dependencyId}`;
    await writeAudit(tx, user.id, batchId, "dependency_removed", "dependency", dependencyId, toDependencyDTO(row), null);
    return batchId;
  });
}

/** Whether the user administers the workspace of every project an audit batch touches. */
async function administersBatch(db: DB, user: UserRow, rows: readonly AuditRow[]): Promise<boolean> {
  if (user.system_role === "global_admin") return true;
  const projectIds = new Set<number>();
  for (const row of rows) {
    if (row.entity_type === "project") projectIds.add(row.entity_id);
    for (const v of [row.old_values, row.new_values] as (Record<string, unknown> | null)[]) {
      for (const key of ["project_id", "sourceProjectId", "targetProjectId"]) {
        if (v && typeof v[key] === "number") projectIds.add(v[key] as number);
      }
    }
  }
  if (projectIds.size === 0) return false;
  for (const id of projectIds) if (!(await administersProjectWorkspace(db, user, id))) return false;
  return true;
}

const UNDOABLE = new Set([
  "project_moved",
  "project_start_extended",
  "dependency_added",
  "dependency_removed",
  "phase_created",
  "phase_updated",
  "phase_deleted",
  "task_created",
  "task_updated",
  "task_deleted",
  "phase_dependency_added",
  "phase_dependency_removed",
  "task_tags_updated",
  ...SUBSCRIBER_ACTIONS,
]);

const SUBSCRIBER_ENTITIES = new Set(["subscriber", "task_subscriber"]);

const PHASE_ENTITIES = new Set(["phase", "task", "phase_dependency"]);

/**
 * A batch of project moves (one move plus the dependents it shifted) is undone by someone who may
 * still reschedule at least one of its projects, the one they moved: dependents they only view
 * follow, just as they did in the move.
 */
async function requireRescheduleBatch(db: DB, user: UserRow, rows: AuditRow[]): Promise<Set<number>> {
  const moved = [...new Set(rows.filter((r) => r.action === "project_moved").map((r) => r.entity_id))];
  if (moved.length === 0) return new Set();
  let mayReschedule = false;
  for (const id of moved) {
    if ((await requireProjectRole(db, user, id, "viewer")) === "admin") mayReschedule = true;
  }
  if (!mayReschedule) throw forbidden(RESCHEDULE_FORBIDDEN);
  return new Set(moved);
}

/**
 * Reverts one audit batch (e.g. a move plus all of its auto-shifts) and records the
 * reversal as a new batch, so undoing the undo works as redo.
 */
export async function undoBatch(db: DB, user: UserRow, batchId: string): Promise<UndoResultDTO> {
  return transaction(db, async (tx) => {
    const rows = await tx<AuditRow[]>`SELECT * FROM audit_log WHERE batch_id = ${batchId} ORDER BY id DESC`;
    if (rows.length === 0) throw notFound("Nothing to undo");
    if (rows[0]!.user_id !== user.id && !(await administersBatch(tx, user, rows))) throw forbidden("You can only undo your own changes");
    if (rows.some((r) => !UNDOABLE.has(r.action))) throw badRequest("This change can't be undone");

    const followers = await requireRescheduleBatch(tx, user, rows);

    const undoBatchId = randomUUID();
    const changes: ProjectChangeDTO[] = [];
    const touchedPhases = new Set<number>();
    // Phase blocked states before the undo, per project, so (un)blocking caused by the undo is
    // applied like any other change; restored phase links may need their dependents pushed.
    const phaseWrites = new Map<number, PhaseWrite>();
    const restoredLinks = new Map<number, Set<number>>();
    for (const row of rows) {
      if (!PHASE_ENTITIES.has(row.entity_type)) continue;
      // A task moved between projects touches both of them.
      for (const values of [row.old_values, row.new_values] as ({ project_id: number } | null)[]) {
        if (values === null) continue;
        const { project_id } = values;
        if (!phaseWrites.has(project_id)) {
          // Undo/redo restores an earlier state: no "you can start" notifications.
          phaseWrites.set(project_id, await beginPhaseWrite(tx, user.id, undoBatchId, project_id, { forward: false }));
        }
      }
    }
    for (const row of rows) {
      if (SUBSCRIBER_ENTITIES.has(row.entity_type)) {
        await undoSubscriberRow(tx, user, undoBatchId, row);
      } else if (row.entity_type === "task_tags") {
        await undoTaskTagsRow(tx, user, undoBatchId, row);
      } else if (row.entity_type === "phase" || row.entity_type === "task") {
        await undoPhaseTaskRow(tx, user, undoBatchId, row, touchedPhases, followers);
      } else if (row.entity_type === "phase_dependency") {
        await undoPhaseDependencyRow(tx, user, undoBatchId, row, (projectId, predecessorId) => {
          restoredLinks.set(projectId, (restoredLinks.get(projectId) ?? new Set<number>()).add(predecessorId));
        });
      } else if (row.action === "project_start_extended") {
        await requireReschedule(tx, user, row.entity_id);
        const from = row.new_values as { startDate: string };
        const to = row.old_values as { startDate: string };
        const current = await getProjectRow(tx, row.entity_id);
        if (current.start_date !== from.startDate) throw conflict("This project has changed since, so this can't be undone");
        await tx`UPDATE projects SET start_date = ${to.startDate}, updated_at = ${nowISO()} WHERE id = ${row.entity_id}`;
        await writeAudit(tx, user.id, undoBatchId, "project_start_extended", "project", row.entity_id, from, to);
      } else if (row.action === "project_moved") {
        // Access is re-checked now (see requireRescheduleBatch); the enclosing transaction rolls
        // back the batch on rejection.
        await requireProjectRole(tx, user, row.entity_id, "viewer");
        const from = row.new_values as { startDate: string; predictedEndDate: string };
        const to = row.old_values as { startDate: string; predictedEndDate: string };
        const current = await getProjectRow(tx, row.entity_id);
        if (current.start_date !== from.startDate || current.predicted_end_date !== from.predictedEndDate) {
          throw conflict("Some of these projects have changed since, so this can't be undone");
        }
        changes.push({
          projectId: row.entity_id,
          oldStart: from.startDate,
          oldEnd: from.predictedEndDate,
          newStart: to.startDate,
          newEnd: to.predictedEndDate,
        });
      } else if (row.action === "dependency_added") {
        const link = row.new_values as ReturnType<typeof toDependencyDTO>;
        await requireProjectRole(tx, user, link.sourceProjectId, "editor");
        await requireProjectRole(tx, user, link.targetProjectId, "editor");
        const [dep] = await tx<DependencyRow[]>`SELECT * FROM dependencies WHERE id = ${row.entity_id}`;
        if (!dep) throw conflict("That link has already been removed");
        await tx`DELETE FROM dependencies WHERE id = ${row.entity_id}`;
        await writeAudit(tx, user.id, undoBatchId, "dependency_removed", "dependency", dep.id, toDependencyDTO(dep), null);
      } else {
        const old = row.old_values as ReturnType<typeof toDependencyDTO>;
        await requireProjectRole(tx, user, old.sourceProjectId, "editor");
        await requireProjectRole(tx, user, old.targetProjectId, "editor");
        const edges = (await tx<DependencyRow[]>`SELECT * FROM dependencies`).map((d) => ({
          sourceProjectId: d.source_project_id,
          targetProjectId: d.target_project_id,
        }));
        if (wouldCreateCycle(edges, old.sourceProjectId, old.targetProjectId)) {
          throw conflict("Restoring that link would now create a circular dependency");
        }
        const [inserted] = await tx<DependencyRow[]>`
          INSERT INTO dependencies (source_project_id, target_project_id, dependency_type, lag_days)
          VALUES (${old.sourceProjectId}, ${old.targetProjectId}, ${old.type}, ${old.lagDays})
          RETURNING *`;
        const restored = toDependencyDTO(inserted!);
        await writeAudit(tx, user.id, undoBatchId, "dependency_added", "dependency", restored.id, null, restored);
      }
    }
    await applyDateChanges(tx, user.id, undoBatchId, changes);
    for (const [projectId, w] of phaseWrites) await completePhaseWrite(w, { shiftFrom: restoredLinks.get(projectId) ?? [] });
    // The activity logs show the undo on the original action, not as an entry of its own.
    await markUndo(tx, batchId, undoBatchId);
    return { batchId: undoBatchId, changes };
  });
}
