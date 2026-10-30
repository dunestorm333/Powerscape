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
import { nowISO, type DB } from "../db/sqlite.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { rejectPersonalProject, requireProjectRole } from "./accessService.js";
import { writeAudit, type AuditRow } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { recomputePhaseEnd } from "./phaseService.js";
import { carryProjectContents, countCarried } from "./projectCarry.js";
import { beginPhaseWrite, completePhaseWrite, type PhaseWrite } from "./phaseSchedule.js";
import { undoCardStatusRow, undoLinkGroupRow } from "./linkService.js";
import { undoTaskTagsRow } from "./tagService.js";
import { undoPhaseDependencyRow, undoPhaseTaskRow } from "./phaseUndo.js";
import { notifyProjectsDelayed } from "./notificationService.js";
import { getProjectRow, toDependencyDTO, type DependencyRow, type ProjectRow } from "./projectService.js";
import {
  LEGACY_SUBSCRIBER_ACTIONS,
  LEGACY_SUBSCRIBER_ENTITIES,
  SUBSCRIBER_ACTIONS,
  undoSubscriberRow,
} from "./subscriberService.js";

const cal = defaultCalendar;

/** The whole graph, regardless of who can see it: the server is the source of truth. */
function loadSchedule(db: DB): { projects: Map<ProjectId, ScheduledProject>; dependencies: ScheduleDependency[] } {
  const rows = db.prepare("SELECT id, start_date, predicted_end_date, is_pinned, status FROM projects WHERE personal_owner_id IS NULL").all() as Pick<
    ProjectRow,
    "id" | "start_date" | "predicted_end_date" | "is_pinned" | "status"
  >[];
  const projects = new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        startDate: r.start_date,
        endDate: r.predicted_end_date,
        // Finished or archived work is history; treat it as fixed.
        isPinned: r.is_pinned === 1 || r.status === "completed" || r.status === "archived",
      },
    ]),
  );
  const dependencies = (db.prepare("SELECT * FROM dependencies").all() as DependencyRow[]).map((d) => ({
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

function applyDateChanges(db: DB, userId: number, batchId: string, changes: ProjectChangeDTO[]): void {
  const update = db.prepare("UPDATE projects SET start_date = ?, predicted_end_date = ?, updated_at = ? WHERE id = ?");
  for (const c of changes) {
    update.run(c.newStart, c.newEnd, nowISO(), c.projectId);
    writeAudit(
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

export function previewProjectMove(db: DB, user: UserRow, projectId: number, input: unknown): MoveResultDTO {
  const data = moveSchema.parse(input);
  requireProjectRole(db, user, projectId, "editor");
  rejectPersonalProject(db, projectId);
  const { projects, dependencies } = loadSchedule(db);
  const result = previewMove(projectId, data.startDate, data.predictedEndDate, projects, dependencies, cal);
  const changes = toChangeList(result.changes);
  return { changes, conflicts: result.conflicts, ...countCarried(db, changes) };
}

export function moveProject(db: DB, user: UserRow, projectId: number, input: unknown): MoveResultDTO {
  const data = moveSchema.parse(input);
  requireProjectRole(db, user, projectId, "editor");
  rejectPersonalProject(db, projectId);
  return db.transaction(() => {
    const { projects, dependencies } = loadSchedule(db);
    const result = previewMove(projectId, data.startDate, data.predictedEndDate, projects, dependencies, cal);
    if (result.conflicts.length > 0) throw conflictError(result);
    const batchId = randomUUID();
    const changes = toChangeList(result.changes);
    applyDateChanges(db, user.id, batchId, changes);
    const carried = carryProjectContents(db, user.id, batchId, changes);
    notifyProjectsDelayed(db, user.id, changes, getProjectRow(db, projectId), projectId);
    return { changes, conflicts: [], ...carried, batchId };
  })();
}

export function addDependency(db: DB, user: UserRow, successorId: number, input: unknown): DependencyResultDTO {
  const data = dependencyCreateSchema.parse(input);
  requireProjectRole(db, user, successorId, "editor");
  requireProjectRole(db, user, data.predecessorId, "editor");
  rejectPersonalProject(db, successorId);
  rejectPersonalProject(db, data.predecessorId);

  return db.transaction(() => {
    const existing = db.prepare("SELECT source_project_id, target_project_id FROM dependencies").all() as DependencyRow[];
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

    const insert = db
      .prepare("INSERT INTO dependencies (source_project_id, target_project_id, dependency_type, lag_days) VALUES (?, ?, ?, ?)")
      .run(data.predecessorId, successorId, data.type, data.lagDays);
    const dependency = toDependencyDTO(
      db.prepare("SELECT * FROM dependencies WHERE id = ?").get(insert.lastInsertRowid) as DependencyRow,
    );
    const batchId = randomUUID();
    writeAudit(db, user.id, batchId, "dependency_added", "dependency", dependency.id, null, dependency);

    // A new link may already be violated; shift everything downstream of the predecessor.
    const { projects, dependencies } = loadSchedule(db);
    const result = autoShift(data.predecessorId, projects, dependencies, cal);
    if (result.conflicts.length > 0) throw conflictError(result);
    const changes = toChangeList(result.changes);
    applyDateChanges(db, user.id, batchId, changes);
    const carried = carryProjectContents(db, user.id, batchId, changes);
    notifyProjectsDelayed(db, user.id, changes, getProjectRow(db, data.predecessorId), null);
    return { dependency, changes, ...carried, batchId };
  })();
}

export function removeDependency(db: DB, user: UserRow, projectId: number, dependencyId: number): string {
  const row = db.prepare("SELECT * FROM dependencies WHERE id = ?").get(dependencyId) as DependencyRow | undefined;
  if (!row || (row.source_project_id !== projectId && row.target_project_id !== projectId)) {
    throw notFound("Dependency not found");
  }
  requireProjectRole(db, user, row.source_project_id, "editor");
  requireProjectRole(db, user, row.target_project_id, "editor");
  const batchId = randomUUID();
  db.transaction(() => {
    db.prepare("DELETE FROM dependencies WHERE id = ?").run(dependencyId);
    writeAudit(db, user.id, batchId, "dependency_removed", "dependency", dependencyId, toDependencyDTO(row), null);
  })();
  return batchId;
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
  "task_link_group_created",
  "task_link_group_updated",
  "task_link_group_deleted",
  "task_card_status_created",
  "task_card_status_updated",
  "task_card_status_deleted",
  ...SUBSCRIBER_ACTIONS,
  ...LEGACY_SUBSCRIBER_ACTIONS,
]);

const SUBSCRIBER_ENTITIES = new Set(["subscriber", "task_subscriber", ...LEGACY_SUBSCRIBER_ENTITIES]);

const PHASE_ENTITIES = new Set(["phase", "task", "phase_dependency"]);

/**
 * Reverts one audit batch (e.g. a move plus all of its auto-shifts) and records the
 * reversal as a new batch, so undoing the undo works as redo.
 */
export function undoBatch(db: DB, user: UserRow, batchId: string): UndoResultDTO {
  return db.transaction(() => {
    const rows = db.prepare("SELECT * FROM audit_log WHERE batch_id = ? ORDER BY id DESC").all(batchId) as AuditRow[];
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
      for (const values of [row.old_values, row.new_values]) {
        if (values === null) continue;
        const { project_id } = JSON.parse(values) as { project_id: number };
        if (!phaseWrites.has(project_id)) {
          // Undo/redo restores an earlier state: no "you can start" notifications.
          phaseWrites.set(project_id, beginPhaseWrite(db, user.id, undoBatchId, project_id, { forward: false }));
        }
      }
    }
    for (const row of rows) {
      if (SUBSCRIBER_ENTITIES.has(row.entity_type)) {
        undoSubscriberRow(db, user, undoBatchId, row);
      } else if (row.entity_type === "task_link_group") {
        undoLinkGroupRow(db, user, undoBatchId, row);
      } else if (row.entity_type === "task_card_status") {
        undoCardStatusRow(db, user, undoBatchId, row);
      } else if (row.entity_type === "task_tags") {
        undoTaskTagsRow(db, user, undoBatchId, row);
      } else if (row.entity_type === "phase" || row.entity_type === "task") {
        undoPhaseTaskRow(db, user, undoBatchId, row, touchedPhases);
      } else if (row.entity_type === "phase_dependency") {
        undoPhaseDependencyRow(db, user, undoBatchId, row, (projectId, predecessorId) => {
          restoredLinks.set(projectId, (restoredLinks.get(projectId) ?? new Set<number>()).add(predecessorId));
        });
      } else if (row.action === "project_start_extended") {
        requireProjectRole(db, user, row.entity_id, "editor");
        const from = JSON.parse(row.new_values!) as { startDate: string };
        const to = JSON.parse(row.old_values!) as { startDate: string };
        const current = getProjectRow(db, row.entity_id);
        if (current.start_date !== from.startDate) throw conflict("This project has changed since, so this can't be undone");
        db.prepare("UPDATE projects SET start_date = ?, updated_at = ? WHERE id = ?").run(to.startDate, nowISO(), row.entity_id);
        writeAudit(db, user.id, undoBatchId, "project_start_extended", "project", row.entity_id, from, to);
      } else if (row.action === "project_moved") {
        // Access is re-checked now; the enclosing transaction rolls back the batch on rejection.
        requireProjectRole(db, user, row.entity_id, "editor");
        const from = JSON.parse(row.new_values!) as { startDate: string; predictedEndDate: string };
        const to = JSON.parse(row.old_values!) as { startDate: string; predictedEndDate: string };
        const current = getProjectRow(db, row.entity_id);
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
        const link = JSON.parse(row.new_values!) as ReturnType<typeof toDependencyDTO>;
        requireProjectRole(db, user, link.sourceProjectId, "editor");
        requireProjectRole(db, user, link.targetProjectId, "editor");
        const dep = db.prepare("SELECT * FROM dependencies WHERE id = ?").get(row.entity_id) as DependencyRow | undefined;
        if (!dep) throw conflict("That link has already been removed");
        db.prepare("DELETE FROM dependencies WHERE id = ?").run(row.entity_id);
        writeAudit(db, user.id, undoBatchId, "dependency_removed", "dependency", dep.id, toDependencyDTO(dep), null);
      } else {
        const old = JSON.parse(row.old_values!) as ReturnType<typeof toDependencyDTO>;
        requireProjectRole(db, user, old.sourceProjectId, "editor");
        requireProjectRole(db, user, old.targetProjectId, "editor");
        const edges = (db.prepare("SELECT * FROM dependencies").all() as DependencyRow[]).map((d) => ({
          sourceProjectId: d.source_project_id,
          targetProjectId: d.target_project_id,
        }));
        if (wouldCreateCycle(edges, old.sourceProjectId, old.targetProjectId)) {
          throw conflict("Restoring that link would now create a circular dependency");
        }
        const insert = db
          .prepare("INSERT INTO dependencies (source_project_id, target_project_id, dependency_type, lag_days) VALUES (?, ?, ?, ?)")
          .run(old.sourceProjectId, old.targetProjectId, old.type, old.lagDays);
        const restored = toDependencyDTO(
          db.prepare("SELECT * FROM dependencies WHERE id = ?").get(insert.lastInsertRowid) as DependencyRow,
        );
        writeAudit(db, user.id, undoBatchId, "dependency_added", "dependency", restored.id, null, restored);
      }
    }
    applyDateChanges(db, user.id, undoBatchId, changes);
    for (const id of touchedPhases) recomputePhaseEnd(db, id);
    for (const [projectId, w] of phaseWrites) completePhaseWrite(w, { shiftFrom: restoredLinks.get(projectId) ?? [] });
    return { batchId: undoBatchId, changes };
  })();
}
