import { randomUUID } from "node:crypto";
import {
  autoShift,
  defaultCalendar,
  dependencyCreateSchema,
  moveSchema,
  previewMove,
  wouldCreateCycle,
  type DateChange,
  type DependencyResultDTO,
  type MoveResultDTO,
  type ProjectChangeDTO,
  type ProjectId,
  type ScheduleDependency,
  type ScheduledProject,
  type ShiftResult,
  type UndoResultDTO,
} from "@powerscape/shared";
import { nowISO, readTransaction, transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { rejectPersonalProject, requireProjectRole } from "./accessService.js";
import { writeAudit, type AuditRow } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { carryProjectContents, countCarried } from "./projectCarry.js";
import { beginPhaseWrite, completePhaseWrite, type PhaseWrite } from "./phaseSchedule.js";
import { undoTaskTagsRow } from "./tagService.js";
import { undoPhaseDependencyRow, undoPhaseTaskRow } from "./phaseUndo.js";
import { notifyProjectsDelayed } from "./notificationService.js";
import { getProjectRow, toDependencyDTO, type DependencyRow, type ProjectRow } from "./projectService.js";
import { SUBSCRIBER_ACTIONS, undoSubscriberRow } from "./subscriberService.js";

const cal = defaultCalendar;

/** The whole graph, regardless of who can see it: the server is the source of truth. */
async function loadSchedule(db: DB): Promise<{ projects: Map<ProjectId, ScheduledProject>; dependencies: ScheduleDependency[] }> {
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
  const dependencies = (await db<DependencyRow[]>`SELECT * FROM dependencies`).map((d) => ({
    sourceProjectId: d.source_project_id,
    targetProjectId: d.target_project_id,
    type: d.dependency_type,
    lagDays: d.lag_days,
  }));
  return { projects, dependencies };
}

function toChangeList(changes: Map<ProjectId, DateChange>): ProjectChangeDTO[] {
  return [...changes].map(([projectId, change]) => ({ projectId, ...change }));
}

async function applyDateChanges(db: DB, userId: number, batchId: string, changes: ProjectChangeDTO[]): Promise<void> {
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

function conflictError(result: ShiftResult) {
  return conflict("This change would move a pinned or completed project. Unpin it or adjust the dates first.", {
    conflicts: result.conflicts,
  });
}

export async function previewProjectMove(db: DB, user: UserRow, projectId: number, input: unknown): Promise<MoveResultDTO> {
  const data = moveSchema.parse(input);
  return readTransaction(db, async (tx) => {
    await requireProjectRole(tx, user, projectId, "editor");
    await rejectPersonalProject(tx, projectId);
    const { projects, dependencies } = await loadSchedule(tx);
    const result = previewMove(projectId, data.startDate, data.predictedEndDate, projects, dependencies, cal);
    const changes = toChangeList(result.changes);
    return { changes, conflicts: result.conflicts, ...(await countCarried(tx, changes)) };
  });
}

export async function moveProject(db: DB, user: UserRow, projectId: number, input: unknown): Promise<MoveResultDTO> {
  const data = moveSchema.parse(input);
  return transaction(db, async (tx) => {
    await requireProjectRole(tx, user, projectId, "editor");
    await rejectPersonalProject(tx, projectId);
    const { projects, dependencies } = await loadSchedule(tx);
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
    // One chain per project (§3.6): each project leads on to at most one other and waits on at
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
    const result = autoShift(data.predecessorId, projects, dependencies, cal);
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
 * Reverts one audit batch (e.g. a move plus all of its auto-shifts) and records the
 * reversal as a new batch, so undoing the undo works as redo.
 */
export async function undoBatch(db: DB, user: UserRow, batchId: string): Promise<UndoResultDTO> {
  return transaction(db, async (tx) => {
    const rows = await tx<AuditRow[]>`SELECT * FROM audit_log WHERE batch_id = ${batchId} ORDER BY id DESC`;
    if (rows.length === 0) throw notFound("Nothing to undo");
    if (rows[0]!.user_id !== user.id && user.system_role !== "admin") throw forbidden("You can only undo your own changes");
    if (rows.some((r) => !UNDOABLE.has(r.action))) throw badRequest("This change can't be undone");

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
        await undoPhaseTaskRow(tx, user, undoBatchId, row, touchedPhases);
      } else if (row.entity_type === "phase_dependency") {
        await undoPhaseDependencyRow(tx, user, undoBatchId, row, (projectId, predecessorId) => {
          restoredLinks.set(projectId, (restoredLinks.get(projectId) ?? new Set<number>()).add(predecessorId));
        });
      } else if (row.action === "project_start_extended") {
        await requireProjectRole(tx, user, row.entity_id, "editor");
        const from = row.new_values as { startDate: string };
        const to = row.old_values as { startDate: string };
        const current = await getProjectRow(tx, row.entity_id);
        if (current.start_date !== from.startDate) throw conflict("This project has changed since, so this can't be undone");
        await tx`UPDATE projects SET start_date = ${to.startDate}, updated_at = ${nowISO()} WHERE id = ${row.entity_id}`;
        await writeAudit(tx, user.id, undoBatchId, "project_start_extended", "project", row.entity_id, from, to);
      } else if (row.action === "project_moved") {
        // Access is re-checked now; the enclosing transaction rolls back the batch on rejection.
        await requireProjectRole(tx, user, row.entity_id, "editor");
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
    return { batchId: undoBatchId, changes };
  });
}
