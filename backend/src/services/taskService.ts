import { randomUUID } from "node:crypto";
import {
  taskCreateSchema,
  taskUpdateSchema,
  copyTitle,
  type PinnedTaskDTO,
  type TaskDTO,
  type TaskStatus,
} from "@powerscape/shared";
import { nowISO, readTransaction, transaction, type DB } from "../db/postgres.js";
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
  backlogProjects,
  completionPatch,
  getPhaseRow,
  getTaskRow,
  loadLinkedPartners,
  loadTaskTagIds,
  taskDTO,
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
async function reopenDoneParent(db: DB, userId: number, batchId: string, parentId: number | null): Promise<void> {
  if (parentId === null) return;
  const parent = await getTaskRow(db, parentId);
  if (parent.status !== "done") return;
  await saveTask(db, userId, batchId, parent, { status: "review", ...completionPatch(parent, { status: "review" }) });
}

const fresh = (row: TaskRow): TaskRow => ({ ...row, id: null as unknown as number });

const children = (db: DB, parentId: number) =>
  db<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${parentId} ORDER BY order_index, id`;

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
      is_pinned: false,
      reminder_at: data.reminderAt ?? null,
      reminder_sent_for: null,
      linked_id: null,
      twin_id: null,
      completed_at: null,
      created_at: now,
      updated_at: now,
    };
    Object.assign(base, completionPatch({ status: "todo" }, base));
    let created = await insertAuditedTask(tx, user.id, batchId, base);
    // A sub-task of a linked sub-tasks card is mirrored into the other section (To do there).
    const partner = parent ? await linkedPartner(tx, parent) : undefined;
    if (partner) {
      const mirror = await planOrder(tx, partner.phase_id, null, undefined, partner.id);
      const twin = await insertAuditedTask(tx, user.id, batchId, {
        ...base,
        parent_id: partner.id,
        order_index: mirror.at,
        status: "todo",
        completed_at: null,
        twin_id: created.id,
      });
      created = await saveTask(tx, user.id, batchId, created, { twin_id: twin.id });
    }
    if (data.status === "todo") {
      await reopenDoneParent(tx, user.id, batchId, parent?.id ?? null);
      await reopenDoneParent(tx, user.id, batchId, partner?.id ?? null);
    }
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
        { exceptUserId: user.id, setting: "assigned" },
      );
    }
    // A new open task in a completed phase re-blocks its successors.
    const result = await completePhaseWrite(w, { touched: [phase.id] });
    return { task: await taskDTO(tx, created.id), ...result, batchId };
  });
}

/**
 * Inserts a copy of a task (keeping description, owner, pin, reminder and tags; fresh status,
 * no linked sub-tasks) and returns it. The copies start again at To do, not completed.
 */
export async function insertCopy(db: DB, userId: number, batchId: string, src: TaskRow, patch: Partial<TaskRow>): Promise<TaskRow> {
  const now = nowISO();
  const copy = await insertAuditedTask(db, userId, batchId, {
    ...fresh(src),
    ...patch,
    linked_id: null,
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
 * are not copied. Duplicating a sub-task of a linked sub-tasks card adds the copy to the other section too.
 * One audit batch, so one undo removes everything.
 */
export async function duplicateTask(db: DB, user: UserRow, taskId: number): Promise<TaskResultDTO> {
  return transaction(db, async (tx) => {
    const original = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, original.project_id, "editor");
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, original.project_id);

    // Insert after the original: planOrder with a stand-in id shifts the later siblings down.
    const { at, moves } = await planOrder(tx, original.phase_id, -1, original.order_index + 1, original.parent_id);
    let copy = await insertCopy(tx, user.id, batchId, original, { title: copyTitle(original.title), order_index: at });
    if (original.parent_id === null) {
      for (const [i, child] of (await children(tx, taskId)).entries()) {
        await insertCopy(tx, user.id, batchId, child, { parent_id: copy.id, order_index: i });
      }
    } else {
      const twin = await twinOf(tx, original);
      if (twin) {
        const mirror = await planOrder(tx, twin.phase_id, -1, twin.order_index + 1, twin.parent_id);
        const twinCopy = await insertCopy(tx, user.id, batchId, twin, { title: copyTitle(twin.title), order_index: mirror.at });
        await applySiblingOrder(tx, user.id, batchId, mirror.moves);
        await saveTask(tx, user.id, batchId, twinCopy, { twin_id: copy.id });
        copy = await saveTask(tx, user.id, batchId, copy, { twin_id: twinCopy.id });
        await reopenDoneParent(tx, user.id, batchId, twin.parent_id);
      }
      await reopenDoneParent(tx, user.id, batchId, original.parent_id);
    }
    await applySiblingOrder(tx, user.id, batchId, moves);
    const result = await completePhaseWrite(w, { touched: [original.phase_id] });
    return { task: await taskDTO(tx, copy.id), ...result, batchId };
  });
}

/**
 * Promotes a sub-task to a top-level task, directly after its former parent among the phase's
 * top-level tasks. It keeps its title, description, owner, pin, status
 * and completed_at, tags and subscriber overrides; its simple To do / Done status maps directly
 * onto the full four-step one, and it can be set to in_progress / review like any task from then
 * on. Sub-tasks have no reminder, so it keeps having none. Phases own their dates now, so the
 * phase's dates are untouched. A mirrored sub-task of a linked sub-tasks card has to be unlinked
 * on the card first. One audit batch, so one undo puts it back under its parent.
 */
export async function promoteTask(db: DB, user: UserRow, taskId: number): Promise<TaskResultDTO> {
  return transaction(db, async (tx) => {
    const sub = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, sub.project_id, "editor");
    if (sub.parent_id === null) throw badRequest("Only a sub-task can be promoted");
    const parent = await getTaskRow(tx, sub.parent_id);
    // Any sub-task of a linked sub-tasks card has a twin; the parent check covers a card whose
    // mirrors were somehow left behind.
    if ((await twinOf(tx, sub)) || (await linkedPartner(tx, parent))) {
      throw badRequest("This sub-task is mirrored by a linked sub-tasks card — use 'Unlink sub-tasks' on the card first");
    }
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, sub.project_id);
    // Land directly after the former parent among the phase's top-level tasks: planOrder with the
    // task as the mover shifts the later siblings down.
    const { at, moves } = await planOrder(tx, sub.phase_id, taskId, parent.order_index + 1, null);
    await saveTask(tx, user.id, batchId, sub, { parent_id: null, order_index: at });
    await applySiblingOrder(tx, user.id, batchId, moves);
    // The sub-tasks it leaves behind close the gap, keeping their order.
    await applySiblingOrder(tx, user.id, batchId, (await planOrder(tx, parent.phase_id, null, undefined, parent.id)).moves);
    const result = await completePhaseWrite(w, { touched: [sub.phase_id] });
    return { task: await taskDTO(tx, taskId), ...result, batchId };
  });
}

export async function updateTask(db: DB, user: UserRow, taskId: number, input: unknown): Promise<TaskResultDTO> {
  const data = taskUpdateSchema.parse(input);
  return transaction(db, async (tx) => {
    const before = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, before.project_id, "editor");
    const isSub = before.parent_id !== null;
    const partner = isSub ? undefined : await linkedPartner(tx, before);
    const twin = isSub ? await twinOf(tx, before) : undefined;
    const isBacklog = (await backlogProjects(tx, [before.project_id])).has(before.project_id);
    if (isSub && data.reminderAt !== undefined && data.reminderAt !== null) throw badRequest("Sub-tasks don't have a reminder");
    if (isSub && data.isPinned !== undefined) throw badRequest("Sub-tasks have no pin");
    if (isBacklog && data.reminderAt !== undefined && data.reminderAt !== null) throw badRequest("Backlog tasks have no reminder");
    if (data.ownerId === null && !isBacklog) throw badRequest("Only backlog tasks can be unowned");
    if (isSub && data.applyToLinked !== undefined) throw badRequest("applyToLinked only applies to a linked sub-tasks card");
    if (data.applyToLinked && !partner) throw badRequest("This task has no linked sub-tasks");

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
    // A parent task can only be completed once all of its sub-tasks are.
    if (!isSub && data.status === "done" && before.status !== "done") {
      const [open] = await tx`SELECT 1 FROM tasks WHERE parent_id = ${taskId} AND status <> 'done' LIMIT 1`;
      if (open) throw badRequest("Complete all sub-tasks before completing this task");
    }
    // A linked sub-tasks card moves as one: both tasks and all their sub-tasks.
    const movers = partner ? [before, partner] : [before];
    const moved = phaseChanged
      ? await tx<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ANY(${movers.map((m) => m.id)}::int[]) ORDER BY order_index, id`
      : [];
    const status = data.status ?? before.status;
    // To-do gate: a blocked phase's tasks can't leave To do, and started work can't move into one.
    if (status !== "todo" && (before.status === "todo" || phaseChanged)) await requireUnblocked(tx, phase);
    if (phaseChanged && ((partner !== undefined && partner.status !== "todo") || moved.some((c) => c.status !== "todo"))) {
      await requireUnblocked(tx, phase);
    }
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, before.project_id);

    const patch: Partial<TaskRow> = {};
    if (data.title !== undefined) patch.title = data.title;
    if (data.description !== undefined) patch.description = data.description;
    if (data.ownerId !== undefined) patch.owner_id = data.ownerId;
    if (data.status !== undefined) patch.status = data.status;
    if (data.isPinned !== undefined) patch.is_pinned = data.isPinned;
    if (data.reminderAt !== undefined && data.reminderAt !== before.reminder_at) {
      patch.reminder_at = data.reminderAt;
      // A changed reminder (or none) arms the notification again.
      patch.reminder_sent_for = null;
    }
    Object.assign(patch, completionPatch(before, { status }));

    const reorder = phaseChanged || data.orderIndex !== undefined;
    const order = reorder ? await planOrder(tx, phase.id, taskId, data.orderIndex, before.parent_id, partner?.id ?? null) : null;
    if (phaseChanged) patch.phase_id = phase.id;
    if (order) patch.order_index = order.at;

    const unchanged = (Object.keys(patch) as (keyof TaskRow)[]).every((k) => patch[k] === before[k]);
    const after = unchanged ? before : await saveTask(tx, user.id, batchId, before, patch);
    if (order) await applySiblingOrder(tx, user.id, batchId, order.moves);
    if (phaseChanged) {
      if (partner) await saveTask(tx, user.id, batchId, await getTaskRow(tx, partner.id), { phase_id: phase.id, order_index: order!.at + 1 });
      // Their sub-tasks go with them.
      for (const child of moved) await saveTask(tx, user.id, batchId, await getTaskRow(tx, child.id), { phase_id: phase.id });
      await applySiblingOrder(tx, user.id, batchId, (await planOrder(tx, before.phase_id, null, undefined)).moves);
    } else if (order && partner) {
      await saveTask(tx, user.id, batchId, await getTaskRow(tx, partner.id), { order_index: order.at + 1 });
    }

    // Reopening a sub-task sends its Done task back to Review.
    if (isSub && before.status === "done" && status === "todo") await reopenDoneParent(tx, user.id, batchId, before.parent_id);

    // Replicated sub-task edits: the other section's twin follows (but keeps its own status).
    if (twin) {
      const mirrored: Partial<TaskRow> = {};
      if (data.title !== undefined) mirrored.title = data.title;
      if (data.description !== undefined) mirrored.description = data.description;
      if (data.ownerId !== undefined) mirrored.owner_id = data.ownerId;
      if (data.isPinned !== undefined) mirrored.is_pinned = data.isPinned;
      if (Object.keys(mirrored).length > 0) await saveTask(tx, user.id, batchId, twin, mirrored);
      if (data.orderIndex !== undefined) {
        const mirror = await planOrder(tx, twin.phase_id, twin.id, data.orderIndex, twin.parent_id);
        await saveTask(tx, user.id, batchId, await getTaskRow(tx, twin.id), { order_index: mirror.at });
        await applySiblingOrder(tx, user.id, batchId, mirror.moves);
      }
    }

    // Dropping a linked sub-tasks card on a dock target applies it to both sections.
    const delegated: { task: TaskRow; fromUserId: number | null }[] = [];
    if (data.ownerId !== undefined && data.ownerId !== before.owner_id) delegated.push({ task: after, fromUserId: before.owner_id });
    if (data.applyToLinked && partner) {
      const current = await getTaskRow(tx, partner.id);
      const mirrored: Partial<TaskRow> = {};
      if (data.isPinned !== undefined && data.isPinned !== current.is_pinned) {
        mirrored.is_pinned = data.isPinned;
      }
      if (data.ownerId !== undefined && data.ownerId !== current.owner_id) {
        if (data.ownerId !== null) await ownerOk(tx, current.project_id, data.ownerId);
        mirrored.owner_id = data.ownerId;
      }
      if (Object.keys(mirrored).length > 0) {
        const saved = await saveTask(tx, user.id, batchId, current, mirrored);
        if (mirrored.owner_id !== undefined) delegated.push({ task: saved, fromUserId: current.owner_id });
      }
    }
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
          { exceptUserId: user.id, setting: "assigned" },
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
    // Deleting one section leaves the other as an ordinary card.
    if (before.parent_id === null) await leaveLinked(tx, user.id, batchId, before);
    // Its sub-tasks are deleted first, each audited, so undo (which runs backwards) restores the
    // parent before them. Subscriber overrides go with their task (cascade); audit them too.
    for (const child of await children(tx, taskId)) {
      await auditTaskSubscribersRemoved(tx, user.id, batchId, child);
      await tx`DELETE FROM tasks WHERE id = ${child.id}`;
      await writeAudit(tx, user.id, batchId, "task_deleted", "task", child.id, child, null);
    }
    // A sub-task of a linked sub-tasks card is deleted from the other section as well.
    const twin = before.parent_id !== null ? await twinOf(tx, before) : undefined;
    const removed = twin ? [before, twin] : [before];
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
    return { ...(await completePhaseWrite(w, { touched: [before.phase_id] })), batchId };
  });
}

export async function getTask(db: DB, user: UserRow, taskId: number): Promise<TaskDTO> {
  const row = await getTaskRow(db, taskId);
  await requireProjectRole(db, user, row.project_id, "viewer");
  return (await toTaskDTOs(db, [row]))[0]!;
}

export async function listProjectTasks(db: DB, user: UserRow, projectId: number): Promise<TaskDTO[]> {
  await requireProjectRole(db, user, projectId, "viewer");
  return readTransaction(db, async (db) =>
    toTaskDTOs(db, await db<TaskRow[]>`SELECT * FROM tasks WHERE project_id = ${projectId} ORDER BY phase_id, order_index, id`),
  );
}

export interface TaskFilter {
  projectId?: number;
  ownerId?: number;
  due?: "due_today" | "overdue";
}

/** Cross-project task list: only projects the user can see (and the shared backlog). */
export async function listTasks(db: DB, user: UserRow, filter: TaskFilter): Promise<TaskDTO[]> {
  if (filter.projectId !== undefined) await requireProjectRole(db, user, filter.projectId, "viewer");
  const isAdmin = user.system_role === "admin";
  const project = filter.projectId ?? null;
  const owner = filter.ownerId ?? null;
  const dtos = await readTransaction(db, async (db) => {
    const rows = await db<TaskRow[]>`
      SELECT t.* FROM tasks t JOIN projects p ON p.id = t.project_id
      WHERE (${isAdmin}::boolean OR p.is_backlog
                        OR t.project_id IN (SELECT project_id FROM project_members WHERE user_id = ${user.id})
                        OR t.project_id IN (SELECT project_id FROM subscribers WHERE user_id = ${user.id})
                        OR p.personal_owner_id = ${user.id})
        AND (${project}::int IS NULL OR t.project_id = ${project}::int)
        AND (${owner}::int IS NULL OR t.owner_id = ${owner}::int)
        AND (${project}::int IS NOT NULL OR p.personal_owner_id IS NULL)
      ORDER BY t.project_id, t.phase_id, t.order_index, t.id`;
    return toTaskDTOs(db, rows);
  });
  return filter.due ? dtos.filter((t) => t.dueStatus === filter.due) : dtos;
}

/**
 * The caller's Pinned list: their open tasks flagged as pinned, across every project they can
 * still see (the shared backlog included), ordered by reminder (earliest first, tasks without
 * one last). A task leaves the list when it is done, unpinned, deleted or reassigned.
 */
export async function listPinnedTasks(db: DB, user: UserRow): Promise<PinnedTaskDTO[]> {
  const isAdmin = user.system_role === "admin";
  return readTransaction(db, async (db) => {
    const rows = await db<(TaskRow & { project_name: string; is_personal: boolean; project_is_backlog: boolean })[]>`
      SELECT t.*, p.name AS project_name, (p.personal_owner_id IS NOT NULL) AS is_personal, p.is_backlog AS project_is_backlog
      FROM tasks t JOIN projects p ON p.id = t.project_id
      WHERE t.owner_id = ${user.id} AND t.is_pinned AND t.status <> 'done' AND t.parent_id IS NULL
        AND (p.personal_owner_id = ${user.id} OR p.is_backlog
             OR (p.personal_owner_id IS NULL
                 AND (${isAdmin}::boolean OR t.project_id IN (SELECT project_id FROM project_members WHERE user_id = ${user.id})
                                         OR t.project_id IN (SELECT project_id FROM subscribers WHERE user_id = ${user.id}))))
      ORDER BY t.reminder_at NULLS LAST, t.id`;
    const tags = await loadTaskTagIds(db, rows.map((r) => r.id));
    const partners = await loadLinkedPartners(db, rows);
    const now = workspaceNow();
    return rows.map(({ project_name, is_personal, project_is_backlog, ...row }) => ({
      ...toTaskDTO(row, tags.get(row.id) ?? [], now, partners.get(row.id) ?? null, project_is_backlog),
      projectName: project_name,
      isPersonal: is_personal,
    }));
  });
}
