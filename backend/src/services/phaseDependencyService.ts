import { randomUUID } from "node:crypto";
import {
  defaultCalendar,
  earliestPhaseStart,
  phaseDependencyCreateSchema,
  phaseMoveSchema,
  phaseScheduleSchema,
  previewPhaseMove,
  previewPhaseSchedule,
  wouldCreateCycle,
  type PhaseDTO,
  type PhaseDependencyDTO,
  type PhaseMoveResultDTO,
} from "@powerscape/shared";
import type { DB } from "../db/sqlite.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { rejectPersonalProject, requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import {
  applyPhaseShift,
  beginPhaseWrite,
  completePhaseWrite,
  dryRun,
  loadPhaseDependencies,
  loadProjectSchedule,
  type PhaseScheduleResult,
} from "./phaseSchedule.js";
import { getPhaseRow, type PhaseRow } from "./phaseService.js";

const cal = defaultCalendar;

export interface PhaseDependencyRow {
  id: number;
  source_phase_id: number;
  target_phase_id: number;
}

/** What the audit log stores for a phase dependency; project_id lets undo re-check access. */
export interface PhaseDependencySnapshot extends PhaseDependencyRow {
  project_id: number;
}

export type PhaseMoveResult = PhaseMoveResultDTO & { phases: PhaseDTO[] };

export interface PhaseDependencyResult extends PhaseScheduleResult {
  dependency: PhaseDependencyDTO;
  batchId: string;
}

export interface PhaseDependencyRemoveResult {
  phases: PhaseDTO[];
  batchId: string;
}

export function toPhaseDependencyDTO(row: PhaseDependencyRow): PhaseDependencyDTO {
  return { id: row.id, sourcePhaseId: row.source_phase_id, targetPhaseId: row.target_phase_id };
}

export function getPhaseDependencyRow(db: DB, id: number): PhaseDependencyRow | undefined {
  return db.prepare("SELECT id, source_phase_id, target_phase_id FROM phase_dependencies WHERE id = ?").get(id) as
    | PhaseDependencyRow
    | undefined;
}

// ---- Moving a phase ----

/**
 * Sets a phase's start and/or end date (the one left out stays). Its tasks' reminders move with it
 * by the same working days as its start, and dependent phases are pushed later through
 * finish -> start (each keeping its length, carrying its own reminders). A phase can't start
 * before its predecessors end: that is refused with the earliest allowed start. One audit batch.
 */
export function movePhase(db: DB, user: UserRow, phaseId: number, input: unknown): PhaseMoveResult {
  const data = phaseMoveSchema.parse(input);
  const phase = getPhaseRow(db, phaseId);
  requireProjectRole(db, user, phase.project_id, "editor");
  rejectPersonalProject(db, phase.project_id);
  return db.transaction(() => {
    const newStart = data.startDate ?? phase.start_date;
    const newEnd = data.endDate ?? phase.end_date ?? phase.start_date;
    if (newEnd < newStart) throw badRequest("End date must be on or after the start date");
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, phase.project_id);
    const schedule = loadProjectSchedule(db, phase.project_id);
    const earliest = earliestPhaseStart(phaseId, schedule.phases, schedule.dependencies, cal);
    if (earliest !== null && newStart < earliest) {
      throw conflict(`This phase can't start before its predecessors end; the earliest start is ${earliest}`, {
        earliestStart: earliest,
      });
    }
    const shift = previewPhaseMove(phaseId, newStart, newEnd, schedule.phases, schedule.tasks, schedule.dependencies, cal);
    applyPhaseShift(db, user.id, batchId, shift);
    const result = completePhaseWrite(w, { touched: shift.phaseChanges.map((c) => c.phaseId), applied: shift });
    return { ...result, batchId };
  })();
}

/** Dry run of movePhase: the same changes, nothing written (the UI's "this will move N phases"). */
export function previewPhaseShift(db: DB, user: UserRow, phaseId: number, input: unknown): PhaseMoveResult {
  const { batchId: _batchId, ...result } = dryRun(db, () => movePhase(db, user, phaseId, input));
  return result;
}

/**
 * Sets the dates of several phases of a project at once (the Schedule dialog). The dates are
 * applied exactly as given; phases that wait on them are pushed later only where a dependency is
 * violated, never an edited one: edits that break a dependency among themselves are refused with
 * the earliest start allowed. Reminders move with their phases. One audit batch.
 */
export function schedulePhases(db: DB, user: UserRow, projectId: number, input: unknown): PhaseMoveResult {
  const data = phaseScheduleSchema.parse(input);
  requireProjectRole(db, user, projectId, "editor");
  rejectPersonalProject(db, projectId);
  return db.transaction(() => {
    const schedule = loadProjectSchedule(db, projectId);
    const known = new Set(schedule.phases.map((p) => p.id));
    // Another project's phase is reported exactly like a missing one.
    if (data.phases.some((p) => !known.has(p.id))) throw notFound("Phase not found");
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, projectId);
    const { blocked, ...shift } = previewPhaseSchedule(data.phases, schedule.phases, schedule.tasks, schedule.dependencies, cal);
    if (blocked.length > 0) {
      const names = db
        .prepare(`SELECT id, name FROM project_phases WHERE id IN (${blocked.map(() => "?").join(",")})`)
        .all(...blocked.map((b) => b.phaseId)) as { id: number; name: string }[];
      const label = (id: number) => names.find((n) => n.id === id)?.name ?? "A phase";
      throw conflict(
        `${blocked.map((b) => `${label(b.phaseId)} can't start before ${b.earliestStart}`).join("; ")}, when the phases it waits on finish`,
        { earliestStart: blocked[0]!.earliestStart, blocked },
      );
    }
    applyPhaseShift(db, user.id, batchId, shift);
    const result = completePhaseWrite(w, { touched: shift.phaseChanges.map((c) => c.phaseId), applied: shift });
    return { ...result, batchId };
  })();
}

/** Dry run of schedulePhases: the same changes, nothing written. */
export function previewPhaseSchedulePlan(db: DB, user: UserRow, projectId: number, input: unknown): PhaseMoveResult {
  const { batchId: _batchId, ...result } = dryRun(db, () => schedulePhases(db, user, projectId, input));
  return result;
}

// ---- Dependencies ----

function snapshot(row: PhaseDependencyRow, projectId: number): PhaseDependencySnapshot {
  return { id: row.id, project_id: projectId, source_phase_id: row.source_phase_id, target_phase_id: row.target_phase_id };
}

/** Adds `predecessorId` as a finish -> start predecessor of `phaseId` (same project, no cycles). */
export function addPhaseDependency(db: DB, user: UserRow, phaseId: number, input: unknown): PhaseDependencyResult {
  const data = phaseDependencyCreateSchema.parse(input);
  const successor = getPhaseRow(db, phaseId);
  requireProjectRole(db, user, successor.project_id, "editor");
  rejectPersonalProject(db, successor.project_id);
  return db.transaction(() => {
    const predecessor = db.prepare("SELECT * FROM project_phases WHERE id = ?").get(data.predecessorId) as PhaseRow | undefined;
    // Another project's phase is reported exactly like a missing one.
    if (!predecessor || predecessor.project_id !== successor.project_id) throw notFound("Phase not found");
    const existing = loadPhaseDependencies(db, successor.project_id);
    if (existing.some((d) => d.sourcePhaseId === predecessor.id && d.targetPhaseId === successor.id)) {
      throw conflict("These phases are already linked");
    }
    const edges = existing.map((d) => ({ sourceProjectId: d.sourcePhaseId, targetProjectId: d.targetPhaseId }));
    if (wouldCreateCycle(edges, predecessor.id, successor.id)) {
      throw badRequest("That link would create a circular dependency");
    }

    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, successor.project_id);
    const id = Number(
      db
        .prepare("INSERT INTO phase_dependencies (source_phase_id, target_phase_id) VALUES (?, ?)")
        .run(predecessor.id, successor.id).lastInsertRowid,
    );
    const row = getPhaseDependencyRow(db, id)!;
    writeAudit(db, user.id, batchId, "phase_dependency_added", "phase_dependency", id, null, snapshot(row, successor.project_id));
    // The new link may already be violated: push everything downstream of the predecessor.
    const result = completePhaseWrite(w, { touched: [successor.id], shiftFrom: [predecessor.id] });
    return { dependency: toPhaseDependencyDTO(row), ...result, batchId };
  })();
}

/** Removes a dependency attached to `phaseId` (as predecessor or successor). */
export function removePhaseDependency(db: DB, user: UserRow, phaseId: number, dependencyId: number): PhaseDependencyRemoveResult {
  const phase = getPhaseRow(db, phaseId);
  requireProjectRole(db, user, phase.project_id, "editor");
  return db.transaction(() => {
    const row = getPhaseDependencyRow(db, dependencyId);
    if (!row || (row.source_phase_id !== phaseId && row.target_phase_id !== phaseId)) throw notFound("Dependency not found");
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, phase.project_id);
    deletePhaseDependency(db, user.id, batchId, row, phase.project_id);
    const { phases } = completePhaseWrite(w, { touched: [row.target_phase_id] });
    return { phases, batchId };
  })();
}

/** Deletes and audits one dependency row (also used when a phase is deleted). */
export function deletePhaseDependency(db: DB, userId: number, batchId: string, row: PhaseDependencyRow, projectId: number): void {
  db.prepare("DELETE FROM phase_dependencies WHERE id = ?").run(row.id);
  writeAudit(db, userId, batchId, "phase_dependency_removed", "phase_dependency", row.id, snapshot(row, projectId), null);
}
