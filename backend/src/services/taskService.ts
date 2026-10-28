import { randomUUID } from "node:crypto";
import {
  taskCreateSchema,
  taskDatesSchema,
  taskUpdateSchema,
  type PhaseDTO,
  type PhaseMoveResultDTO,
  type Quadrant,
  type TaskDTO,
} from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";
import { badRequest } from "../errors.js";
import { projectRoleFor, requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite, dryRun, requireUnblocked, type PhaseScheduleResult } from "./phaseSchedule.js";
import { auditTaskStakeholdersRemoved } from "./stakeholderService.js";
import {
  completionPatch,
  getPhaseRow,
  getTaskRow,
  isPhaseBlocked,
  slaClock,
  slaPresetDays,
  toTaskDTO,
  writeTaskRow,
  type PhaseRow,
  type TaskRow,
} from "./phaseService.js";

/**
 * `phases`: every phase whose tasks, progress, end date, schedule or blocked state this change
 * touched. `phaseChanges`/`taskChanges`: dependent phases (and their tasks) pushed later because
 * a phase end moved. `exceedsProjectEnd`: a phase now ends after the project, so the UI can
 * offer to extend the project.
 */
export interface TaskResultDTO extends PhaseScheduleResult {
  task: TaskDTO;
  batchId: string;
}

export interface TaskDeleteResult extends PhaseScheduleResult {
  batchId: string;
}

export type TaskDatesPreviewDTO = PhaseMoveResultDTO & { phases: PhaseDTO[] };

/** Writes a task row and audits the change. */
function saveTask(db: DB, userId: number, batchId: string, before: TaskRow, patch: Partial<TaskRow>): TaskRow {
  const after: TaskRow = { ...before, ...patch, updated_at: nowISO() };
  writeTaskRow(db, after);
  writeAudit(db, userId, batchId, "task_updated", "task", before.id, before, after);
  return after;
}

/**
 * Where `movingId` lands among a phase's other tasks (append when `index` is omitted), and
 * the sibling updates that keep order_index contiguous.
 */
function planOrder(db: DB, phaseId: number, movingId: number | null, index: number | undefined) {
  const siblings = db
    .prepare("SELECT id, order_index FROM tasks WHERE phase_id = ? AND id IS NOT ? ORDER BY order_index, id")
    .all(phaseId, movingId) as { id: number; order_index: number }[];
  const at = Math.min(index ?? siblings.length, siblings.length);
  const shift = movingId === null ? 0 : 1;
  const moves = new Map<number, number>();
  siblings.forEach((s, i) => {
    const position = i >= at && shift ? i + 1 : i;
    if (s.order_index !== position) moves.set(s.id, position);
  });
  return { at, moves };
}

function applySiblingOrder(db: DB, userId: number, batchId: string, moves: Map<number, number>): void {
  for (const [id, position] of moves) saveTask(db, userId, batchId, getTaskRow(db, id), { order_index: position });
}

function ownerOk(db: DB, projectId: number, ownerId: number): void {
  const owner = db.prepare("SELECT * FROM users WHERE id = ? AND is_active = 1").get(ownerId) as UserRow | undefined;
  if (!owner) throw badRequest("Owner must be an active user");
  if (!projectRoleFor(db, owner, projectId)) throw badRequest("Owner must be a member or stakeholder of the project");
}

function checkTaskDates(phase: PhaseRow, startDate: string, dueDate: string): void {
  if (dueDate < startDate) throw badRequest("Due date must be on or after the start date");
  if (startDate < phase.start_date) throw badRequest(`A task can't start before its phase starts (${phase.start_date})`);
}

export function createTask(db: DB, user: UserRow, projectId: number, input: unknown): TaskResultDTO {
  const data = taskCreateSchema.parse(input);
  requireProjectRole(db, user, projectId, "editor");
  return db.transaction(() => {
    const phase = getPhaseRow(db, data.phaseId);
    if (phase.project_id !== projectId) throw badRequest("That phase belongs to a different project");
    checkTaskDates(phase, data.startDate, data.dueDate);
    const ownerId = data.ownerId ?? user.id;
    ownerOk(db, projectId, ownerId);
    if (data.status !== "todo") requireUnblocked(db, phase);
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, projectId);

    const now = nowISO();
    const { at, moves } = planOrder(db, phase.id, null, undefined);
    const base = {
      id: 0,
      project_id: projectId,
      phase_id: phase.id,
      order_index: at,
      owner_id: ownerId,
      title: data.title,
      description: data.description,
      status: data.status,
      start_date: data.startDate,
      due_date: data.dueDate,
      eisenhower_quadrant: data.quadrant as Quadrant,
      quadrant_set_at: now,
      sla_breached_at: null,
      sla_at_risk_at: null,
      completed_at: null,
      sla_met: null,
      created_at: now,
      updated_at: now,
    };
    const row: TaskRow = {
      ...base,
      ...slaClock(now, slaPresetDays(db, data.quadrant), phase, isPhaseBlocked(db, phase)),
    };
    Object.assign(row, completionPatch({ status: "todo" }, row));
    const { id: _id, ...insertable } = row;
    const id = Number(
      db
        .prepare(
          `INSERT INTO tasks (${Object.keys(insertable).join(", ")}) VALUES (${Object.keys(insertable).map((k) => `@${k}`).join(", ")})`,
        )
        .run(insertable).lastInsertRowid,
    );
    const created = getTaskRow(db, id);
    writeAudit(db, user.id, batchId, "task_created", "task", id, null, created);
    applySiblingOrder(db, user.id, batchId, moves);
    // A task past the phase end moves the end, which can push dependent phases; a new open task
    // in a completed phase re-blocks its successors.
    const result = completePhaseWrite(w, { touched: [phase.id], shiftFrom: [phase.id] });
    return { task: toTaskDTO(created), ...result, batchId };
  })();
}

export function updateTask(db: DB, user: UserRow, taskId: number, input: unknown): TaskResultDTO {
  const data = taskUpdateSchema.parse(input);
  const before = getTaskRow(db, taskId);
  requireProjectRole(db, user, before.project_id, "editor");
  return db.transaction(() => {
    const touched = new Set([before.phase_id]);
    const phaseChanged = data.phaseId !== undefined && data.phaseId !== before.phase_id;
    const phase = phaseChanged ? getPhaseRow(db, data.phaseId!) : getPhaseRow(db, before.phase_id);
    if (phase.project_id !== before.project_id) throw badRequest("That phase belongs to a different project");
    touched.add(phase.id);

    const startDate = data.startDate ?? before.start_date;
    const dueDate = data.dueDate ?? before.due_date;
    // Only re-check against the phase when the task's dates or phase are changing.
    if (phaseChanged || data.startDate !== undefined || data.dueDate !== undefined) {
      checkTaskDates(phase, startDate, dueDate);
    }
    if (data.ownerId !== undefined && data.ownerId !== before.owner_id) ownerOk(db, before.project_id, data.ownerId);
    const status = data.status ?? before.status;
    // To-do gate: a blocked phase's tasks can't leave To do, and started work can't move into one.
    if (status !== "todo" && (before.status === "todo" || phaseChanged)) requireUnblocked(db, phase);
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, before.project_id);

    const patch: Partial<TaskRow> = {};
    if (data.title !== undefined) patch.title = data.title;
    if (data.description !== undefined) patch.description = data.description;
    if (data.ownerId !== undefined) patch.owner_id = data.ownerId;
    if (data.status !== undefined) patch.status = data.status;
    patch.start_date = startDate;
    patch.due_date = dueDate;

    const quadrantChanged = data.quadrant !== undefined && data.quadrant !== before.eisenhower_quadrant;
    if (quadrantChanged) {
      patch.eisenhower_quadrant = data.quadrant!;
      // A finished task keeps its recorded SLA result; only its label changes.
      if (status !== "done") {
        patch.quadrant_set_at = nowISO();
        patch.sla_breached_at = null;
        patch.sla_at_risk_at = null;
      }
    }
    if ((quadrantChanged || phaseChanged) && status !== "done") {
      const days = quadrantChanged ? slaPresetDays(db, data.quadrant!) : (before.sla_days ?? slaPresetDays(db, before.eisenhower_quadrant));
      Object.assign(
        patch,
        slaClock(patch.quadrant_set_at ?? before.quadrant_set_at, days, phase, isPhaseBlocked(db, phase)),
      );
    }
    Object.assign(patch, completionPatch(before, { status, sla_due_date: before.sla_due_date }));

    const reorder = phaseChanged || data.orderIndex !== undefined;
    const order = reorder
      ? planOrder(db, phase.id, taskId, data.orderIndex)
      : null;
    if (phaseChanged) patch.phase_id = phase.id;
    if (order) patch.order_index = order.at;

    const unchanged = (Object.keys(patch) as (keyof TaskRow)[]).every((k) => patch[k] === before[k]);
    const after = unchanged ? before : saveTask(db, user.id, batchId, before, patch);
    if (order) applySiblingOrder(db, user.id, batchId, order.moves);
    if (phaseChanged) {
      applySiblingOrder(db, user.id, batchId, planOrder(db, before.phase_id, null, undefined).moves);
    }
    const datesMoved = phaseChanged || startDate !== before.start_date || dueDate !== before.due_date;
    const result = completePhaseWrite(w, { touched, shiftFrom: datesMoved ? touched : [] });
    return { task: toTaskDTO(getTaskRow(db, taskId)), ...result, batchId };
  })();
}

export function deleteTask(db: DB, user: UserRow, taskId: number): TaskDeleteResult {
  const before = getTaskRow(db, taskId);
  requireProjectRole(db, user, before.project_id, "editor");
  return db.transaction(() => {
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, before.project_id);
    // Its stakeholder overrides go with it (cascade); audit them so undo restores them too.
    auditTaskStakeholdersRemoved(db, user.id, batchId, before);
    db.prepare("DELETE FROM tasks WHERE id = ?").run(taskId);
    writeAudit(db, user.id, batchId, "task_deleted", "task", taskId, before, null);
    applySiblingOrder(db, user.id, batchId, planOrder(db, before.phase_id, null, undefined).moves);
    // Deleting the last open task can complete the phase and unblock its successors.
    return { ...completePhaseWrite(w, { touched: [before.phase_id] }), batchId };
  })();
}

/**
 * Preview of a task date change (spec §6.1 POST /api/tasks/:id/dates/preview): the dependent
 * phases that would shift and whether the project must extend. A dry run of the PATCH itself,
 * so it always matches what the PATCH then applies.
 */
export function previewTaskDates(db: DB, user: UserRow, taskId: number, input: unknown): TaskDatesPreviewDTO {
  const data = taskDatesSchema.parse(input);
  const { phaseChanges, taskChanges, exceedsProjectEnd, phases } = dryRun(db, () => updateTask(db, user, taskId, data));
  return { phaseChanges, taskChanges, exceedsProjectEnd, phases };
}

export function getTask(db: DB, user: UserRow, taskId: number): TaskDTO {
  const row = getTaskRow(db, taskId);
  requireProjectRole(db, user, row.project_id, "viewer");
  return toTaskDTO(row);
}

export function listProjectTasks(db: DB, user: UserRow, projectId: number): TaskDTO[] {
  requireProjectRole(db, user, projectId, "viewer");
  return (
    db.prepare("SELECT * FROM tasks WHERE project_id = ? ORDER BY phase_id, order_index, id").all(projectId) as TaskRow[]
  ).map(toTaskDTO);
}

export interface TaskFilter {
  quadrant?: Quadrant;
  projectId?: number;
  ownerId?: number;
  sla?: "at_risk" | "breached";
}

/** Cross-project list for the Eisenhower overview: only projects the user can see. */
export function listTasks(db: DB, user: UserRow, filter: TaskFilter): TaskDTO[] {
  if (filter.projectId !== undefined) requireProjectRole(db, user, filter.projectId, "viewer");
  const isAdmin = user.system_role === "admin";
  const rows = db
    .prepare(
      `SELECT t.* FROM tasks t
       WHERE (@admin = 1 OR t.project_id IN (SELECT project_id FROM project_members WHERE user_id = @user)
                         OR t.project_id IN (SELECT project_id FROM stakeholders WHERE user_id = @user))
         AND (@quadrant IS NULL OR t.eisenhower_quadrant = @quadrant)
         AND (@project IS NULL OR t.project_id = @project)
         AND (@owner IS NULL OR t.owner_id = @owner)
       ORDER BY t.project_id, t.phase_id, t.order_index, t.id`,
    )
    .all({
      admin: isAdmin ? 1 : 0,
      user: user.id,
      quadrant: filter.quadrant ?? null,
      project: filter.projectId ?? null,
      owner: filter.ownerId ?? null,
    }) as TaskRow[];
  const dtos = rows.map(toTaskDTO);
  return filter.sla ? dtos.filter((t) => t.slaStatus === filter.sla) : dtos;
}
