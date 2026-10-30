import { randomUUID } from "node:crypto";
import {
  taskCreateSchema,
  taskDatesSchema,
  taskUpdateSchema,
  type PhaseDTO,
  type PhaseMoveResultDTO,
  type PinnedTaskDTO,
  type Quadrant,
  type TaskDTO,
} from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";
import { badRequest } from "../errors.js";
import { projectRoleFor, requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite, dryRun, requireUnblocked, type PhaseScheduleResult } from "./phaseSchedule.js";
import { notify } from "./notificationService.js";
import { auditTaskSubscribersRemoved } from "./subscriberService.js";
import {
  completionPatch,
  getPhaseRow,
  getTaskRow,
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
 * Where `movingId` lands among its siblings (append when `index` is omitted), and the sibling
 * updates that keep order_index contiguous. Siblings are the phase's top-level tasks, or the
 * sub-tasks of one parent when `parentId` is given.
 */
function planOrder(db: DB, phaseId: number, movingId: number | null, index: number | undefined, parentId: number | null = null) {
  const siblings = db
    .prepare("SELECT id, order_index FROM tasks WHERE phase_id = ? AND parent_id IS ? AND id IS NOT ? ORDER BY order_index, id")
    .all(phaseId, parentId, movingId) as { id: number; order_index: number }[];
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
  if (!projectRoleFor(db, owner, projectId)) throw badRequest("Owner must be a member or subscriber of the project");
}

function checkTaskDates(startDate: string, dueDate: string): void {
  if (dueDate < startDate) throw badRequest("Due date must be on or after the start date");
}

export function createTask(db: DB, user: UserRow, projectId: number, input: unknown): TaskResultDTO {
  const data = taskCreateSchema.parse(input);
  requireProjectRole(db, user, projectId, "editor");
  return db.transaction(() => {
    const phase = getPhaseRow(db, data.phaseId);
    if (phase.project_id !== projectId) throw badRequest("That phase belongs to a different project");
    let startDate = data.startDate!;
    let dueDate = data.dueDate!;
    if (data.parentId !== undefined) {
      const parent = getTaskRow(db, data.parentId);
      if (parent.project_id !== projectId) throw badRequest("That parent task belongs to a different project");
      if (parent.parent_id !== null) throw badRequest("Sub-tasks can't have sub-tasks");
      if (parent.phase_id !== phase.id) throw badRequest("A sub-task stays in its parent's phase");
      if (data.status !== "todo" && data.status !== "done") throw badRequest("Sub-tasks are either To do or Done");
      // No dates of their own: a sub-task shares its parent's, so it never moves the phase.
      startDate = parent.start_date;
      dueDate = parent.due_date;
    }
    checkTaskDates(startDate, dueDate);
    const ownerId = data.ownerId ?? user.id;
    ownerOk(db, projectId, ownerId);
    if (data.status !== "todo") requireUnblocked(db, phase);
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, projectId);

    const now = nowISO();
    const { at, moves } = planOrder(db, phase.id, null, undefined, data.parentId ?? null);
    const base = {
      id: 0,
      project_id: projectId,
      phase_id: phase.id,
      parent_id: data.parentId ?? null,
      order_index: at,
      owner_id: ownerId,
      title: data.title,
      description: data.description,
      status: data.status,
      start_date: startDate,
      due_date: dueDate,
      eisenhower_quadrant: data.quadrant as Quadrant,
      quadrant_set_at: now,
      completed_at: null,
      created_at: now,
      updated_at: now,
    };
    const row: TaskRow = { ...base };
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
    return { task: toTaskDTO(getTaskRow(db, id)), ...result, batchId };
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

    if (before.parent_id !== null && (data.startDate !== undefined || data.dueDate !== undefined)) {
      throw badRequest("Sub-tasks don't have dates of their own");
    }
    const startDate = data.startDate ?? before.start_date;
    const dueDate = data.dueDate ?? before.due_date;
    // Only re-check against the phase when the task's dates or phase are changing.
    if (phaseChanged || data.startDate !== undefined || data.dueDate !== undefined) {
      checkTaskDates(startDate, dueDate);
    }
    if (data.ownerId !== undefined && data.ownerId !== before.owner_id) ownerOk(db, before.project_id, data.ownerId);
    // Delegate always hands the task to someone else: the move needs a new owner in the same request.
    const toDelegate = data.quadrant === "delegate" && before.eisenhower_quadrant !== "delegate";
    if (toDelegate && (data.ownerId === undefined || data.ownerId === before.owner_id)) {
      throw badRequest("Choose another member to delegate this task to");
    }
    if (before.parent_id !== null && phaseChanged) throw badRequest("A sub-task stays in its parent's phase");
    if (before.parent_id !== null && data.status !== undefined && data.status !== "todo" && data.status !== "done") {
      throw badRequest("Sub-tasks are either To do or Done");
    }
    const children = phaseChanged
      ? (db.prepare("SELECT * FROM tasks WHERE parent_id = ? ORDER BY order_index, id").all(taskId) as TaskRow[])
      : [];
    const status = data.status ?? before.status;
    // To-do gate: a blocked phase's tasks can't leave To do, and started work can't move into one.
    if (status !== "todo" && (before.status === "todo" || phaseChanged)) requireUnblocked(db, phase);
    if (children.some((c) => c.status !== "todo")) requireUnblocked(db, phase);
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
      patch.quadrant_set_at = nowISO();
    }
    Object.assign(patch, completionPatch(before, { status }));

    const reorder = phaseChanged || data.orderIndex !== undefined;
    const order = reorder
      ? planOrder(db, phase.id, taskId, data.orderIndex, before.parent_id)
      : null;
    if (phaseChanged) patch.phase_id = phase.id;
    if (order) patch.order_index = order.at;

    const unchanged = (Object.keys(patch) as (keyof TaskRow)[]).every((k) => patch[k] === before[k]);
    const after = unchanged ? before : saveTask(db, user.id, batchId, before, patch);
    if (order) applySiblingOrder(db, user.id, batchId, order.moves);
    // Sub-tasks follow their parent's dates.
    if (before.parent_id === null && (startDate !== before.start_date || dueDate !== before.due_date)) {
      const kids = db.prepare("SELECT * FROM tasks WHERE parent_id = ?").all(taskId) as TaskRow[];
      for (const kid of kids) saveTask(db, user.id, batchId, kid, { start_date: startDate, due_date: dueDate });
    }
    if (phaseChanged) {
      // Its sub-tasks go with it.
      for (const child of children) saveTask(db, user.id, batchId, getTaskRow(db, child.id), { phase_id: phase.id });
      applySiblingOrder(db, user.id, batchId, planOrder(db, before.phase_id, null, undefined).moves);
    }
    if (data.ownerId !== undefined && data.ownerId !== before.owner_id) {
      const project = db.prepare("SELECT id, name FROM projects WHERE id = ?").get(before.project_id) as { id: number; name: string };
      notify(
        db,
        [data.ownerId],
        {
          type: "task_delegated",
          entityType: "task",
          entityId: taskId,
          payload: {
            projectId: project.id,
            projectName: project.name,
            taskId,
            taskTitle: after.title,
            quadrant: after.eisenhower_quadrant,
            fromUserId: before.owner_id,
          },
        },
        { exceptUserId: user.id },
      );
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
    // Its sub-tasks are deleted first, each audited, so undo (which runs backwards) restores the
    // parent before them. Subscriber overrides go with their task (cascade); audit them too.
    const children = db.prepare("SELECT * FROM tasks WHERE parent_id = ? ORDER BY order_index, id").all(taskId) as TaskRow[];
    for (const child of children) {
      auditTaskSubscribersRemoved(db, user.id, batchId, child);
      db.prepare("DELETE FROM tasks WHERE id = ?").run(child.id);
      writeAudit(db, user.id, batchId, "task_deleted", "task", child.id, child, null);
    }
    auditTaskSubscribersRemoved(db, user.id, batchId, before);
    db.prepare("DELETE FROM tasks WHERE id = ?").run(taskId);
    writeAudit(db, user.id, batchId, "task_deleted", "task", taskId, before, null);
    applySiblingOrder(db, user.id, batchId, planOrder(db, before.phase_id, null, undefined, before.parent_id).moves);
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
  ).map((t) => toTaskDTO(t));
}

export interface TaskFilter {
  quadrant?: Quadrant;
  projectId?: number;
  ownerId?: number;
  due?: "due_today" | "overdue";
}

/** Cross-project list for the Eisenhower overview: only projects the user can see. */
export function listTasks(db: DB, user: UserRow, filter: TaskFilter): TaskDTO[] {
  if (filter.projectId !== undefined) requireProjectRole(db, user, filter.projectId, "viewer");
  const isAdmin = user.system_role === "admin";
  const rows = db
    .prepare(
      `SELECT t.* FROM tasks t
       WHERE (@admin = 1 OR t.project_id IN (SELECT project_id FROM project_members WHERE user_id = @user)
                         OR t.project_id IN (SELECT project_id FROM subscribers WHERE user_id = @user))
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
  const dtos = rows.map((t) => toTaskDTO(t));
  return filter.due ? dtos.filter((t) => t.dueStatus === filter.due) : dtos;
}

/**
 * The caller's Pinned list: their open tasks in Do, across every project they can still see,
 * ordered by due date. Pinning follows from the quadrant and owner alone, so a task leaves the
 * list when it is done, moved out of Do, deleted or reassigned, with nothing to keep in sync.
 */
export function listPinnedTasks(db: DB, user: UserRow): PinnedTaskDTO[] {
  const isAdmin = user.system_role === "admin";
  const rows = db
    .prepare(
      `SELECT t.*, p.name AS project_name FROM tasks t JOIN projects p ON p.id = t.project_id
       WHERE t.owner_id = @user AND t.eisenhower_quadrant = 'do' AND t.status <> 'done'
         AND (@admin = 1 OR t.project_id IN (SELECT project_id FROM project_members WHERE user_id = @user)
                           OR t.project_id IN (SELECT project_id FROM subscribers WHERE user_id = @user))
       ORDER BY t.due_date, t.id`,
    )
    .all({ user: user.id, admin: isAdmin ? 1 : 0 }) as (TaskRow & { project_name: string })[];
  return rows.map(({ project_name, ...row }) => ({ ...toTaskDTO(row), projectName: project_name }));
}
