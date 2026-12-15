import { randomUUID } from "node:crypto";
import {
  taskCreateSchema,
  taskNestSchema,
  taskPromoteSchema,
  taskUpdateSchema,
  copyTitle,
  type PinnedTaskDTO,
  type TaskDTO,
} from "@powerscape/shared";
import { nowISO, readTransaction, transaction, type DB } from "../db/postgres.js";
import { badRequest, notFound } from "../errors.js";
import { entersWorkspace, requireProjectRole, visibleProjectSql } from "./accessService.js";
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
  linkRootOf,
  linkedPartners,
  twinsOf,
} from "./taskCore.js";
import {
  backlogProjects,
  taskProjectContext,
  completionPatch,
  getPhaseRow,
  getTaskRow,
  loadLinkGroups,
  loadTaskTagIds,
  taskDTO,
  toTaskDTO,
  toTaskDTOs,
  type TaskRow,
} from "./phaseService.js";
import { loadCommentSummaries } from "./commentSummary.js";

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
export async function reopenDoneParent(db: DB, userId: number, batchId: string, parentId: number | null): Promise<void> {
  if (parentId === null) return;
  const parent = await getTaskRow(db, parentId);
  if (parent.status !== "done") return;
  await saveTask(db, userId, batchId, parent, { status: "review", ...completionPatch(parent, { status: "review" }) });
}

/** Priority belongs to top-level tasks. */
export const SUBTASK_PRIORITY = "Sub-tasks don't have a priority";

const fresh = (row: TaskRow): TaskRow => ({ ...row, id: null as unknown as number });

const children = (db: DB, parentId: number) =>
  db<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${parentId} ORDER BY order_index, id`;

/**
 * Mirrors `sub`, just added to `parent`'s list, into the lists of every other card of `parent`'s
 * link group: `copy` makes each card's copy, and the copies are pointed at the root's one (the
 * entry's head). Returns the cards that got a copy; none when `parent` isn't linked.
 */
async function mirrorNewSub(
  db: DB,
  userId: number,
  batchId: string,
  parent: TaskRow,
  sub: TaskRow,
  copy: (card: TaskRow) => Promise<TaskRow>,
): Promise<TaskRow[]> {
  const partners = await linkedPartners(db, parent);
  if (partners.length === 0) return [];
  const subs = [sub];
  for (const card of partners) subs.push(await copy(card));
  await pointAtHead(db, userId, batchId, parent.linked_with_id ?? parent.id, subs);
  return partners;
}

/** Points the mirrors of one shared-list entry at the root's sub-task among them (the head), which points at nothing. */
async function pointAtHead(db: DB, userId: number, batchId: string, rootId: number, subs: readonly TaskRow[]): Promise<void> {
  const head = subs.find((s) => s.parent_id === rootId);
  for (const s of subs) {
    const twinId = s.id === head?.id ? null : (head?.id ?? null);
    const row = await getTaskRow(db, s.id);
    if (row.twin_id !== twinId) await saveTask(db, userId, batchId, row, { twin_id: twinId });
  }
}

export async function createTask(db: DB, user: UserRow, projectId: number, input: unknown): Promise<TaskResultDTO> {
  const data = taskCreateSchema.parse(input);
  return transaction(db, async (tx) => {
    await requireProjectRole(tx, user, projectId, "editor");
    const phase = await getPhaseRow(tx, data.phaseId);
    if (phase.project_id !== projectId) throw badRequest("That phase belongs to a different project");
    let parent: TaskRow | null = null;
    if (data.parentId !== undefined) {
      parent = await getTaskRow(tx, data.parentId);
      if (parent.project_id !== projectId) throw badRequest("That parent task belongs to a different project");
      if (parent.parent_id !== null) throw badRequest("Sub-tasks can't have sub-tasks");
      if (parent.phase_id !== phase.id) throw badRequest("A sub-task stays in its parent's phase");
      if (data.status !== "todo" && data.status !== "done") throw badRequest("Sub-tasks are either To do or Done");
      if (data.reminderAt !== undefined && data.reminderAt !== null) throw badRequest("Sub-tasks don't have a reminder");
      if (data.priority !== undefined && data.priority !== null) throw badRequest(SUBTASK_PRIORITY);
    }
    const ownerId = data.ownerId ?? user.id;
    await ownerOk(tx, projectId, ownerId);
    if (data.status !== "todo") await requireUnblocked(tx, phase);
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, projectId);

    const now = nowISO();
    const parentId = parent?.id ?? null;
    const { at, moves } = await planOrder(tx, phase.id, null, undefined, parentId);
    const base: Omit<TaskRow, "id"> = {
      project_id: projectId,
      phase_id: phase.id,
      parent_id: parentId,
      order_index: at,
      owner_id: ownerId,
      title: data.title,
      description: data.description,
      status: data.status,
      priority: data.priority ?? null,
      is_pinned: false,
      reminder_at: data.reminderAt ?? null,
      reminder_sent_for: null,
      linked_with_id: null,
      twin_id: null,
      completed_at: null,
      archived_at: null,
      created_at: now,
      updated_at: now,
    };
    Object.assign(base, completionPatch({ status: "todo" }, base));
    let created = await insertAuditedTask(tx, user.id, batchId, base);
    // A sub-task of a linked task is mirrored into the other linked cards' lists (To do there).
    const partners = parent
      ? await mirrorNewSub(tx, user.id, batchId, parent, created, async (card) => {
          const mirror = await planOrder(tx, card.phase_id, null, undefined, card.id);
          return insertAuditedTask(tx, user.id, batchId, {
            ...base,
            parent_id: card.id,
            phase_id: card.phase_id,
            order_index: mirror.at,
            status: "todo",
            completed_at: null,
          });
        })
      : [];
    if (partners.length > 0) created = await getTaskRow(tx, created.id);
    if (data.status === "todo") await reopenDoneParent(tx, user.id, batchId, parent?.id ?? null);
    for (const card of partners) await reopenDoneParent(tx, user.id, batchId, card.id);
    await applySiblingOrder(tx, user.id, batchId, moves);
    // Giving a new task to someone else tells them, like handing over an existing one.
    if (ownerId !== user.id) {
      const [project] = await tx<{ id: number; name: string; is_backlog: boolean }[]>`
        SELECT id, name, is_backlog FROM projects WHERE id = ${projectId}`;
      await notify(
        tx,
        [ownerId],
        {
          type: "task_delegated",
          entityType: "task",
          entityId: created.id,
          payload: {
            projectId,
            projectName: project!.name,
            taskId: created.id,
            taskTitle: created.title,
            isBacklog: project!.is_backlog,
            fromUserId: null,
          },
        },
        { exceptUserId: user.id },
      );
    }
    // A new open task in a completed phase re-blocks its successors.
    const result = await completePhaseWrite(w, { touched: [phase.id, ...partners.map((p) => p.phase_id)] });
    return { task: await taskDTO(tx, created.id), ...result, batchId };
  });
}

/**
 * Inserts a copy of a task (keeping description, owner, pin, reminder and tags; fresh status,
 * no link) and returns it. The copies start again at To do, not completed.
 */
export async function insertCopy(db: DB, userId: number, batchId: string, src: TaskRow, patch: Partial<TaskRow>): Promise<TaskRow> {
  const now = nowISO();
  const copy = await insertAuditedTask(db, userId, batchId, {
    ...fresh(src),
    ...patch,
    linked_with_id: null,
    twin_id: null,
    reminder_sent_for: null,
    status: "todo",
    completed_at: null,
    created_at: now,
    updated_at: now,
  });
  await copyTaskTags(db, userId, batchId, src.id, copy.id, src.project_id);
  return copy;
}

/**
 * Copies a task (or a sub-task) with its sub-tasks and tags, directly after the original among
 * its siblings. The copies start fresh (To do, not completed); subscriber overrides and history
 * are not copied. Duplicating a sub-task of a linked task adds the copy to every linked card's list too; a duplicate of a linked task itself is not linked.
 * One audit batch, so one undo removes everything.
 */
export async function duplicateTask(db: DB, user: UserRow, taskId: number): Promise<TaskResultDTO> {
  return transaction(db, async (tx) => {
    const original = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, original.project_id, "editor");
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, original.project_id);

    const touched = new Set([original.phase_id]);
    // Insert after the original: planOrder with a stand-in id shifts the later siblings down.
    const { at, moves } = await planOrder(tx, original.phase_id, -1, original.order_index + 1, original.parent_id);
    let copy = await insertCopy(tx, user.id, batchId, original, { title: copyTitle(original.title), order_index: at });
    if (original.parent_id === null) {
      for (const [i, child] of (await children(tx, taskId)).entries()) {
        await insertCopy(tx, user.id, batchId, child, { parent_id: copy.id, order_index: i });
      }
    } else {
      // Every mirror of it gets its own copy next to it, and the copies mirror each other.
      const copies = [copy];
      for (const twin of await twinsOf(tx, original)) {
        const mirror = await planOrder(tx, twin.phase_id, -1, twin.order_index + 1, twin.parent_id);
        copies.push(await insertCopy(tx, user.id, batchId, twin, { title: copyTitle(twin.title), order_index: mirror.at }));
        await applySiblingOrder(tx, user.id, batchId, mirror.moves);
        await reopenDoneParent(tx, user.id, batchId, twin.parent_id);
        touched.add(twin.phase_id);
      }
      if (copies.length > 1) {
        const head = original.twin_id ?? original.id;
        const [headRow] = await tx<TaskRow[]>`SELECT * FROM tasks WHERE id = ${head}`;
        await pointAtHead(tx, user.id, batchId, headRow!.parent_id!, copies);
        copy = await getTaskRow(tx, copy.id);
      }
      await reopenDoneParent(tx, user.id, batchId, original.parent_id);
    }
    await applySiblingOrder(tx, user.id, batchId, moves);
    const result = await completePhaseWrite(w, { touched: [...touched] });
    return { task: await taskDTO(tx, copy.id), ...result, batchId };
  });
}

/**
 * Promotes a sub-task to a top-level task: directly after its former parent among the phase's
 * top-level tasks, or at `orderIndex` of `phaseId` (a phase of the same board) when it is dropped
 * there. It keeps its title, description, owner, pin, status
 * and completed_at, tags and subscriber overrides; its simple To do / Done status maps directly
 * onto the full four-step one, and it can be set to in_progress / review like any task from then
 * on. Sub-tasks have no reminder, so it keeps having none. Phases own their dates now, so the
 * phase's dates are untouched. A sub-task shared with linked tasks leaves the shared list: the one
 * promoted becomes a task of its own (no longer mirrored), and its mirrors are deleted from the
 * other linked cards' lists. One audit batch, so one undo puts it back under its parent (and its
 * mirrors back in theirs).
 */
export async function promoteTask(db: DB, user: UserRow, taskId: number, input: unknown = {}): Promise<TaskResultDTO> {
  const data = taskPromoteSchema.parse(input ?? {});
  return transaction(db, async (tx) => {
    const sub = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, sub.project_id, "editor");
    if (sub.parent_id === null) throw badRequest("Only a sub-task can be promoted");
    const parent = await getTaskRow(tx, sub.parent_id);
    // A sub-task of a linked task: its mirrors in the other linked cards' lists go.
    const mirrors = await twinsOf(tx, sub);
    const phase = await getPhaseRow(tx, data.phaseId ?? sub.phase_id);
    if (phase.project_id !== sub.project_id) throw badRequest("That phase belongs to a different project");
    // A Done sub-task dropped into a blocked phase would be started work there (the To-do gate).
    if (phase.id !== sub.phase_id && sub.status !== "todo") await requireUnblocked(tx, phase);
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, sub.project_id);
    // Land at the drop, or directly after the former parent among the phase's top-level tasks:
    // planOrder with the task as the mover shifts the later siblings down.
    const index = data.orderIndex ?? (data.phaseId === undefined || data.phaseId === parent.phase_id ? parent.order_index + 1 : undefined);
    const { at, moves } = await planOrder(tx, phase.id, taskId, index, null);
    // It starts with no priority, as a sub-task has none.
    await saveTask(tx, user.id, batchId, sub, { parent_id: null, phase_id: phase.id, order_index: at, priority: null, twin_id: null });
    await applySiblingOrder(tx, user.id, batchId, moves);
    // The sub-tasks it leaves behind close the gap, keeping their order.
    await applySiblingOrder(tx, user.id, batchId, (await planOrder(tx, parent.phase_id, null, undefined, parent.id)).moves);
    // Deleted after it is saved, each audited, so undo (which runs backwards) restores them first.
    for (const mirror of mirrors) {
      const current = await getTaskRow(tx, mirror.id);
      await auditTaskSubscribersRemoved(tx, user.id, batchId, current);
      await tx`DELETE FROM tasks WHERE id = ${mirror.id}`;
      await writeAudit(tx, user.id, batchId, "task_deleted", "task", mirror.id, current, null);
      await applySiblingOrder(tx, user.id, batchId, (await planOrder(tx, mirror.phase_id, null, undefined, mirror.parent_id)).moves);
    }
    const result = await completePhaseWrite(w, { touched: [sub.phase_id, phase.id, ...mirrors.map((m) => m.phase_id)] });
    return { task: await taskDTO(tx, taskId), ...result, batchId };
  });
}

/**
 * Makes a task a sub-task of another top-level task of the same board, at `orderIndex` of its
 * sub-tasks (the end when omitted), in the new parent's phase. A top-level task loses what a
 * sub-task can't have: In progress and Review become To do (Done stays Done), and its reminder
 * and own sub-tasks (deleted, since sub-tasks are one level deep) are dropped. It keeps
 * its title, description, owner, pin and subscriber overrides (its priority goes), and its tags, which stay inert (not
 * shown as active, filtered or searched on) until it is promoted again. A sub-task given here moves to the
 * other task's list as it is. A linked task, or a sub-task mirrored in one, has to be unlinked
 * first; nesting into a linked task mirrors the new sub-task into the other linked cards' lists, as adding
 * one does. A Done parent that gains an open sub-task falls back to Review. One audit batch, so
 * one undo puts everything back.
 */
export async function nestTask(db: DB, user: UserRow, taskId: number, input: unknown): Promise<TaskResultDTO> {
  const data = taskNestSchema.parse(input ?? {});
  return transaction(db, async (tx) => {
    const task = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, task.project_id, "editor");
    if (data.parentId === taskId) throw badRequest("A task can't be its own sub-task");
    const parent = await getTaskRow(tx, data.parentId);
    if (parent.project_id !== task.project_id) throw badRequest("Tasks can only become sub-tasks within the same board");
    if (parent.parent_id !== null) throw badRequest("Sub-tasks can't have sub-tasks");
    if (parent.archived_at !== null || task.archived_at !== null) throw badRequest("Archived tasks can't be moved");
    if (task.parent_id === null && (await linkRootOf(tx, task))) {
      throw badRequest("This task shares its sub-tasks with a linked task — use 'Unlink sub-tasks' first");
    }
    if (task.parent_id !== null && (await twinsOf(tx, task)).length > 0) {
      throw badRequest("This sub-task is shared with a linked task — use 'Unlink sub-tasks' on the task first");
    }
    if (task.parent_id === data.parentId) throw badRequest("It is already a sub-task of that task");

    const status = task.status === "done" ? "done" : "todo";
    const phase = await getPhaseRow(tx, parent.phase_id);
    // A Done task moved into a blocked phase would be started work there (the To-do gate).
    if (phase.id !== task.phase_id && status !== "todo") await requireUnblocked(tx, phase);
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, task.project_id);

    // Its own sub-tasks go: sub-tasks are one level deep. Deleted first, each audited, so undo
    // (which runs backwards) restores the task as a parent before them.
    const dropped = task.parent_id === null ? await children(tx, taskId) : [];
    for (const child of dropped) {
      await auditTaskSubscribersRemoved(tx, user.id, batchId, child);
      await tx`DELETE FROM tasks WHERE id = ${child.id}`;
      await writeAudit(tx, user.id, batchId, "task_deleted", "task", child.id, child, null);
    }

    const { at, moves } = await planOrder(tx, phase.id, taskId, data.orderIndex, parent.id);
    const patch: Partial<TaskRow> = {
      parent_id: parent.id,
      phase_id: phase.id,
      order_index: at,
      status,
      priority: null,
      reminder_at: null,
      reminder_sent_for: null,
    };
    Object.assign(patch, completionPatch(task, { status }));
    const nested = await saveTask(tx, user.id, batchId, await getTaskRow(tx, taskId), patch);
    // Its tags stay, inert while it is a sub-task (matched through its parent's), and apply again if promoted.
    await applySiblingOrder(tx, user.id, batchId, moves);
    // The list it left closes the gap: the phase's top-level tasks, or its former parent's sub-tasks.
    await applySiblingOrder(tx, user.id, batchId, (await planOrder(tx, task.phase_id, null, undefined, task.parent_id)).moves);

    // Nesting into a linked task adds the sub-task to the other linked cards' lists too (To do there).
    const partners = await mirrorNewSub(tx, user.id, batchId, parent, nested, async (card) => {
      const mirror = await planOrder(tx, card.phase_id, -1, at, card.id);
      const twin = await insertCopy(tx, user.id, batchId, nested, {
        parent_id: card.id,
        phase_id: card.phase_id,
        order_index: mirror.at,
        is_pinned: false,
        reminder_at: null,
      });
      await applySiblingOrder(tx, user.id, batchId, mirror.moves);
      return twin;
    });
    for (const card of partners) await reopenDoneParent(tx, user.id, batchId, card.id);
    if (status === "todo") await reopenDoneParent(tx, user.id, batchId, parent.id);

    const touched = [task.phase_id, phase.id, ...partners.map((p) => p.phase_id)];
    const result = await completePhaseWrite(w, { touched });
    return { task: await taskDTO(tx, taskId), ...result, batchId };
  });
}

export async function updateTask(db: DB, user: UserRow, taskId: number, input: unknown): Promise<TaskResultDTO> {
  const data = taskUpdateSchema.parse(input);
  return transaction(db, async (tx) => {
    const before = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, before.project_id, "editor");
    const isSub = before.parent_id !== null;
    const twins = isSub ? await twinsOf(tx, before) : [];
    const isBacklog = (await backlogProjects(tx, [before.project_id])).has(before.project_id);
    if (isSub && data.reminderAt !== undefined && data.reminderAt !== null) throw badRequest("Sub-tasks don't have a reminder");
    if (isSub && data.priority !== undefined && data.priority !== null) throw badRequest(SUBTASK_PRIORITY);
    if (data.isPinned === true && (data.status ?? before.status) === "done") throw badRequest("Completed tasks can't be pinned");
    if (isBacklog && data.reminderAt !== undefined && data.reminderAt !== null) throw badRequest("Backlog tasks have no reminder");
    if (data.ownerId === null && !isBacklog) throw badRequest("Only backlog tasks can be unowned");

    const touched = new Set([before.phase_id]);
    const phaseChanged = data.phaseId !== undefined && data.phaseId !== before.phase_id;
    const phase = phaseChanged ? await getPhaseRow(tx, data.phaseId!) : await getPhaseRow(tx, before.phase_id);
    if (phase.project_id !== before.project_id) throw badRequest("That phase belongs to a different project");
    touched.add(phase.id);

    if (data.ownerId !== undefined && data.ownerId !== null && data.ownerId !== before.owner_id) {
      await ownerOk(tx, before.project_id, data.ownerId);
    }
    if (isSub && phaseChanged) throw badRequest("A sub-task stays in its parent's phase");
    if (isSub && data.status !== undefined && data.status !== "todo" && data.status !== "done") {
      throw badRequest("Sub-tasks are either To do or Done");
    }
    // A parent task can only be completed once all of its sub-tasks are (archived ones don't count).
    if (!isSub && data.status === "done" && before.status !== "done") {
      const [open] = await tx`SELECT 1 FROM tasks WHERE parent_id = ${taskId} AND status <> 'done' AND archived_at IS NULL LIMIT 1`;
      if (open) throw badRequest("Complete all sub-tasks before completing this task");
    }
    // Its sub-tasks move with it; a linked partner (and its list) stays where it is.
    const moved = phaseChanged ? await children(tx, taskId) : [];
    const status = data.status ?? before.status;
    // To-do gate: a blocked phase's tasks can't leave To do, and started work can't move into one.
    if (status !== "todo" && (before.status === "todo" || phaseChanged)) await requireUnblocked(tx, phase);
    if (phaseChanged && moved.some((c) => c.status !== "todo")) {
      await requireUnblocked(tx, phase);
    }
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, before.project_id);

    const patch: Partial<TaskRow> = {};
    if (data.title !== undefined) patch.title = data.title;
    if (data.description !== undefined) patch.description = data.description;
    if (data.ownerId !== undefined) patch.owner_id = data.ownerId;
    if (data.status !== undefined) patch.status = data.status;
    if (data.priority !== undefined) patch.priority = data.priority;
    if (data.isPinned !== undefined) patch.is_pinned = data.isPinned;
    // Completing a task unpins it: a completed task is never pinned.
    if (status === "done" && before.is_pinned) patch.is_pinned = false;
    if (data.reminderAt !== undefined && data.reminderAt !== before.reminder_at) {
      patch.reminder_at = data.reminderAt;
      // A changed reminder (or none) arms the notification again.
      patch.reminder_sent_for = null;
    }
    Object.assign(patch, completionPatch(before, { status }));

    const reorder = phaseChanged || data.orderIndex !== undefined;
    const order = reorder ? await planOrder(tx, phase.id, taskId, data.orderIndex, before.parent_id) : null;
    if (phaseChanged) patch.phase_id = phase.id;
    if (order) patch.order_index = order.at;

    const unchanged = (Object.keys(patch) as (keyof TaskRow)[]).every((k) => patch[k] === before[k]);
    const after = unchanged ? before : await saveTask(tx, user.id, batchId, before, patch);
    if (order) await applySiblingOrder(tx, user.id, batchId, order.moves);
    if (phaseChanged) {
      // Their sub-tasks go with them.
      for (const child of moved) await saveTask(tx, user.id, batchId, await getTaskRow(tx, child.id), { phase_id: phase.id });
      await applySiblingOrder(tx, user.id, batchId, (await planOrder(tx, before.phase_id, null, undefined)).moves);
    }

    // Reopening a sub-task sends its Done task back to Review.
    if (isSub && before.status === "done" && status === "todo") await reopenDoneParent(tx, user.id, batchId, before.parent_id);

    // Replicated sub-task edits: every mirror follows (but keeps its own status).
    for (const twin of twins) {
      const mirrored: Partial<TaskRow> = {};
      if (data.title !== undefined) mirrored.title = data.title;
      if (data.description !== undefined) mirrored.description = data.description;
      if (data.ownerId !== undefined) mirrored.owner_id = data.ownerId;
      // The pin stays on the card it was set on, so the Pinned list shows the sub-task once.
      if (Object.keys(mirrored).length > 0) await saveTask(tx, user.id, batchId, twin, mirrored);
      if (data.orderIndex !== undefined) {
        const mirror = await planOrder(tx, twin.phase_id, twin.id, data.orderIndex, twin.parent_id);
        await saveTask(tx, user.id, batchId, await getTaskRow(tx, twin.id), { order_index: mirror.at });
        await applySiblingOrder(tx, user.id, batchId, mirror.moves);
      }
    }

    const delegated: { task: TaskRow; fromUserId: number | null }[] = [];
    if (data.ownerId !== undefined && data.ownerId !== before.owner_id) delegated.push({ task: after, fromUserId: before.owner_id });
    if (delegated.length > 0) {
      const [project] = await tx<{ id: number; name: string }[]>`SELECT id, name FROM projects WHERE id = ${before.project_id}`;
      for (const { task, fromUserId } of delegated) {
        if (task.owner_id === null) continue;
        await notify(
          tx,
          [task.owner_id],
          {
            type: "task_delegated",
            entityType: "task",
            entityId: task.id,
            payload: {
              projectId: project!.id,
              projectName: project!.name,
              taskId: task.id,
              taskTitle: task.title,
              isBacklog,
              fromUserId,
            },
          },
          { exceptUserId: user.id },
        );
      }
    }
    const result = await completePhaseWrite(w, { touched });
    return { task: await taskDTO(tx, taskId), ...result, batchId };
  });
}

export async function deleteTask(db: DB, user: UserRow, taskId: number): Promise<TaskDeleteResult> {
  return transaction(db, async (tx) => {
    const before = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, before.project_id, "editor");
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, before.project_id);
    // A linked task leaves its link group first (the root dissolves it); the others keep their copies of the sub-tasks.
    const unlinked = before.parent_id === null ? await leaveLinked(tx, user.id, batchId, before) : new Set<number>();
    // Its sub-tasks are deleted first, each audited, so undo (which runs backwards) restores the
    // parent before them. Subscriber overrides go with their task (cascade); audit them too.
    for (const child of await children(tx, taskId)) {
      await auditTaskSubscribersRemoved(tx, user.id, batchId, child);
      await tx`DELETE FROM tasks WHERE id = ${child.id}`;
      await writeAudit(tx, user.id, batchId, "task_deleted", "task", child.id, child, null);
    }
    // A sub-task of a linked task is deleted from the other linked cards' lists as well.
    const removed = before.parent_id !== null ? [before, ...(await twinsOf(tx, before))] : [before];
    for (const row of removed) {
      const current = await getTaskRow(tx, row.id);
      await auditTaskSubscribersRemoved(tx, user.id, batchId, current);
      await tx`DELETE FROM tasks WHERE id = ${row.id}`;
      await writeAudit(tx, user.id, batchId, "task_deleted", "task", row.id, current, null);
    }
    for (const row of removed) {
      await applySiblingOrder(tx, user.id, batchId, (await planOrder(tx, row.phase_id, null, undefined, row.parent_id)).moves);
    }
    // Deleting the last open task can complete the phase and unblock its successors.
    const touched = [before.phase_id, ...unlinked, ...removed.map((r) => r.phase_id)];
    return { ...(await completePhaseWrite(w, { touched })), batchId };
  });
}

export async function getTask(db: DB, user: UserRow, taskId: number): Promise<TaskDTO> {
  const row = await getTaskRow(db, taskId);
  await requireProjectRole(db, user, row.project_id, "viewer");
  return (await toTaskDTOs(db, [row], user.id))[0]!;
}

export async function listProjectTasks(db: DB, user: UserRow, projectId: number): Promise<TaskDTO[]> {
  await requireProjectRole(db, user, projectId, "viewer");
  return readTransaction(db, async (db) =>
    toTaskDTOs(db, await db<TaskRow[]>`SELECT * FROM tasks WHERE project_id = ${projectId} AND archived_at IS NULL ORDER BY phase_id, order_index, id`, user.id),
  );
}

export interface TaskFilter {
  projectId?: number;
  /** Only tasks in this workspace (which the caller must be able to enter). */
  workspaceId?: number;
  ownerId?: number;
  due?: "due_today" | "overdue";
}

/** Cross-project task list: only projects the user can see (and the backlog). */
export async function listTasks(db: DB, user: UserRow, filter: TaskFilter): Promise<TaskDTO[]> {
  if (filter.projectId !== undefined) await requireProjectRole(db, user, filter.projectId, "viewer");
  if (filter.workspaceId !== undefined && !(await entersWorkspace(db, user, filter.workspaceId))) throw notFound("Workspace not found");
  const project = filter.projectId ?? null;
  const owner = filter.ownerId ?? null;
  const workspace = filter.workspaceId ?? null;
  const dtos = await readTransaction(db, async (db) => {
    const rows = await db<TaskRow[]>`
      SELECT t.* FROM tasks t JOIN projects p ON p.id = t.project_id
      WHERE ${visibleProjectSql(db, user)}
        AND t.archived_at IS NULL
        AND (${project}::int IS NULL OR t.project_id = ${project}::int)
        AND (${workspace}::int IS NULL OR p.workspace_id = ${workspace}::int)
        AND (${owner}::int IS NULL OR t.owner_id = ${owner}::int)
        AND (${project}::int IS NOT NULL OR p.personal_owner_id IS NULL)
      ORDER BY t.project_id, t.phase_id, t.order_index, t.id`;
    return toTaskDTOs(db, rows, user.id);
  });
  return filter.due ? dtos.filter((t) => t.dueStatus === filter.due) : dtos;
}

/**
 * The caller's Pinned list: their open tasks flagged as pinned, across every project they can
 * still see (the backlog included), ordered by reminder (earliest first, tasks without
 * one last). A task leaves the list when it is done, unpinned, deleted or reassigned.
 */
export async function listPinnedTasks(db: DB, user: UserRow): Promise<PinnedTaskDTO[]> {
  return readTransaction(db, async (db) => {
    const rows = await db<(TaskRow & { project_name: string; is_personal: boolean; workspace_name: string | null })[]>`
      SELECT t.*, p.name AS project_name, (p.personal_owner_id IS NOT NULL) AS is_personal, w.name AS workspace_name
      FROM tasks t JOIN projects p ON p.id = t.project_id
      LEFT JOIN workspaces w ON w.id = p.workspace_id
      WHERE t.owner_id = ${user.id} AND t.archived_at IS NULL AND t.is_pinned AND t.status <> 'done'
        AND ${visibleProjectSql(db, user)}
      ORDER BY t.reminder_at NULLS LAST, t.id`;
    const tags = await loadTaskTagIds(db, rows.map((r) => r.id));
    const comments = await loadCommentSummaries(db, rows, user.id);
    const projects = await taskProjectContext(db, rows.map((r) => r.project_id));
    const links = await loadLinkGroups(db, rows);
    return rows.map(({ project_name, is_personal, workspace_name, ...row }) => {
      const p = projects.get(row.project_id);
      return {
        ...toTaskDTO(row, tags.get(row.id) ?? [], p?.now, p?.isBacklog ?? false, comments.get(row.id), p?.workspaceId ?? null),
        ...links.get(row.id),
        projectName: project_name,
        isPersonal: is_personal,
        workspaceName: workspace_name,
      };
    });
  });
}
