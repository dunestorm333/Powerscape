import { randomUUID } from "node:crypto";
import {
  taskCreateSchema,
  taskUpdateSchema,
  copyTitle,
  type PinnedTaskDTO,
  type Quadrant,
  type TaskDTO,
  type TaskStatus,
} from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";
import { badRequest } from "../errors.js";
import { requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite, requireUnblocked, type PhaseScheduleResult } from "./phaseSchedule.js";
import { copyTaskTags } from "./tagService.js";
import { notify } from "./notificationService.js";
import { auditTaskSubscribersRemoved } from "./subscriberService.js";
import {
  applySiblingOrder,
  insertAuditedTask,
  leaveLinked,
  ownerOk,
  planOrder,
  saveTask,
  linkedPartner,
  twinOf,
} from "./taskCore.js";
import {
  completionPatch,
  getPhaseRow,
  getTaskRow,
  loadLinkedPartners,
  loadTaskTagIds,
  toTaskDTO,
  toTaskDTOs,
  type TaskRow,
} from "./phaseService.js";
import { workspaceNow } from "./workspaceTime.js";

/**
 * `phases`: every phase whose tasks, progress, schedule or blocked state this change touched.
 * `phaseChanges`/`reminderChanges`: phases (and their reminders) moved by the change, if any.
 */
export interface TaskResultDTO extends PhaseScheduleResult {
  task: TaskDTO;
  batchId: string;
}

export interface TaskDeleteResult extends PhaseScheduleResult {
  batchId: string;
}

// Re-exported for the callers that used to import them from here.
export { applySiblingOrder, ownerOk, planOrder, saveTask } from "./taskCore.js";

/** A Done task that gains an open sub-task (or has one reopened) falls back to Review. */
function reopenDoneParent(db: DB, userId: number, batchId: string, parentId: number | null): void {
  if (parentId === null) return;
  const parent = getTaskRow(db, parentId);
  if (parent.status !== "done") return;
  saveTask(db, userId, batchId, parent, { status: "review", ...completionPatch(parent, { status: "review" }) });
}

const fresh = (row: TaskRow): TaskRow => ({ ...row, id: null as unknown as number });

export function createTask(db: DB, user: UserRow, projectId: number, input: unknown): TaskResultDTO {
  const data = taskCreateSchema.parse(input);
  requireProjectRole(db, user, projectId, "editor");
  return db.transaction(() => {
    const phase = getPhaseRow(db, data.phaseId);
    if (phase.project_id !== projectId) throw badRequest("That phase belongs to a different project");
    let parent: TaskRow | null = null;
    if (data.parentId !== undefined) {
      parent = getTaskRow(db, data.parentId);
      if (parent.project_id !== projectId) throw badRequest("That parent task belongs to a different project");
      if (parent.parent_id !== null) throw badRequest("Sub-tasks can't have sub-tasks");
      if (parent.phase_id !== phase.id) throw badRequest("A sub-task stays in its parent's phase");
      if (data.status !== "todo" && data.status !== "done") throw badRequest("Sub-tasks are either To do or Done");
      if (data.reminderAt !== undefined && data.reminderAt !== null) throw badRequest("Sub-tasks don't have a reminder");
    }
    const ownerId = data.ownerId ?? user.id;
    ownerOk(db, projectId, ownerId);
    if (data.status !== "todo") requireUnblocked(db, phase);
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, projectId);

    const now = nowISO();
    const parentId = parent?.id ?? null;
    const { at, moves } = planOrder(db, phase.id, null, undefined, parentId);
    const base: Omit<TaskRow, "id"> = {
      project_id: projectId,
      phase_id: phase.id,
      parent_id: parentId,
      order_index: at,
      owner_id: ownerId,
      title: data.title,
      description: data.description,
      status: data.status,
      eisenhower_quadrant: data.quadrant as Quadrant,
      quadrant_set_at: now,
      reminder_at: data.reminderAt ?? null,
      reminder_sent_for: null,
      linked_id: null,
      twin_id: null,
      completed_at: null,
      created_at: now,
      updated_at: now,
    };
    Object.assign(base, completionPatch({ status: "todo" }, base));
    let created = insertAuditedTask(db, user.id, batchId, base);
    // A sub-task of a linked sub-tasks card is mirrored into the other section (To do there).
    const partner = parent ? linkedPartner(db, parent) : undefined;
    if (partner) {
      const mirror = planOrder(db, partner.phase_id, null, undefined, partner.id);
      const twin = insertAuditedTask(db, user.id, batchId, { ...base, parent_id: partner.id, order_index: mirror.at, status: "todo", completed_at: null, twin_id: created.id });
      created = saveTask(db, user.id, batchId, created, { twin_id: twin.id });
    }
    if (data.status === "todo") {
      reopenDoneParent(db, user.id, batchId, parent?.id ?? null);
      reopenDoneParent(db, user.id, batchId, partner?.id ?? null);
    }
    applySiblingOrder(db, user.id, batchId, moves);
    // A new open task in a completed phase re-blocks its successors.
    const result = completePhaseWrite(w, { touched: [phase.id] });
    return { task: toTaskDTOs(db, [getTaskRow(db, created.id)])[0]!, ...result, batchId };
  })();
}

/**
 * Inserts a copy of a task (keeping description, owner, quadrant, reminder and tags; fresh status,
 * no linked sub-tasks) and returns it. The copies start again at To do, not completed.
 */
export function insertCopy(db: DB, userId: number, batchId: string, src: TaskRow, patch: Partial<TaskRow>): TaskRow {
  const now = nowISO();
  const copy = insertAuditedTask(db, userId, batchId, {
    ...fresh(src),
    ...patch,
    linked_id: null,
    twin_id: null,
    reminder_sent_for: null,
    status: "todo",
    completed_at: null,
    quadrant_set_at: now,
    created_at: now,
    updated_at: now,
  });
  copyTaskTags(db, userId, batchId, src.id, copy.id, src.project_id);
  return copy;
}

/**
 * Copies a task (or a sub-task) with its sub-tasks and tags, directly after the original among
 * its siblings. The copies start fresh (To do, not completed); subscriber overrides and history
 * are not copied. Duplicating a sub-task of a linked sub-tasks card adds the copy to the other section too.
 * One audit batch, so one undo removes everything.
 */
export function duplicateTask(db: DB, user: UserRow, taskId: number): TaskResultDTO {
  const original = getTaskRow(db, taskId);
  requireProjectRole(db, user, original.project_id, "editor");
  return db.transaction(() => {
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, original.project_id);

    // Insert after the original: planOrder with a stand-in id shifts the later siblings down.
    const { at, moves } = planOrder(db, original.phase_id, -1, original.order_index + 1, original.parent_id);
    let copy = insertCopy(db, user.id, batchId, original, { title: copyTitle(original.title), order_index: at });
    if (original.parent_id === null) {
      const children = db.prepare("SELECT * FROM tasks WHERE parent_id = ? ORDER BY order_index, id").all(taskId) as TaskRow[];
      children.forEach((child, i) => insertCopy(db, user.id, batchId, child, { parent_id: copy.id, order_index: i }));
    } else {
      const twin = twinOf(db, original);
      if (twin) {
        const mirror = planOrder(db, twin.phase_id, -1, twin.order_index + 1, twin.parent_id);
        const twinCopy = insertCopy(db, user.id, batchId, twin, { title: copyTitle(twin.title), order_index: mirror.at });
        applySiblingOrder(db, user.id, batchId, mirror.moves);
        saveTask(db, user.id, batchId, twinCopy, { twin_id: copy.id });
        copy = saveTask(db, user.id, batchId, copy, { twin_id: twinCopy.id });
        reopenDoneParent(db, user.id, batchId, twin.parent_id);
      }
      reopenDoneParent(db, user.id, batchId, original.parent_id);
    }
    applySiblingOrder(db, user.id, batchId, moves);
    const result = completePhaseWrite(w, { touched: [original.phase_id] });
    return { task: toTaskDTOs(db, [getTaskRow(db, copy.id)])[0]!, ...result, batchId };
  })();
}

/**
 * Promotes a sub-task to a top-level task, directly after its former parent among the phase's
 * top-level tasks. It keeps its title, description, owner, quadrant (and quadrant_set_at), status
 * and completed_at, tags and subscriber overrides; its simple To do / Done status maps directly
 * onto the full four-step one, and it can be set to in_progress / review like any task from then
 * on. Sub-tasks have no reminder, so it keeps having none. Phases own their dates now, so the
 * phase's dates are untouched. A mirrored sub-task of a linked sub-tasks card has to be unlinked
 * on the card first. One audit batch, so one undo puts it back under its parent.
 */
export function promoteTask(db: DB, user: UserRow, taskId: number): TaskResultDTO {
  const sub = getTaskRow(db, taskId);
  requireProjectRole(db, user, sub.project_id, "editor");
  if (sub.parent_id === null) throw badRequest("Only a sub-task can be promoted");
  const parent = getTaskRow(db, sub.parent_id);
  // Any sub-task of a linked sub-tasks card has a twin; the parent check covers a card whose
  // mirrors were somehow left behind.
  if (twinOf(db, sub) || linkedPartner(db, parent)) {
    throw badRequest("This sub-task is mirrored by a linked sub-tasks card — use 'Unlink sub-tasks' on the card first");
  }
  return db.transaction(() => {
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, sub.project_id);
    // Land directly after the former parent among the phase's top-level tasks: planOrder with the
    // task as the mover shifts the later siblings down.
    const { at, moves } = planOrder(db, sub.phase_id, taskId, parent.order_index + 1, null);
    saveTask(db, user.id, batchId, sub, { parent_id: null, order_index: at });
    applySiblingOrder(db, user.id, batchId, moves);
    const result = completePhaseWrite(w, { touched: [sub.phase_id] });
    return { task: toTaskDTOs(db, [getTaskRow(db, taskId)])[0]!, ...result, batchId };
  })();
}

export function updateTask(db: DB, user: UserRow, taskId: number, input: unknown): TaskResultDTO {
  const data = taskUpdateSchema.parse(input);
  const before = getTaskRow(db, taskId);
  requireProjectRole(db, user, before.project_id, "editor");
  return db.transaction(() => {
    const isSub = before.parent_id !== null;
    const partner = isSub ? undefined : linkedPartner(db, before);
    const twin = isSub ? twinOf(db, before) : undefined;
    if (isSub && data.reminderAt !== undefined && data.reminderAt !== null) throw badRequest("Sub-tasks don't have a reminder");
    if (isSub && data.applyToLinked !== undefined) throw badRequest("applyToLinked only applies to a linked sub-tasks card");
    if (data.applyToLinked && !partner) throw badRequest("This task has no linked sub-tasks");

    const touched = new Set([before.phase_id]);
    const phaseChanged = data.phaseId !== undefined && data.phaseId !== before.phase_id;
    const phase = phaseChanged ? getPhaseRow(db, data.phaseId!) : getPhaseRow(db, before.phase_id);
    if (phase.project_id !== before.project_id) throw badRequest("That phase belongs to a different project");
    touched.add(phase.id);

    if (data.ownerId !== undefined && data.ownerId !== before.owner_id) ownerOk(db, before.project_id, data.ownerId);
    // Delegate always hands the task to someone else: the move needs a new owner in the same request.
    const toDelegate = data.quadrant === "delegate" && before.eisenhower_quadrant !== "delegate";
    if (toDelegate && (data.ownerId === undefined || data.ownerId === before.owner_id)) {
      throw badRequest("Choose another member to delegate this task to");
    }
    if (isSub && phaseChanged) throw badRequest("A sub-task stays in its parent's phase");
    if (isSub && data.status !== undefined && data.status !== "todo" && data.status !== "done") {
      throw badRequest("Sub-tasks are either To do or Done");
    }
    // A parent task can only be completed once all of its sub-tasks are.
    if (!isSub && data.status === "done" && before.status !== "done") {
      const open = db.prepare("SELECT COUNT(*) FROM tasks WHERE parent_id = ? AND status <> 'done'").pluck().get(taskId) as number;
      if (open > 0) throw badRequest("Complete all sub-tasks before completing this task");
    }
    // A linked sub-tasks card moves as one: both tasks and all their sub-tasks.
    const movers = partner ? [before, partner] : [before];
    const children = phaseChanged
      ? (db
          .prepare(`SELECT * FROM tasks WHERE parent_id IN (${movers.map(() => "?").join(",")}) ORDER BY order_index, id`)
          .all(...movers.map((m) => m.id)) as TaskRow[])
      : [];
    const status = data.status ?? before.status;
    // To-do gate: a blocked phase's tasks can't leave To do, and started work can't move into one.
    if (status !== "todo" && (before.status === "todo" || phaseChanged)) requireUnblocked(db, phase);
    if (phaseChanged && ((partner !== undefined && partner.status !== "todo") || children.some((c) => c.status !== "todo"))) {
      requireUnblocked(db, phase);
    }
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, before.project_id);

    const patch: Partial<TaskRow> = {};
    if (data.title !== undefined) patch.title = data.title;
    if (data.description !== undefined) patch.description = data.description;
    if (data.ownerId !== undefined) patch.owner_id = data.ownerId;
    if (data.status !== undefined) patch.status = data.status;
    const quadrantChanged = data.quadrant !== undefined && data.quadrant !== before.eisenhower_quadrant;
    if (quadrantChanged) {
      patch.eisenhower_quadrant = data.quadrant!;
      patch.quadrant_set_at = nowISO();
    }
    if (data.reminderAt !== undefined && data.reminderAt !== before.reminder_at) {
      patch.reminder_at = data.reminderAt;
      // A changed reminder (or none) arms the notification again.
      patch.reminder_sent_for = null;
    }
    Object.assign(patch, completionPatch(before, { status }));

    const reorder = phaseChanged || data.orderIndex !== undefined;
    const order = reorder ? planOrder(db, phase.id, taskId, data.orderIndex, before.parent_id, partner?.id ?? null) : null;
    if (phaseChanged) patch.phase_id = phase.id;
    if (order) patch.order_index = order.at;

    const unchanged = (Object.keys(patch) as (keyof TaskRow)[]).every((k) => patch[k] === before[k]);
    const after = unchanged ? before : saveTask(db, user.id, batchId, before, patch);
    if (order) applySiblingOrder(db, user.id, batchId, order.moves);
    if (phaseChanged) {
      if (partner) saveTask(db, user.id, batchId, getTaskRow(db, partner.id), { phase_id: phase.id, order_index: order!.at + 1 });
      // Their sub-tasks go with them.
      for (const child of children) saveTask(db, user.id, batchId, getTaskRow(db, child.id), { phase_id: phase.id });
      applySiblingOrder(db, user.id, batchId, planOrder(db, before.phase_id, null, undefined).moves);
    } else if (order && partner) {
      saveTask(db, user.id, batchId, getTaskRow(db, partner.id), { order_index: order.at + 1 });
    }

    // Reopening a sub-task sends its Done task back to Review.
    if (isSub && before.status === "done" && status === "todo") reopenDoneParent(db, user.id, batchId, before.parent_id);

    // Replicated sub-task edits: the other section's twin follows (but keeps its own status).
    if (twin) {
      const mirrored: Partial<TaskRow> = {};
      if (data.title !== undefined) mirrored.title = data.title;
      if (data.description !== undefined) mirrored.description = data.description;
      if (data.ownerId !== undefined) mirrored.owner_id = data.ownerId;
      if (quadrantChanged) {
        mirrored.eisenhower_quadrant = data.quadrant!;
        mirrored.quadrant_set_at = patch.quadrant_set_at!;
      }
      if (Object.keys(mirrored).length > 0) saveTask(db, user.id, batchId, twin, mirrored);
      if (data.orderIndex !== undefined) {
        const mirror = planOrder(db, twin.phase_id, twin.id, data.orderIndex, twin.parent_id);
        saveTask(db, user.id, batchId, getTaskRow(db, twin.id), { order_index: mirror.at });
        applySiblingOrder(db, user.id, batchId, mirror.moves);
      }
    }

    // Dropping a linked sub-tasks card on a dock target applies it to both sections.
    const delegated: { task: TaskRow; fromUserId: number }[] = [];
    if (data.ownerId !== undefined && data.ownerId !== before.owner_id) delegated.push({ task: after, fromUserId: before.owner_id });
    if (data.applyToLinked && partner) {
      const current = getTaskRow(db, partner.id);
      const mirrored: Partial<TaskRow> = {};
      if (data.quadrant !== undefined && data.quadrant !== current.eisenhower_quadrant) {
        mirrored.eisenhower_quadrant = data.quadrant;
        mirrored.quadrant_set_at = patch.quadrant_set_at ?? nowISO();
      }
      if (data.ownerId !== undefined && data.ownerId !== current.owner_id) {
        ownerOk(db, current.project_id, data.ownerId);
        mirrored.owner_id = data.ownerId;
      }
      if (Object.keys(mirrored).length > 0) {
        const saved = saveTask(db, user.id, batchId, current, mirrored);
        if (mirrored.owner_id !== undefined) delegated.push({ task: saved, fromUserId: current.owner_id });
      }
    }
    if (delegated.length > 0) {
      const project = db.prepare("SELECT id, name FROM projects WHERE id = ?").get(before.project_id) as { id: number; name: string };
      for (const { task, fromUserId } of delegated) {
        notify(
          db,
          [task.owner_id],
          {
            type: "task_delegated",
            entityType: "task",
            entityId: task.id,
            payload: {
              projectId: project.id,
              projectName: project.name,
              taskId: task.id,
              taskTitle: task.title,
              quadrant: task.eisenhower_quadrant,
              fromUserId,
            },
          },
          { exceptUserId: user.id },
        );
      }
    }
    const result = completePhaseWrite(w, { touched });
    return { task: toTaskDTOs(db, [getTaskRow(db, taskId)])[0]!, ...result, batchId };
  })();
}

export function deleteTask(db: DB, user: UserRow, taskId: number): TaskDeleteResult {
  const before = getTaskRow(db, taskId);
  requireProjectRole(db, user, before.project_id, "editor");
  return db.transaction(() => {
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, before.project_id);
    // Deleting one section leaves the other as an ordinary card.
    if (before.parent_id === null) leaveLinked(db, user.id, batchId, before);
    // Its sub-tasks are deleted first, each audited, so undo (which runs backwards) restores the
    // parent before them. Subscriber overrides go with their task (cascade); audit them too.
    const children = db.prepare("SELECT * FROM tasks WHERE parent_id = ? ORDER BY order_index, id").all(taskId) as TaskRow[];
    for (const child of children) {
      auditTaskSubscribersRemoved(db, user.id, batchId, child);
      db.prepare("DELETE FROM tasks WHERE id = ?").run(child.id);
      writeAudit(db, user.id, batchId, "task_deleted", "task", child.id, child, null);
    }
    // A sub-task of a linked sub-tasks card is deleted from the other section as well.
    const twin = before.parent_id !== null ? twinOf(db, before) : undefined;
    const removed = twin ? [before, twin] : [before];
    for (const row of removed) {
      const current = getTaskRow(db, row.id);
      auditTaskSubscribersRemoved(db, user.id, batchId, current);
      db.prepare("DELETE FROM tasks WHERE id = ?").run(row.id);
      writeAudit(db, user.id, batchId, "task_deleted", "task", row.id, current, null);
    }
    for (const row of removed) {
      applySiblingOrder(db, user.id, batchId, planOrder(db, row.phase_id, null, undefined, row.parent_id).moves);
    }
    // Deleting the last open task can complete the phase and unblock its successors.
    return { ...completePhaseWrite(w, { touched: [before.phase_id] }), batchId };
  })();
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
 * ordered by reminder (earliest first, tasks without one last). Pinning follows from the quadrant
 * and owner alone, so a task leaves the list when it is done, moved out of Do, deleted or
 * reassigned, with nothing to keep in sync.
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
       ORDER BY t.reminder_at IS NULL, t.reminder_at, t.id`,
    )
    .all({ user: user.id, admin: isAdmin ? 1 : 0 }) as (TaskRow & { project_name: string; is_personal: number })[];
  const tags = loadTaskTagIds(db, rows.map((r) => r.id));
  const partners = loadLinkedPartners(db, rows);
  const now = workspaceNow();
  return rows.map(({ project_name, is_personal, ...row }) => ({
    ...toTaskDTO(row, tags.get(row.id) ?? [], now, partners.get(row.id) ?? null),
    projectName: project_name,
    isPersonal: is_personal === 1,
  }));
}
