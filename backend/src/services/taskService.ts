import { randomUUID } from "node:crypto";
import {
  taskCreateSchema,
  taskDatesSchema,
  taskUpdateSchema,
  taskLinkedDuplicateSchema,
  addDays,
  daysBetween,
  copyTitle,
  type PhaseDTO,
  type PhaseMoveResultDTO,
  type PinnedTaskDTO,
  type Quadrant,
  type TaskDTO,
  type TaskStatus,
} from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";
import { badRequest } from "../errors.js";
import { projectRoleFor, requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite, dryRun, requireUnblocked, type PhaseScheduleResult } from "./phaseSchedule.js";
import { copyTaskTags } from "./tagService.js";
import {
  cardStatusOf,
  createGroup,
  deleteCardStatusesOf,
  detachFromGroup,
  getGroupRow,
  linkedMemberRows,
  seedCardStatuses,
  subtaskHolderId,
  writeCardStatus,
} from "./linkService.js";
import { notify } from "./notificationService.js";
import { auditTaskSubscribersRemoved } from "./subscriberService.js";
import {
  completionPatch,
  getPhaseRow,
  getTaskRow,
  insertTaskRow,
  loadCardStatuses,
  loadLinkInfo,
  loadTaskTagIds,
  toTaskDTO,
  toTaskDTOs,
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
export function saveTask(db: DB, userId: number, batchId: string, before: TaskRow, patch: Partial<TaskRow>): TaskRow {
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
export function planOrder(db: DB, phaseId: number, movingId: number | null, index: number | undefined, parentId: number | null = null) {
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

export function applySiblingOrder(db: DB, userId: number, batchId: string, moves: Map<number, number>): void {
  for (const [id, position] of moves) saveTask(db, userId, batchId, getTaskRow(db, id), { order_index: position });
}

export function ownerOk(db: DB, projectId: number, ownerId: number): void {
  const owner = db.prepare("SELECT * FROM users WHERE id = ? AND is_active = 1").get(ownerId) as UserRow | undefined;
  if (!owner) throw badRequest("Owner must be an active user");
  if (!projectRoleFor(db, owner, projectId)) throw badRequest("Owner must be a member or subscriber of the project");
}

export function checkTaskDates(startDate: string, dueDate: string): void {
  if (dueDate < startDate) throw badRequest("Due date must be on or after the start date");
}

export function createTask(db: DB, user: UserRow, projectId: number, input: unknown): TaskResultDTO {
  const data = taskCreateSchema.parse(input);
  requireProjectRole(db, user, projectId, "editor");
  return db.transaction(() => {
    let phase = getPhaseRow(db, data.phaseId);
    if (phase.project_id !== projectId) throw badRequest("That phase belongs to a different project");
    let startDate = data.startDate!;
    let dueDate = data.dueDate!;
    let parentId: number | null = null;
    // Under a linked card: the other member cards that get the shared sub-task (To do), and the
    // status the creating card itself asked for when it is not the holder.
    let otherCards: number[] = [];
    let creatorStatus: { cardId: number; status: "todo" | "done" } | null = null;
    if (data.parentId !== undefined) {
      let parent = getTaskRow(db, data.parentId);
      if (parent.project_id !== projectId) throw badRequest("That parent task belongs to a different project");
      if (parent.parent_id !== null) throw badRequest("Sub-tasks can't have sub-tasks");
      if (parent.link_group_id !== null) {
        // Linked cards share their sub-tasks: the new one goes under the holder, in its phase.
        const creator = parent;
        parent = getTaskRow(db, subtaskHolderId(db, creator));
        phase = getPhaseRow(db, parent.phase_id);
        otherCards = linkedMemberRows(db, creator).map((m) => m.id).filter((id) => id !== parent.id);
        if (creator.id !== parent.id && data.status === "done") creatorStatus = { cardId: creator.id, status: "done" };
      }
      parentId = parent.id;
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
    // Another card's request to create it as done only applies to that card; the holder's row starts To do.
    const rowStatus = creatorStatus ? "todo" : data.status;

    const now = nowISO();
    const { at, moves } = planOrder(db, phase.id, null, undefined, parentId);
    const base = {
      id: 0,
      project_id: projectId,
      phase_id: phase.id,
      parent_id: parentId,
      link_group_id: null,
      order_index: at,
      owner_id: ownerId,
      title: data.title,
      description: data.description,
      status: rowStatus,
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
    for (const cardId of otherCards) {
      const own = creatorStatus?.cardId === cardId ? { status: creatorStatus.status, completed_at: nowISO() } : { status: "todo" as const, completed_at: null };
      writeCardStatus(db, user.id, batchId, projectId, cardId, id, own);
    }
    applySiblingOrder(db, user.id, batchId, moves);
    // A task past the phase end moves the end, which can push dependent phases; a new open task
    // in a completed phase re-blocks its successors.
    const result = completePhaseWrite(w, { touched: [phase.id], shiftFrom: [phase.id] });
    return { task: toTaskDTOs(db, [getTaskRow(db, id)])[0]!, ...result, batchId };
  })();
}

/**
 * Copies a task (or a sub-task) with its sub-tasks and tags, directly after the original among
 * its siblings. The copies start fresh (To do, not completed); subscriber overrides and history
 * are not copied. One audit batch, so one undo removes everything.
 */
export function duplicateTask(db: DB, user: UserRow, taskId: number): TaskResultDTO {
  const original = getTaskRow(db, taskId);
  requireProjectRole(db, user, original.project_id, "editor");
  return db.transaction(() => {
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, original.project_id);
    const now = nowISO();
    const insertCopy = (src: TaskRow, patch: Partial<TaskRow>): number => {
      const row: TaskRow = {
        ...src,
        ...patch,
        id: null as unknown as number, // assigned by the database
        link_group_id: null,
        status: "todo",
        completed_at: null,
        quadrant_set_at: now,
        created_at: now,
        updated_at: now,
      };
      insertTaskRow(db, row);
      const id = Number(db.prepare("SELECT last_insert_rowid()").pluck().get());
      writeAudit(db, user.id, batchId, "task_created", "task", id, null, getTaskRow(db, id));
      copyTaskTags(db, user.id, batchId, src.id, id, src.project_id);
      return id;
    };

    // Insert after the original: planOrder with a stand-in id shifts the later siblings down.
    const { at, moves } = planOrder(db, original.phase_id, -1, original.order_index + 1, original.parent_id);
    const copyId = insertCopy(original, { title: copyTitle(original.title), order_index: at });
    if (original.parent_id === null) {
      // A linked card's sub-tasks are the shared ones; the copy gets its own, in the copy's phase and dates.
      const children = db
        .prepare("SELECT * FROM tasks WHERE parent_id = ? ORDER BY order_index, id")
        .all(subtaskHolderId(db, original)) as TaskRow[];
      children.forEach((child, i) =>
        insertCopy(child, {
          parent_id: copyId,
          order_index: i,
          phase_id: original.phase_id,
          start_date: original.start_date,
          due_date: original.due_date,
        }),
      );
    }
    applySiblingOrder(db, user.id, batchId, moves);
    const result = completePhaseWrite(w, { touched: [original.phase_id], shiftFrom: [original.phase_id] });
    return { task: toTaskDTOs(db, [getTaskRow(db, copyId)])[0]!, ...result, batchId };
  })();
}

/**
 * Copies a top-level task like Duplicate, except that the copy shares the original's sub-tasks
 * and tags (it joins, or creates, the original's link group). It lands right after the original
 * in the same phase, otherwise at the end of the chosen phase of the same project; dates that fall
 * outside a populated target phase shift to start at the phase start, keeping the duration.
 */
export function linkedDuplicateTask(db: DB, user: UserRow, taskId: number, input: unknown): TaskResultDTO {
  const data = taskLinkedDuplicateSchema.parse(input ?? {});
  const original = getTaskRow(db, taskId);
  requireProjectRole(db, user, original.project_id, "editor");
  if (original.parent_id !== null) throw badRequest("Sub-tasks can't be linked; link the parent task instead");
  return db.transaction(() => {
    const phase = getPhaseRow(db, data.phaseId ?? original.phase_id);
    if (phase.project_id !== original.project_id) throw badRequest("A linked duplicate stays in the same project");
    const samePhase = phase.id === original.phase_id;
    let startDate = original.start_date;
    let dueDate = original.due_date;
    if (!samePhase && phase.end_date !== null && (startDate < phase.start_date || dueDate > phase.end_date)) {
      const days = daysBetween(startDate, dueDate);
      startDate = phase.start_date;
      dueDate = addDays(startDate, days);
    }
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, original.project_id);
    const now = nowISO();
    let groupId = original.link_group_id;
    if (groupId === null) {
      groupId = createGroup(db, user.id, batchId, original);
      saveTask(db, user.id, batchId, original, { link_group_id: groupId });
    }
    const { at, moves } = samePhase
      ? planOrder(db, phase.id, -1, original.order_index + 1, null)
      : planOrder(db, phase.id, null, undefined, null);
    const row: TaskRow = {
      ...original,
      id: null as unknown as number, // assigned by the database
      link_group_id: groupId,
      phase_id: phase.id,
      order_index: at,
      title: copyTitle(original.title),
      status: "todo",
      start_date: startDate,
      due_date: dueDate,
      completed_at: null,
      quadrant_set_at: now,
      created_at: now,
      updated_at: now,
    };
    insertTaskRow(db, row);
    const copyId = Number(db.prepare("SELECT last_insert_rowid()").pluck().get());
    writeAudit(db, user.id, batchId, "task_created", "task", copyId, null, getTaskRow(db, copyId));
    copyTaskTags(db, user.id, batchId, original.id, copyId, original.project_id);
    // The new card starts To do on every shared sub-task.
    const holderId = subtaskHolderId(db, getTaskRow(db, original.id));
    for (const child of db.prepare("SELECT id FROM tasks WHERE parent_id = ?").pluck().all(holderId) as number[]) {
      seedCardStatuses(db, user.id, batchId, original.project_id, child, [copyId]);
    }
    applySiblingOrder(db, user.id, batchId, moves);
    const result = completePhaseWrite(w, { touched: [original.phase_id, phase.id], shiftFrom: [phase.id] });
    return { task: toTaskDTOs(db, [getTaskRow(db, copyId)])[0]!, ...result, batchId };
  })();
}

/**
 * Takes a card out of its link group: it gets its own copies of the shared sub-tasks (status and
 * fields kept) and the other cards keep theirs. A group left with one card dissolves.
 */
export function unlinkTask(db: DB, user: UserRow, taskId: number): TaskResultDTO {
  const task = getTaskRow(db, taskId);
  requireProjectRole(db, user, task.project_id, "editor");
  if (task.link_group_id === null) throw badRequest("This task isn't linked");
  return db.transaction(() => {
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, task.project_id);
    const touched = detachFromGroup(db, user.id, batchId, task, { copyChildren: true });
    const result = completePhaseWrite(w, { touched: [task.phase_id, ...touched] });
    return { task: toTaskDTOs(db, [getTaskRow(db, taskId)])[0]!, ...result, batchId };
  })();
}

export function updateTask(db: DB, user: UserRow, taskId: number, input: unknown): TaskResultDTO {
  const data = taskUpdateSchema.parse(input);
  const before = getTaskRow(db, taskId);
  requireProjectRole(db, user, before.project_id, "editor");
  return db.transaction(() => {
    // `forCardId`: a linked card's own status of a shared sub-task. The holder's status is the
    // sub-task row's own, so for the holder it behaves like a plain update.
    let cardTarget: { cardId: number; current: { status: TaskStatus; completed_at: string | null } } | null = null;
    if (data.forCardId !== undefined) {
      const parent = before.parent_id === null ? undefined : getTaskRow(db, before.parent_id);
      const group = parent && parent.link_group_id !== null ? getGroupRow(db, parent.link_group_id) : undefined;
      if (!parent || !group || group.holder_task_id !== parent.id) {
        throw badRequest("forCardId only applies to a sub-task shared by linked cards");
      }
      if (!linkedMemberRows(db, parent).some((m) => m.id === data.forCardId)) throw badRequest("That card isn't linked to this sub-task");
      if (data.forCardId !== parent.id) cardTarget = { cardId: data.forCardId, current: cardStatusOf(db, data.forCardId, before) };
    }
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
    const baseStatus = cardTarget ? cardTarget.current.status : before.status;
    const status = data.status ?? baseStatus;
    // To-do gate: a blocked phase's tasks can't leave To do, and started work can't move into one.
    // A linked card's own entry is gated by the phase of that card, not of the holder's shared row.
    const gatePhase = cardTarget ? getPhaseRow(db, getTaskRow(db, cardTarget.cardId).phase_id) : phase;
    if (status !== "todo" && (baseStatus === "todo" || phaseChanged)) requireUnblocked(db, gatePhase);
    // A linked card brings its own sub-task statuses (it owns no rows when it isn't the holder).
    const startedShared =
      phaseChanged &&
      (db.prepare("SELECT COUNT(*) FROM subtask_card_status WHERE card_id = ? AND status <> 'todo'").pluck().get(taskId) as number) > 0;
    if (children.some((c) => c.status !== "todo") || startedShared) requireUnblocked(db, phase);
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, before.project_id);

    const patch: Partial<TaskRow> = {};
    if (data.title !== undefined) patch.title = data.title;
    if (data.description !== undefined) patch.description = data.description;
    if (data.ownerId !== undefined) patch.owner_id = data.ownerId;
    if (data.status !== undefined && !cardTarget) patch.status = data.status;
    patch.start_date = startDate;
    patch.due_date = dueDate;

    const quadrantChanged = data.quadrant !== undefined && data.quadrant !== before.eisenhower_quadrant;
    if (quadrantChanged) {
      patch.eisenhower_quadrant = data.quadrant!;
      patch.quadrant_set_at = nowISO();
    }
    if (!cardTarget) Object.assign(patch, completionPatch(before, { status }));

    const reorder = phaseChanged || data.orderIndex !== undefined;
    const order = reorder
      ? planOrder(db, phase.id, taskId, data.orderIndex, before.parent_id)
      : null;
    if (phaseChanged) patch.phase_id = phase.id;
    if (order) patch.order_index = order.at;

    const unchanged = (Object.keys(patch) as (keyof TaskRow)[]).every((k) => patch[k] === before[k]);
    const after = unchanged ? before : saveTask(db, user.id, batchId, before, patch);
    if (cardTarget && data.status !== undefined) {
      const { current } = cardTarget;
      const completed = completionPatch(current, { status: data.status }).completed_at;
      writeCardStatus(db, user.id, batchId, before.project_id, cardTarget.cardId, taskId, {
        status: data.status,
        completed_at: completed === undefined ? current.completed_at : completed,
      });
    }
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
    return { task: toTaskDTOs(db, [getTaskRow(db, taskId)])[0]!, ...result, batchId };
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
    // A linked card hands the shared sub-tasks to another member instead of deleting them, and
    // leaves the group (which dissolves when one card remains).
    const touchedByUnlink = detachFromGroup(db, user.id, batchId, before, { copyChildren: false, keepRow: true });
    const children = (
      before.link_group_id === null ? db.prepare("SELECT * FROM tasks WHERE parent_id = ? ORDER BY order_index, id").all(taskId) : []
    ) as TaskRow[];
    for (const child of children) {
      auditTaskSubscribersRemoved(db, user.id, batchId, child);
      deleteCardStatusesOf(db, user.id, batchId, child.project_id, child.id);
      db.prepare("DELETE FROM tasks WHERE id = ?").run(child.id);
      writeAudit(db, user.id, batchId, "task_deleted", "task", child.id, child, null);
    }
    auditTaskSubscribersRemoved(db, user.id, batchId, before);
    // A deleted shared sub-task takes every card's status of it along.
    deleteCardStatusesOf(db, user.id, batchId, before.project_id, taskId);
    db.prepare("DELETE FROM tasks WHERE id = ?").run(taskId);
    writeAudit(db, user.id, batchId, "task_deleted", "task", taskId, before, null);
    applySiblingOrder(db, user.id, batchId, planOrder(db, before.phase_id, null, undefined, before.parent_id).moves);
    // Deleting the last open task can complete the phase and unblock its successors.
    return { ...completePhaseWrite(w, { touched: [before.phase_id, ...touchedByUnlink] }), batchId };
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
  return toTaskDTOs(db, [row])[0]!;
}

export function listProjectTasks(db: DB, user: UserRow, projectId: number): TaskDTO[] {
  requireProjectRole(db, user, projectId, "viewer");
  return toTaskDTOs(
    db,
    db.prepare("SELECT * FROM tasks WHERE project_id = ? ORDER BY phase_id, order_index, id").all(projectId) as TaskRow[],
  );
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
                         OR t.project_id IN (SELECT project_id FROM subscribers WHERE user_id = @user)
                         OR t.project_id IN (SELECT id FROM projects WHERE personal_owner_id = @user))
         AND (@quadrant IS NULL OR t.eisenhower_quadrant = @quadrant)
         AND (@project IS NULL OR t.project_id = @project)
         AND (@owner IS NULL OR t.owner_id = @owner)
         AND (@project IS NOT NULL OR t.project_id NOT IN (SELECT id FROM projects WHERE personal_owner_id IS NOT NULL))
       ORDER BY t.project_id, t.phase_id, t.order_index, t.id`,
    )
    .all({
      admin: isAdmin ? 1 : 0,
      user: user.id,
      quadrant: filter.quadrant ?? null,
      project: filter.projectId ?? null,
      owner: filter.ownerId ?? null,
    }) as TaskRow[];
  const dtos = toTaskDTOs(db, rows);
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
      `SELECT t.*, p.name AS project_name, (p.personal_owner_id IS NOT NULL) AS is_personal
       FROM tasks t JOIN projects p ON p.id = t.project_id
       WHERE t.owner_id = @user AND t.eisenhower_quadrant = 'do' AND t.status <> 'done'
         AND (p.personal_owner_id = @user
              OR (p.personal_owner_id IS NULL
                  AND (@admin = 1 OR t.project_id IN (SELECT project_id FROM project_members WHERE user_id = @user)
                                    OR t.project_id IN (SELECT project_id FROM subscribers WHERE user_id = @user))))
       ORDER BY t.due_date, t.id`,
    )
    .all({ user: user.id, admin: isAdmin ? 1 : 0 }) as (TaskRow & { project_name: string; is_personal: number })[];
  const tags = loadTaskTagIds(db, rows.map((r) => r.id));
  const links = loadLinkInfo(db, rows);
  const statuses = loadCardStatuses(db, rows);
  return rows.map(({ project_name, is_personal, ...row }) => ({
    ...toTaskDTO(row, tags.get(row.id) ?? [], undefined, row.link_group_id === null ? undefined : links.get(row.link_group_id), statuses.get(row.id)),
    projectName: project_name,
    isPersonal: is_personal === 1,
  }));
}
