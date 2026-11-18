import { randomUUID } from "node:crypto";
import {
  resolveSubscribers,
  subscriberSetSchema,
  taskSubscriberSetSchema,
  type EffectiveSubscriberDTO,
  type SubscriberDTO,
  type SubscriberRole,
  type TaskSubscriberDTO,
  type TaskSubscriberListDTO,
} from "@powerscape/shared";
import { transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { projectRoleFor, projectWorkspaceId, requireProjectRole } from "./accessService.js";
import { requireWorkspaceUser } from "./workspaceService.js";
import { writeAudit, type AuditAction, type AuditRow } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { getTaskRow, type TaskRow } from "./phaseService.js";
import { notify } from "./notificationService.js";
import { getProjectRow } from "./projectService.js";

/**
 * Subscribers: accountability and visibility, not edit access. A project
 * subscriber can read the project (accessService). Tasks inherit the project's subscribers;
 * a task-level override adds a user (or changes their role) for that task, or excludes an
 * inherited subscriber. One role per user per project, and per task override.
 *
 * Access (access rules): anyone who can see the project reads them. Project
 * subscribers are managed by project admins, because being one grants read access, like
 * membership. Task overrides are part of editing a task (editor) and grant no access.
 */

export interface SubscriberRow {
  id: number;
  project_id: number;
  user_id: number;
  subscriber_role: SubscriberRole;
}

export interface TaskSubscriberRow {
  id: number;
  task_id: number;
  user_id: number;
  subscriber_role: SubscriberRole | null;
  is_excluded: boolean;
}

/** Audit snapshot of a task override; project_id lets undo re-check access. */
type TaskSubscriberSnapshot = TaskSubscriberRow & { project_id: number };

export interface SubscriberResult {
  subscriber: SubscriberDTO;
  /** Null when nothing changed (same role as before). */
  batchId: string | null;
}

export interface TaskSubscriberResult extends TaskSubscriberListDTO {
  batchId: string | null;
}

// ---- Rows and DTOs ----

async function userSummary(db: DB, userId: number): Promise<{ display_name: string; email: string }> {
  const [u] = await db<{ display_name: string; email: string }[]>`SELECT display_name, email FROM users WHERE id = ${userId}`;
  return u!;
}

async function toSubscriberDTO(db: DB, row: SubscriberRow): Promise<SubscriberDTO> {
  const u = await userSummary(db, row.user_id);
  return {
    id: row.id,
    projectId: row.project_id,
    userId: row.user_id,
    role: row.subscriber_role,
    displayName: u.display_name,
    email: u.email,
  };
}

function toTaskSubscriberDTO(row: TaskSubscriberRow): TaskSubscriberDTO {
  return {
    id: row.id,
    taskId: row.task_id,
    userId: row.user_id,
    role: row.subscriber_role,
    isExcluded: row.is_excluded,
  };
}

function projectRows(db: DB, projectId: number) {
  return db<SubscriberRow[]>`SELECT * FROM subscribers WHERE project_id = ${projectId} ORDER BY id`;
}

function taskRows(db: DB, taskId: number) {
  return db<TaskSubscriberRow[]>`SELECT * FROM task_subscribers WHERE task_id = ${taskId} ORDER BY id`;
}

async function projectRow(db: DB, projectId: number, userId: number): Promise<SubscriberRow | undefined> {
  const [row] = await db<SubscriberRow[]>`SELECT * FROM subscribers WHERE project_id = ${projectId} AND user_id = ${userId}`;
  return row;
}

async function taskRow(db: DB, taskId: number, userId: number): Promise<TaskSubscriberRow | undefined> {
  const [row] = await db<TaskSubscriberRow[]>`SELECT * FROM task_subscribers WHERE task_id = ${taskId} AND user_id = ${userId}`;
  return row;
}

/** A task's effective subscribers (subscriber resolution). */
export async function effectiveSubscribers(db: DB, task: Pick<TaskRow, "id" | "project_id">): Promise<EffectiveSubscriberDTO[]> {
  const resolved = resolveSubscribers(
    (await projectRows(db, task.project_id)).map((r) => ({ userId: r.user_id, role: r.subscriber_role })),
    (await taskRows(db, task.id)).map((r) => ({ userId: r.user_id, role: r.subscriber_role, isExcluded: r.is_excluded })),
  );
  const result: EffectiveSubscriberDTO[] = [];
  for (const s of resolved) result.push({ ...s, displayName: (await userSummary(db, s.userId)).display_name });
  return result;
}

async function taskList(db: DB, task: Pick<TaskRow, "id" | "project_id">): Promise<TaskSubscriberListDTO> {
  return { effective: await effectiveSubscribers(db, task), overrides: (await taskRows(db, task.id)).map(toTaskSubscriberDTO) };
}

async function requireActiveUser(db: DB, userId: number): Promise<UserRow> {
  const [user] = await db<UserRow[]>`SELECT * FROM users WHERE id = ${userId} AND is_active`;
  if (!user) throw badRequest("User not found or inactive");
  return user;
}

// ---- Project subscribers ----

export async function listProjectSubscribers(db: DB, user: UserRow, projectId: number): Promise<SubscriberDTO[]> {
  await requireProjectRole(db, user, projectId, "viewer");
  const result: SubscriberDTO[] = [];
  for (const r of await projectRows(db, projectId)) result.push(await toSubscriberDTO(db, r));
  return result;
}

/** Adds a subscriber, or changes their role (one role per user per project). */
export async function setProjectSubscriber(db: DB, user: UserRow, projectId: number, input: unknown): Promise<SubscriberResult> {
  const data = subscriberSetSchema.parse(input);
  return transaction(db, async (tx) => {
    await requireProjectRole(tx, user, projectId, "admin");
    await requireActiveUser(tx, data.userId);
    await requireWorkspaceUser(tx, data.userId, await projectWorkspaceId(tx, projectId), "The subscriber");
    if ((await getProjectRow(tx, projectId)).owner_id === data.userId) {
      throw badRequest("The project owner can't also be one of its subscribers");
    }
    const before = await projectRow(tx, projectId, data.userId);
    if (before?.subscriber_role === data.role) return { subscriber: await toSubscriberDTO(tx, before), batchId: null };
    const batchId = randomUUID();
    if (before) {
      await tx`UPDATE subscribers SET subscriber_role = ${data.role} WHERE id = ${before.id}`;
      const after = { ...before, subscriber_role: data.role };
      await writeAudit(tx, user.id, batchId, "subscriber_updated", "subscriber", before.id, before, after);
      return { subscriber: await toSubscriberDTO(tx, after), batchId };
    }
    const [after] = await tx<SubscriberRow[]>`
      INSERT INTO subscribers (project_id, user_id, subscriber_role) VALUES (${projectId}, ${data.userId}, ${data.role})
      RETURNING *`;
    await writeAudit(tx, user.id, batchId, "subscriber_added", "subscriber", after!.id, null, after);
    return { subscriber: await toSubscriberDTO(tx, after!), batchId };
  });
}

/**
 * Removes a project subscriber. Their task-level override rows in the project are kept: they
 * are explicit per-task decisions and apply again if the user is re-added.
 */
export async function removeProjectSubscriber(db: DB, user: UserRow, projectId: number, userId: number): Promise<{ batchId: string }> {
  return transaction(db, async (tx) => {
    await requireProjectRole(tx, user, projectId, "admin");
    const before = await projectRow(tx, projectId, userId);
    if (!before) throw notFound("Subscriber not found");
    const batchId = randomUUID();
    await tx`DELETE FROM subscribers WHERE id = ${before.id}`;
    await writeAudit(tx, user.id, batchId, "subscriber_removed", "subscriber", before.id, before, null);
    return { batchId };
  });
}

// ---- Task overrides ----

export async function listTaskSubscribers(db: DB, user: UserRow, taskId: number): Promise<TaskSubscriberListDTO> {
  const task = await getTaskRow(db, taskId);
  await requireProjectRole(db, user, task.project_id, "viewer");
  return taskList(db, task);
}

function taskSnapshot(row: TaskSubscriberRow, projectId: number): TaskSubscriberSnapshot {
  return { ...row, project_id: projectId };
}

/** Sets a task-level override: a role for a user on this task, or an exclusion of an inherited one. */
export async function setTaskSubscriber(db: DB, user: UserRow, taskId: number, input: unknown): Promise<TaskSubscriberResult> {
  const data = taskSubscriberSetSchema.parse(input);
  return transaction(db, async (tx) => {
    const task = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, task.project_id, "editor");
    const target = await requireActiveUser(tx, data.userId);
    await requireWorkspaceUser(tx, data.userId, await projectWorkspaceId(tx, task.project_id), "The subscriber");
    const role = data.isExcluded ? null : data.role;
    if (data.isExcluded) {
      if (!(await projectRow(tx, task.project_id, data.userId))) {
        throw badRequest("Only an inherited project subscriber can be excluded from a task");
      }
    } else if (!(await projectRoleFor(tx, target, task.project_id))) {
      // Overrides grant no access, so a task subscriber must already be able to see the project.
      throw badRequest("A task subscriber must be a member or subscriber of the project");
    }
    const excluded = data.isExcluded === true;
    const before = await taskRow(tx, taskId, data.userId);
    if (before && before.subscriber_role === role && before.is_excluded === excluded) {
      return { ...(await taskList(tx, task)), batchId: null };
    }
    const batchId = randomUUID();
    if (before) {
      const [after] = await tx<TaskSubscriberRow[]>`
        UPDATE task_subscribers SET subscriber_role = ${role}, is_excluded = ${excluded} WHERE id = ${before.id} RETURNING *`;
      await writeAudit(
        tx,
        user.id,
        batchId,
        "task_subscriber_updated",
        "task_subscriber",
        before.id,
        taskSnapshot(before, task.project_id),
        taskSnapshot(after!, task.project_id),
      );
      // Back from an exclusion, they follow the task again.
      if (before.is_excluded && !excluded) await notifySubscribed(tx, user.id, task, data.userId, role!);
    } else {
      const [after] = await tx<TaskSubscriberRow[]>`
        INSERT INTO task_subscribers (task_id, user_id, subscriber_role, is_excluded)
        VALUES (${taskId}, ${data.userId}, ${role}, ${excluded}) RETURNING *`;
      await writeAudit(tx, user.id, batchId, "task_subscriber_added", "task_subscriber", after!.id, null, taskSnapshot(after!, task.project_id));
      if (!excluded) await notifySubscribed(tx, user.id, task, data.userId, role!);
    }
    return { ...(await taskList(tx, task)), batchId };
  });
}

/** Tells a user they were added as a subscriber of a task (unless they did it themselves or switched it off). */
async function notifySubscribed(db: DB, actorId: number, task: TaskRow, userId: number, role: SubscriberRole): Promise<void> {
  const [project] = await db<{ id: number; name: string; is_backlog: boolean }[]>`
    SELECT id, name, is_backlog FROM projects WHERE id = ${task.project_id}`;
  await notify(
    db,
    [userId],
    {
      type: "task_subscribed",
      entityType: "task",
      entityId: task.id,
      payload: {
        projectId: project!.id,
        projectName: project!.name,
        taskId: task.id,
        taskTitle: task.title,
        isBacklog: project!.is_backlog,
        role,
      },
    },
    { exceptUserId: actorId },
  );
}

/** Removes a task override, so the user is back to whatever the project gives them. */
export async function removeTaskSubscriber(db: DB, user: UserRow, taskId: number, userId: number): Promise<TaskSubscriberResult> {
  return transaction(db, async (tx) => {
    const task = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, task.project_id, "editor");
    const before = await taskRow(tx, taskId, userId);
    if (!before) throw notFound("Task subscriber not found");
    const batchId = randomUUID();
    await tx`DELETE FROM task_subscribers WHERE id = ${before.id}`;
    await writeAudit(tx, user.id, batchId, "task_subscriber_removed", "task_subscriber", before.id, taskSnapshot(before, task.project_id), null);
    return { ...(await taskList(tx, task)), batchId };
  });
}

/**
 * Audits a task's override rows as removed, before the task is deleted (the rows go with it by
 * cascade). Written before the task's own `task_deleted` row so undo, which runs newest first,
 * restores the task before its overrides.
 */
export async function auditTaskSubscribersRemoved(db: DB, userId: number, batchId: string, task: Pick<TaskRow, "id" | "project_id">): Promise<void> {
  for (const row of await taskRows(db, task.id)) {
    await writeAudit(db, userId, batchId, "task_subscriber_removed", "task_subscriber", row.id, taskSnapshot(row, task.project_id), null);
  }
}

/**
 * Drops the task-level subscribers of `taskIds` who aren't members of `workspaceId` (a task that
 * just moved into it), audited in the move's batch so its undo restores them.
 */
export async function dropForeignSubscribers(db: DB, userId: number, batchId: string, taskIds: readonly number[], workspaceId: number): Promise<void> {
  if (taskIds.length === 0) return;
  const rows = await db<(TaskSubscriberRow & { project_id: number })[]>`
    SELECT ts.*, t.project_id FROM task_subscribers ts JOIN tasks t ON t.id = ts.task_id
    JOIN users u ON u.id = ts.user_id
    WHERE ts.task_id = ANY(${taskIds as number[]}::int[]) AND u.system_role <> 'global_admin'
      AND NOT EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = ${workspaceId} AND wm.user_id = ts.user_id)`;
  for (const { project_id, ...row } of rows) {
    await writeAudit(db, userId, batchId, "task_subscriber_removed", "task_subscriber", row.id, taskSnapshot(row, project_id), null);
    await db`DELETE FROM task_subscribers WHERE id = ${row.id}`;
  }
}

export async function hasTaskSubscribers(db: DB, taskId: number): Promise<boolean> {
  const [row] = await db`SELECT 1 FROM task_subscribers WHERE task_id = ${taskId} LIMIT 1`;
  return row !== undefined;
}

// ---- Undo / redo ----

const CHANGED = "These subscribers have changed since, so this can't be undone";

const INVERSE: Partial<Record<AuditAction, AuditAction>> = {
  subscriber_added: "subscriber_removed",
  subscriber_removed: "subscriber_added",
  subscriber_updated: "subscriber_updated",
  task_subscriber_added: "task_subscriber_removed",
  task_subscriber_removed: "task_subscriber_added",
  task_subscriber_updated: "task_subscriber_updated",
};

const sameProjectRow = (a: SubscriberRow | undefined, b: SubscriberRow) =>
  a !== undefined && a.id === b.id && a.user_id === b.user_id && a.subscriber_role === b.subscriber_role;

const sameTaskRow = (a: TaskSubscriberRow | undefined, b: TaskSubscriberRow) =>
  a !== undefined &&
  a.id === b.id &&
  a.task_id === b.task_id &&
  a.user_id === b.user_id &&
  a.subscriber_role === b.subscriber_role &&
  a.is_excluded === b.is_excluded;

/**
 * Reverts one subscriber or task-override audit row, recording the reversal under
 * `undoBatchId` (so undoing the undo is redo). Access is re-checked now with the same role the
 * forward action needs: admin for project subscribers, editor for task overrides.
 */
export async function undoSubscriberRow(db: DB, user: UserRow, undoBatchId: string, row: AuditRow): Promise<void> {
  const oldValues = row.old_values;
  const newValues = row.new_values;
  const inverse = INVERSE[row.action];
  if (!inverse) throw badRequest("This change can't be undone");

  if (row.entity_type === "subscriber") {
    const values = (oldValues ?? newValues) as SubscriberRow;
    await requireProjectRole(db, user, values.project_id, "admin");
    const [current] = await db<SubscriberRow[]>`SELECT * FROM subscribers WHERE id = ${row.entity_id}`;
    if (row.action === "subscriber_removed") {
      const old = oldValues as SubscriberRow;
      if (await projectRow(db, old.project_id, old.user_id)) throw conflict(CHANGED);
      const restored = await insertKeepingId(db, "subscribers", old, ["project_id", "user_id", "subscriber_role"]);
      await writeAudit(db, user.id, undoBatchId, inverse, "subscriber", restored.id, null, restored);
      return;
    }
    if (!sameProjectRow(current, newValues as SubscriberRow)) throw conflict(CHANGED);
    if (row.action === "subscriber_added") {
      await db`DELETE FROM subscribers WHERE id = ${current!.id}`;
      await writeAudit(db, user.id, undoBatchId, inverse, "subscriber", current!.id, current, null);
    } else {
      const restored = { ...current!, subscriber_role: (oldValues as SubscriberRow).subscriber_role };
      await db`UPDATE subscribers SET subscriber_role = ${restored.subscriber_role} WHERE id = ${restored.id}`;
      await writeAudit(db, user.id, undoBatchId, inverse, "subscriber", restored.id, current, restored);
    }
    return;
  }

  const values = (oldValues ?? newValues) as TaskSubscriberSnapshot;
  await requireProjectRole(db, user, values.project_id, "editor");
  const [current] = await db<TaskSubscriberRow[]>`SELECT * FROM task_subscribers WHERE id = ${row.entity_id}`;
  if (row.action === "task_subscriber_removed") {
    const old = oldValues as TaskSubscriberSnapshot;
    const [task] = await db<{ project_id: number }[]>`SELECT project_id FROM tasks WHERE id = ${old.task_id}`;
    if (!task || task.project_id !== old.project_id) throw conflict("The task this subscriber was on no longer exists");
    if (await taskRow(db, old.task_id, old.user_id)) throw conflict(CHANGED);
    const restored = await insertKeepingId(db, "task_subscribers", old, ["task_id", "user_id", "subscriber_role", "is_excluded"]);
    await writeAudit(db, user.id, undoBatchId, inverse, "task_subscriber", restored.id, null, taskSnapshot(restored as unknown as TaskSubscriberRow, old.project_id));
    return;
  }
  if (!sameTaskRow(current, newValues as TaskSubscriberSnapshot)) throw conflict(CHANGED);
  if (row.action === "task_subscriber_added") {
    await db`DELETE FROM task_subscribers WHERE id = ${current!.id}`;
    await writeAudit(db, user.id, undoBatchId, inverse, "task_subscriber", current!.id, taskSnapshot(current!, values.project_id), null);
  } else {
    const old = oldValues as TaskSubscriberSnapshot;
    const [restored] = await db<TaskSubscriberRow[]>`
      UPDATE task_subscribers SET subscriber_role = ${old.subscriber_role}, is_excluded = ${old.is_excluded}
      WHERE id = ${current!.id} RETURNING *`;
    await writeAudit(
      db,
      user.id,
      undoBatchId,
      inverse,
      "task_subscriber",
      current!.id,
      taskSnapshot(current!, values.project_id),
      taskSnapshot(restored!, values.project_id),
    );
  }
}

/** Re-inserts a row, keeping its original id when it is still free so it reads the same after undo. Returns the stored row. */
async function insertKeepingId(
  db: DB,
  table: "subscribers" | "task_subscribers",
  row: { id: number },
  columns: string[],
): Promise<{ id: number } & Record<string, unknown>> {
  const [taken] = await db`SELECT 1 FROM ${db(table)} WHERE id = ${row.id}`;
  const keep = taken ? columns : ["id", ...columns];
  const [inserted] = await db<({ id: number } & Record<string, unknown>)[]>`
    INSERT INTO ${db(table)} ${db(row as unknown as Record<string, string | number | boolean | null>, keep)} RETURNING *`;
  return inserted!;
}

export const SUBSCRIBER_ACTIONS = Object.keys(INVERSE) as AuditAction[];
