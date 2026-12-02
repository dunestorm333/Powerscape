import { randomUUID } from "node:crypto";
import {
  earliestPhaseStart,
  phaseDependencyCreateSchema,
  phaseMoveSchema,
  phaseScheduleSchema,
  previewMove,
  previewPhaseMove,
  previewPhaseSchedule,
  wouldCreateCycle,
  type PhaseDTO,
  type PhaseDependencyDTO,
  type PhaseMoveResultDTO,
  type ProjectChangeDTO,
} from "@powerscape/shared";
import { nowISO, transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { requireReschedule } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { notifyProjectsDelayed } from "./notificationService.js";
import { carryProjectContents } from "./projectCarry.js";
import { applyDateChanges, conflictError, loadSchedule, toChangeList } from "./projectMove.js";
import {
  applyPhaseShift,
  beginPhaseWrite,
  completePhaseWrite,
  dryRun,
  loadPhaseDependencies,
  loadProjectSchedule,
  placeUnscheduledPhases,
  unscheduledPhaseIds,
  type PhaseScheduleResult,
} from "./phaseSchedule.js";
import { getPhaseRow, PHASE_ARCHIVED, writePhaseRow, type PhaseRow } from "./phaseService.js";
import { getProjectRow } from "./projectService.js";
import { changedDates, projectCalendar, requireWorkingDates } from "./workspaceSettingsService.js";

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

export async function getPhaseDependencyRow(db: DB, id: number): Promise<PhaseDependencyRow | undefined> {
  const [row] = await db<PhaseDependencyRow[]>`SELECT id, source_phase_id, target_phase_id FROM phase_dependencies WHERE id = ${id}`;
  return row;
}

// ---- Moving a phase ----

/**
 * Refuses first dates that start a newly scheduled phase before the phases it waits on end (an
 * unscheduled phase may already wait on scheduled ones). Run after the dates are written, inside
 * the transaction, so the refusal rolls them back.
 */
async function requirePlacedAfterPredecessors(tx: DB, projectId: number, placedIds: readonly number[]): Promise<void> {
  if (placedIds.length === 0) return;
  const schedule = await loadProjectSchedule(tx, projectId);
  const cal = await projectCalendar(tx, projectId);
  const blocked: { phaseId: number; earliestStart: string }[] = [];
  for (const id of placedIds) {
    const phase = schedule.phases.find((p) => p.id === id);
    const earliest = earliestPhaseStart(id, schedule.phases, schedule.dependencies, cal);
    if (phase && earliest !== null && phase.startDate < earliest) blocked.push({ phaseId: id, earliestStart: earliest });
  }
  if (blocked.length > 0) throw await startsTooEarly(tx, blocked);
}

/** The conflict for phases set to start before the phases they wait on end. */
async function startsTooEarly(tx: DB, blocked: readonly { phaseId: number; earliestStart: string }[]) {
  const names = await tx<{ id: number; name: string }[]>`
    SELECT id, name FROM project_phases WHERE id = ANY(${blocked.map((b) => b.phaseId)}::int[])`;
  const label = (id: number) => names.find((n) => n.id === id)?.name ?? "A phase";
  return conflict(
    `${blocked.map((b) => `${label(b.phaseId)} can't start before ${b.earliestStart}`).join("; ")}, when the phases it waits on finish`,
    { earliestStart: blocked[0]!.earliestStart, blocked },
  );
}

/**
 * First dates for an unscheduled phase: both are needed. It may already wait on scheduled phases,
 * so it can't start before they end; phases waiting on it (links kept through an undo) are pushed.
 */
async function schedulePhase(
  tx: DB,
  user: UserRow,
  phase: PhaseRow,
  data: { startDate?: string | undefined; endDate?: string | undefined },
): Promise<PhaseMoveResult> {
  if (data.startDate === undefined || data.endDate === undefined) throw badRequest(SCHEDULE_NEEDS_BOTH);
  requireWorkingDates(await projectCalendar(tx, phase.project_id), "Phases", data.startDate, data.endDate);
  const batchId = randomUUID();
  const w = await beginPhaseWrite(tx, user.id, batchId, phase.project_id);
  await placeUnscheduledPhases(tx, user.id, batchId, [{ id: phase.id, startDate: data.startDate, endDate: data.endDate }]);
  await requirePlacedAfterPredecessors(tx, phase.project_id, [phase.id]);
  const result = await completePhaseWrite(w, { touched: [phase.id], shiftFrom: [phase.id] });
  return { ...result, batchId };
}

/** An unscheduled phase has no end, so it can't hold another phase up (though it may wait on a scheduled one). */
export const LINK_NEEDS_SCHEDULE = "Schedule this phase before another phase can wait on it";

export const SCHEDULE_NEEDS_BOTH = "This phase is unscheduled: give both a start and an end date to schedule it";

/**
 * Sets a phase's start and/or end date (the one left out stays). Its tasks' reminders move with it
 * by the same working days as its start, and dependent phases are pushed later through
 * finish -> start (each keeping its length, carrying its own reminders). A phase can't start
 * before its predecessors end: that is refused with the earliest allowed start. One audit batch.
 */
export async function movePhase(db: DB, user: UserRow, phaseId: number, input: unknown, opts: { preview?: boolean } = {}): Promise<PhaseMoveResult> {
  const data = phaseMoveSchema.parse(input);
  return transaction(db, async (tx) => {
    const phase = await getPhaseRow(tx, phaseId);
    await requireReschedule(tx, user, phase.project_id, opts);
    if (phase.start_date === null) return schedulePhase(tx, user, phase, data);
    const newStart = data.startDate ?? phase.start_date;
    const newEnd = data.endDate ?? phase.end_date ?? phase.start_date;
    if (newEnd < newStart) throw badRequest("End date must be on or after the start date");
    const cal = await projectCalendar(tx, phase.project_id);
    requireWorkingDates(cal, "Phases", ...changedDates([newStart, phase.start_date], [newEnd, phase.end_date ?? phase.start_date]));
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, phase.project_id);
    const schedule = await loadProjectSchedule(tx, phase.project_id);
    const earliest = earliestPhaseStart(phaseId, schedule.phases, schedule.dependencies, cal);
    if (earliest !== null && newStart < earliest) {
      throw conflict(`This phase can't start before its predecessors end; the earliest start is ${earliest}`, {
        earliestStart: earliest,
      });
    }
    const shift = previewPhaseMove(phaseId, newStart, newEnd, schedule.phases, schedule.tasks, schedule.dependencies, cal);
    await applyPhaseShift(tx, user.id, batchId, shift);
    const result = await completePhaseWrite(w, { touched: shift.phaseChanges.map((c) => c.phaseId), applied: shift });
    return { ...result, batchId };
  });
}

/** Dry run of movePhase: the same changes, nothing written (the UI's "this will move N phases"). */
export async function previewPhaseShift(db: DB, user: UserRow, phaseId: number, input: unknown): Promise<PhaseMoveResult> {
  const { batchId: _batchId, ...result } = await dryRun(db, (tx) => movePhase(tx, user, phaseId, input, { preview: true }));
  return result;
}

/**
 * Sets the dates of several phases of a project at once (the Schedule dialog). The dates are
 * applied exactly as given; phases that wait on them are pushed later only where a dependency is
 * violated, never an edited one: edits that break a dependency among themselves are refused with
 * the earliest start allowed. Reminders move with their phases. Phases listed in `unschedule` lose
 * their dates first (see unschedulePhases). One audit batch.
 */
export async function schedulePhases(db: DB, user: UserRow, projectId: number, input: unknown, opts: { preview?: boolean } = {}): Promise<PhaseMoveResult> {
  const data = phaseScheduleSchema.parse(input);
  return transaction(db, async (tx) => {
    await requireReschedule(tx, user, projectId, opts);
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, projectId);
    const cleared = await unschedulePhases(tx, user.id, batchId, projectId, data.unschedule ?? []);
    const schedule = await loadProjectSchedule(tx, projectId);
    const unscheduled = await unscheduledPhaseIds(tx, projectId);
    const known = new Set(schedule.phases.map((p) => p.id));
    // Another project's phase is reported exactly like a missing one.
    if (data.phases.some((p) => !known.has(p.id) && !unscheduled.has(p.id))) throw notFound("Phase not found");
    // Unscheduled phases get their first dates as given; the rest go through the shift engine.
    const placed = data.phases.filter((p) => unscheduled.has(p.id));
    const edits = data.phases.filter((p) => known.has(p.id));
    const cal = await projectCalendar(tx, projectId);
    const current = new Map(schedule.phases.map((p) => [p.id, p]));
    requireWorkingDates(
      cal,
      "Phases",
      ...edits.flatMap((p) => changedDates([p.startDate, current.get(p.id)!.startDate], [p.endDate, current.get(p.id)!.endDate])),
      ...placed.flatMap((p) => [p.startDate, p.endDate]),
    );
    const { blocked, ...shift } = previewPhaseSchedule(edits, schedule.phases, schedule.tasks, schedule.dependencies, cal);
    if (blocked.length > 0) throw await startsTooEarly(tx, blocked);

    // The project's own dates, when the dialog sets them in the same save. Its phases are already
    // given in full above (they moved with it in the dialog), so only dependent projects are
    // pushed and carried; the project's own contents are not shifted a second time.
    const projectNow = await getProjectRow(tx, projectId);
    const projectMoved =
      data.project !== undefined &&
      (data.project.startDate !== projectNow.start_date || data.project.predictedEndDate !== projectNow.predicted_end_date);
    let projectChanges: ProjectChangeDTO[] = [];
    if (projectMoved) {
      requireWorkingDates(
        cal,
        "Projects",
        ...changedDates([data.project!.startDate, projectNow.start_date], [data.project!.predictedEndDate, projectNow.predicted_end_date]),
      );
      const { projects, dependencies } = await loadSchedule(tx);
      const plan = previewMove(projectId, data.project!.startDate, data.project!.predictedEndDate, projects, dependencies, cal);
      if (plan.conflicts.length > 0) throw conflictError(plan);
      projectChanges = toChangeList(plan.changes);
    }

    await applyPhaseShift(tx, user.id, batchId, shift);
    await placeUnscheduledPhases(tx, user.id, batchId, placed);
    await requirePlacedAfterPredecessors(tx, projectId, placed.map((p) => p.id));
    if (projectChanges.length > 0) {
      await applyDateChanges(tx, user.id, batchId, projectChanges);
      await carryProjectContents(
        tx,
        user.id,
        batchId,
        projectChanges.filter((c) => c.projectId !== projectId),
      );
      await notifyProjectsDelayed(tx, user.id, projectChanges, await getProjectRow(tx, projectId), projectId);
    }
    const result = await completePhaseWrite(w, {
      touched: [...shift.phaseChanges.map((c) => c.phaseId), ...placed.map((p) => p.id), ...cleared],
      shiftFrom: placed.map((p) => p.id),
      applied: shift,
      keepProjectStart: projectMoved,
    });
    return { ...result, projectChanges, batchId };
  });
}

/**
 * Removes the dates of scheduled phases of the project, making them unscheduled again. An
 * unscheduled phase can't hold another phase up, so the links of phases that wait on it go too;
 * the phases it waits on stay linked. Its tasks keep their reminders. Returns the phases whose
 * blocked state may have changed.
 */
async function unschedulePhases(tx: DB, userId: number, batchId: string, projectId: number, ids: readonly number[]): Promise<number[]> {
  const touched: number[] = [];
  for (const id of new Set(ids)) {
    const before = await getPhaseRow(tx, id);
    // Another project's phase is reported exactly like a missing one.
    if (before.project_id !== projectId) throw notFound("Phase not found");
    if (before.start_date === null) throw badRequest("That phase is already unscheduled");
    const links = await tx<PhaseDependencyRow[]>`
      SELECT id, source_phase_id, target_phase_id FROM phase_dependencies WHERE source_phase_id = ${id} ORDER BY id`;
    for (const link of links) {
      await deletePhaseDependency(tx, userId, batchId, link, projectId);
      touched.push(link.target_phase_id);
    }
    const after: PhaseRow = { ...before, start_date: null, end_date: null, updated_at: nowISO() };
    await writePhaseRow(tx, after);
    await writeAudit(tx, userId, batchId, "phase_updated", "phase", id, before, after);
    touched.push(id);
  }
  return touched;
}

/** Dry run of schedulePhases: the same changes, nothing written. */
export async function previewPhaseSchedulePlan(db: DB, user: UserRow, projectId: number, input: unknown): Promise<PhaseMoveResult> {
  const { batchId: _batchId, ...result } = await dryRun(db, (tx) => schedulePhases(tx, user, projectId, input, { preview: true }));
  return result;
}

// ---- Dependencies ----

function snapshot(row: PhaseDependencyRow, projectId: number): PhaseDependencySnapshot {
  return { id: row.id, project_id: projectId, source_phase_id: row.source_phase_id, target_phase_id: row.target_phase_id };
}

/** Adds `predecessorId` as a finish -> start predecessor of `phaseId` (same project, no cycles). */
export async function addPhaseDependency(db: DB, user: UserRow, phaseId: number, input: unknown): Promise<PhaseDependencyResult> {
  const data = phaseDependencyCreateSchema.parse(input);
  return transaction(db, async (tx) => {
    const successor = await getPhaseRow(tx, phaseId);
    // A link shifts dates: the same people who reschedule (project admins and above) add one.
    await requireReschedule(tx, user, successor.project_id);
    const [predecessor] = await tx<PhaseRow[]>`SELECT * FROM project_phases WHERE id = ${data.predecessorId}`;
    // Another project's phase is reported exactly like a missing one.
    if (!predecessor || predecessor.project_id !== successor.project_id) throw notFound("Phase not found");
    if (predecessor.archived_at !== null) throw conflict(PHASE_ARCHIVED);
    // A scheduled phase may block an unscheduled one, never the other way round.
    if (predecessor.start_date === null) throw badRequest(LINK_NEEDS_SCHEDULE);
    const existing = await loadPhaseDependencies(tx, successor.project_id);
    if (existing.some((d) => d.sourcePhaseId === predecessor.id && d.targetPhaseId === successor.id)) {
      throw conflict("These phases are already linked");
    }
    const edges = existing.map((d) => ({ sourceProjectId: d.sourcePhaseId, targetProjectId: d.targetPhaseId }));
    if (wouldCreateCycle(edges, predecessor.id, successor.id)) {
      throw badRequest("That link would create a circular dependency");
    }

    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, successor.project_id);
    const [row] = await tx<PhaseDependencyRow[]>`
      INSERT INTO phase_dependencies (source_phase_id, target_phase_id) VALUES (${predecessor.id}, ${successor.id})
      RETURNING id, source_phase_id, target_phase_id`;
    await writeAudit(tx, user.id, batchId, "phase_dependency_added", "phase_dependency", row!.id, null, snapshot(row!, successor.project_id));
    // The new link may already be violated: push everything downstream of the predecessor.
    const result = await completePhaseWrite(w, { touched: [successor.id], shiftFrom: [predecessor.id] });
    return { dependency: toPhaseDependencyDTO(row!), ...result, batchId };
  });
}

/** Removes a dependency attached to `phaseId` (as predecessor or successor). */
export async function removePhaseDependency(db: DB, user: UserRow, phaseId: number, dependencyId: number): Promise<PhaseDependencyRemoveResult> {
  return transaction(db, async (tx) => {
    const phase = await getPhaseRow(tx, phaseId);
    // Taking a link off changes the schedule too: project admins and above, as for rescheduling.
    await requireReschedule(tx, user, phase.project_id);
    const row = await getPhaseDependencyRow(tx, dependencyId);
    if (!row || (row.source_phase_id !== phaseId && row.target_phase_id !== phaseId)) throw notFound("Dependency not found");
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, phase.project_id);
    await deletePhaseDependency(tx, user.id, batchId, row, phase.project_id);
    const { phases } = await completePhaseWrite(w, { touched: [row.target_phase_id] });
    return { phases, batchId };
  });
}

/** Deletes and audits one dependency row (also used when a phase is deleted). */
export async function deletePhaseDependency(db: DB, userId: number, batchId: string, row: PhaseDependencyRow, projectId: number): Promise<void> {
  await db`DELETE FROM phase_dependencies WHERE id = ${row.id}`;
  await writeAudit(db, userId, batchId, "phase_dependency_removed", "phase_dependency", row.id, snapshot(row, projectId), null);
}
