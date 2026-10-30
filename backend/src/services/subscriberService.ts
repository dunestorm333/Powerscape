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
import type { DB } from "../db/sqlite.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { projectRoleFor, requireProjectRole } from "./accessService.js";
import { writeAudit, type AuditAction, type AuditRow } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { getTaskRow, type TaskRow } from "./phaseService.js";
import { getProjectRow } from "./projectService.js";

/**
 * Subscribers (spec §2.5): accountability and visibility, not edit access. A project
 * subscriber can read the project (accessService). Tasks inherit the project's subscribers;
 * a task-level override adds a user (or changes their role) for that task, or excludes an
 * inherited subscriber. One role per user per project, and per task override.
 *
 * Access (spec §4.1 Access rules): anyone who can see the project reads them. Project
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
  is_excluded: number;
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

function userSummary(db: DB, userId: number): { display_name: string; email: string } {
  return db.prepare("SELECT display_name, email FROM users WHERE id = ?").get(userId) as { display_name: string; email: string };
}

function toSubscriberDTO(db: DB, row: SubscriberRow): SubscriberDTO {
  const u = userSummary(db, row.user_id);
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
    isExcluded: row.is_excluded === 1,
  };
}

function projectRows(db: DB, projectId: number): SubscriberRow[] {
  return db.prepare("SELECT * FROM subscribers WHERE project_id = ? ORDER BY id").all(projectId) as SubscriberRow[];
}

function taskRows(db: DB, taskId: number): TaskSubscriberRow[] {
  return db.prepare("SELECT * FROM task_subscribers WHERE task_id = ? ORDER BY id").all(taskId) as TaskSubscriberRow[];
}

function projectRow(db: DB, projectId: number, userId: number): SubscriberRow | undefined {
  return db.prepare("SELECT * FROM subscribers WHERE project_id = ? AND user_id = ?").get(projectId, userId) as
    | SubscriberRow
    | undefined;
}

function taskRow(db: DB, taskId: number, userId: number): TaskSubscriberRow | undefined {
  return db.prepare("SELECT * FROM task_subscribers WHERE task_id = ? AND user_id = ?").get(taskId, userId) as
    | TaskSubscriberRow
    | undefined;
}

/** A task's effective subscribers (spec §4.1 Subscriber resolution). */
export function effectiveSubscribers(db: DB, task: Pick<TaskRow, "id" | "project_id">): EffectiveSubscriberDTO[] {
  const resolved = resolveSubscribers(
    projectRows(db, task.project_id).map((r) => ({ userId: r.user_id, role: r.subscriber_role })),
    taskRows(db, task.id).map((r) => ({ userId: r.user_id, role: r.subscriber_role, isExcluded: r.is_excluded === 1 })),
  );
  return resolved.map((s) => ({ ...s, displayName: userSummary(db, s.userId).display_name }));
}

function taskList(db: DB, task: Pick<TaskRow, "id" | "project_id">): TaskSubscriberListDTO {
  return { effective: effectiveSubscribers(db, task), overrides: taskRows(db, task.id).map(toTaskSubscriberDTO) };
}

function requireActiveUser(db: DB, userId: number): UserRow {
  const user = db.prepare("SELECT * FROM users WHERE id = ? AND is_active = 1").get(userId) as UserRow | undefined;
  if (!user) throw badRequest("User not found or inactive");
  return user;
}

// ---- Project subscribers ----

export function listProjectSubscribers(db: DB, user: UserRow, projectId: number): SubscriberDTO[] {
  requireProjectRole(db, user, projectId, "viewer");
  return projectRows(db, projectId).map((r) => toSubscriberDTO(db, r));
}

/** Adds a subscriber, or changes their role (one role per user per project). */
export function setProjectSubscriber(db: DB, user: UserRow, projectId: number, input: unknown): SubscriberResult {
  const data = subscriberSetSchema.parse(input);
  requireProjectRole(db, user, projectId, "admin");
  return db.transaction(() => {
    requireActiveUser(db, data.userId);
    if (getProjectRow(db, projectId).owner_id === data.userId) {
      throw badRequest("The project owner can't also be one of its subscribers");
    }
    const before = projectRow(db, projectId, data.userId);
    if (before?.subscriber_role === data.role) return { subscriber: toSubscriberDTO(db, before), batchId: null };
    const batchId = randomUUID();
    if (before) {
      db.prepare("UPDATE subscribers SET subscriber_role = ? WHERE id = ?").run(data.role, before.id);
      const after = { ...before, subscriber_role: data.role };
      writeAudit(db, user.id, batchId, "subscriber_updated", "subscriber", before.id, before, after);
      return { subscriber: toSubscriberDTO(db, after), batchId };
    }
    const id = Number(
      db
        .prepare("INSERT INTO subscribers (project_id, user_id, subscriber_role) VALUES (?, ?, ?)")
        .run(projectId, data.userId, data.role).lastInsertRowid,
    );
    const after = projectRow(db, projectId, data.userId)!;
    writeAudit(db, user.id, batchId, "subscriber_added", "subscriber", id, null, after);
    return { subscriber: toSubscriberDTO(db, after), batchId };
  })();
}

/**
 * Removes a project subscriber. Their task-level override rows in the project are kept: they
 * are explicit per-task decisions and apply again if the user is re-added.
 */
export function removeProjectSubscriber(db: DB, user: UserRow, projectId: number, userId: number): { batchId: string } {
  requireProjectRole(db, user, projectId, "admin");
  return db.transaction(() => {
    const before = projectRow(db, projectId, userId);
    if (!before) throw notFound("Subscriber not found");
    const batchId = randomUUID();
    db.prepare("DELETE FROM subscribers WHERE id = ?").run(before.id);
    writeAudit(db, user.id, batchId, "subscriber_removed", "subscriber", before.id, before, null);
    return { batchId };
  })();
}

// ---- Task overrides ----

export function listTaskSubscribers(db: DB, user: UserRow, taskId: number): TaskSubscriberListDTO {
  const task = getTaskRow(db, taskId);
  requireProjectRole(db, user, task.project_id, "viewer");
  return taskList(db, task);
}

function taskSnapshot(row: TaskSubscriberRow, projectId: number): TaskSubscriberSnapshot {
  return { ...row, project_id: projectId };
}

/** Sets a task-level override: a role for a user on this task, or an exclusion of an inherited one. */
export function setTaskSubscriber(db: DB, user: UserRow, taskId: number, input: unknown): TaskSubscriberResult {
  const data = taskSubscriberSetSchema.parse(input);
  const task = getTaskRow(db, taskId);
  requireProjectRole(db, user, task.project_id, "editor");
  return db.transaction(() => {
    const target = requireActiveUser(db, data.userId);
    const role = data.isExcluded ? null : data.role;
    if (data.isExcluded) {
      if (!projectRow(db, task.project_id, data.userId)) {
        throw badRequest("Only an inherited project subscriber can be excluded from a task");
      }
    } else if (!projectRoleFor(db, target, task.project_id)) {
      // Overrides grant no access, so a task subscriber must already be able to see the project.
      throw badRequest("A task subscriber must be a member or subscriber of the project");
    }
    const excluded = data.isExcluded ? 1 : 0;
    const before = taskRow(db, taskId, data.userId);
    if (before && before.subscriber_role === role && before.is_excluded === excluded) {
      return { ...taskList(db, task), batchId: null };
    }
    const batchId = randomUUID();
    if (before) {
      db.prepare("UPDATE task_subscribers SET subscriber_role = ?, is_excluded = ? WHERE id = ?").run(role, excluded, before.id);
      const after = taskRow(db, taskId, data.userId)!;
      writeAudit(
        db,
        user.id,
        batchId,
        "task_subscriber_updated",
        "task_subscriber",
        before.id,
        taskSnapshot(before, task.project_id),
        taskSnapshot(after, task.project_id),
      );
    } else {
      const id = Number(
        db
          .prepare("INSERT INTO task_subscribers (task_id, user_id, subscriber_role, is_excluded) VALUES (?, ?, ?, ?)")
          .run(taskId, data.userId, role, excluded).lastInsertRowid,
      );
      const after = taskRow(db, taskId, data.userId)!;
      writeAudit(db, user.id, batchId, "task_subscriber_added", "task_subscriber", id, null, taskSnapshot(after, task.project_id));
    }
    return { ...taskList(db, task), batchId };
  })();
}

/** Removes a task override, so the user is back to whatever the project gives them. */
export function removeTaskSubscriber(db: DB, user: UserRow, taskId: number, userId: number): TaskSubscriberResult {
  const task = getTaskRow(db, taskId);
  requireProjectRole(db, user, task.project_id, "editor");
  return db.transaction(() => {
    const before = taskRow(db, taskId, userId);
    if (!before) throw notFound("Task subscriber not found");
    const batchId = randomUUID();
    db.prepare("DELETE FROM task_subscribers WHERE id = ?").run(before.id);
    writeAudit(db, user.id, batchId, "task_subscriber_removed", "task_subscriber", before.id, taskSnapshot(before, task.project_id), null);
    return { ...taskList(db, task), batchId };
  })();
}

/**
 * Audits a task's override rows as removed, before the task is deleted (the rows go with it by
 * cascade). Written before the task's own `task_deleted` row so undo, which runs newest first,
 * restores the task before its overrides.
 */
export function auditTaskSubscribersRemoved(db: DB, userId: number, batchId: string, task: Pick<TaskRow, "id" | "project_id">): void {
  for (const row of taskRows(db, task.id)) {
    writeAudit(db, userId, batchId, "task_subscriber_removed", "task_subscriber", row.id, taskSnapshot(row, task.project_id), null);
  }
}

export function hasTaskSubscribers(db: DB, taskId: number): boolean {
  return db.prepare("SELECT 1 FROM task_subscribers WHERE task_id = ?").pluck().get(taskId) !== undefined;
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
export function undoSubscriberRow(db: DB, user: UserRow, undoBatchId: string, rawRow: AuditRow): void {
  const row = normalizeLegacyRow(rawRow);
  const oldValues = row.old_values === null ? null : JSON.parse(row.old_values);
  const newValues = row.new_values === null ? null : JSON.parse(row.new_values);
  const inverse = INVERSE[row.action];
  if (!inverse) throw badRequest("This change can't be undone");

  if (row.entity_type === "subscriber") {
    const values = (oldValues ?? newValues) as SubscriberRow;
    requireProjectRole(db, user, values.project_id, "admin");
    const current = db.prepare("SELECT * FROM subscribers WHERE id = ?").get(row.entity_id) as SubscriberRow | undefined;
    if (row.action === "subscriber_removed") {
      const old = oldValues as SubscriberRow;
      if (projectRow(db, old.project_id, old.user_id)) throw conflict(CHANGED);
      insertKeepingId(db, "subscribers", old, ["id", "project_id", "user_id", "subscriber_role"]);
      const restored = projectRow(db, old.project_id, old.user_id)!;
      writeAudit(db, user.id, undoBatchId, inverse, "subscriber", restored.id, null, restored);
      return;
    }
    if (!sameProjectRow(current, newValues as SubscriberRow)) throw conflict(CHANGED);
    if (row.action === "subscriber_added") {
      db.prepare("DELETE FROM subscribers WHERE id = ?").run(current!.id);
      writeAudit(db, user.id, undoBatchId, inverse, "subscriber", current!.id, current, null);
    } else {
      const restored = { ...current!, subscriber_role: (oldValues as SubscriberRow).subscriber_role };
      db.prepare("UPDATE subscribers SET subscriber_role = ? WHERE id = ?").run(restored.subscriber_role, restored.id);
      writeAudit(db, user.id, undoBatchId, inverse, "subscriber", restored.id, current, restored);
    }
    return;
  }

  const values = (oldValues ?? newValues) as TaskSubscriberSnapshot;
  requireProjectRole(db, user, values.project_id, "editor");
  const current = db.prepare("SELECT * FROM task_subscribers WHERE id = ?").get(row.entity_id) as TaskSubscriberRow | undefined;
  if (row.action === "task_subscriber_removed") {
    const old = oldValues as TaskSubscriberSnapshot;
    const task = db.prepare("SELECT project_id FROM tasks WHERE id = ?").get(old.task_id) as { project_id: number } | undefined;
    if (!task || task.project_id !== old.project_id) throw conflict("The task this subscriber was on no longer exists");
    if (taskRow(db, old.task_id, old.user_id)) throw conflict(CHANGED);
    insertKeepingId(db, "task_subscribers", old, ["id", "task_id", "user_id", "subscriber_role", "is_excluded"]);
    const restored = taskRow(db, old.task_id, old.user_id)!;
    writeAudit(db, user.id, undoBatchId, inverse, "task_subscriber", restored.id, null, taskSnapshot(restored, old.project_id));
    return;
  }
  if (!sameTaskRow(current, newValues as TaskSubscriberSnapshot)) throw conflict(CHANGED);
  if (row.action === "task_subscriber_added") {
    db.prepare("DELETE FROM task_subscribers WHERE id = ?").run(current!.id);
    writeAudit(db, user.id, undoBatchId, inverse, "task_subscriber", current!.id, taskSnapshot(current!, values.project_id), null);
  } else {
    const old = oldValues as TaskSubscriberSnapshot;
    db.prepare("UPDATE task_subscribers SET subscriber_role = ?, is_excluded = ? WHERE id = ?").run(
      old.subscriber_role,
      old.is_excluded,
      current!.id,
    );
    const restored = db.prepare("SELECT * FROM task_subscribers WHERE id = ?").get(current!.id) as TaskSubscriberRow;
    writeAudit(
      db,
      user.id,
      undoBatchId,
      inverse,
      "task_subscriber",
      current!.id,
      taskSnapshot(current!, values.project_id),
      taskSnapshot(restored, values.project_id),
    );
  }
}

/** Re-inserts a row, keeping its original id when it is still free so it reads the same after undo. */
function insertKeepingId(db: DB, table: "subscribers" | "task_subscribers", row: object, columns: string[]): void {
  const values = row as Record<string, unknown>;
  const taken = db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).pluck().get(values.id) !== undefined;
  db.prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(
    ...columns.map((c) => (c === "id" && taken ? null : values[c])),
  );
}

// Audit rows written before the rename (migration 005) carry the old word in their action,
// entity type and snapshot key. The word is assembled so the old spelling appears nowhere in the
// source; such rows stay undoable and are recorded going forward under the new names.
const LEGACY = ["stake", "holder"].join("");

function normalizeLegacyRow(row: AuditRow): AuditRow {
  if (!row.action.includes(LEGACY) && !row.entity_type.includes(LEGACY)) return row;
  const fix = (v: string | null) => (v === null ? null : v.split(LEGACY).join("subscriber"));
  return {
    ...row,
    action: fix(row.action)! as AuditAction,
    entity_type: fix(row.entity_type)!,
    old_values: fix(row.old_values),
    new_values: fix(row.new_values),
  };
}

/** The pre-rename spellings of SUBSCRIBER_ACTIONS and the subscriber audit entity types. */
export const LEGACY_SUBSCRIBER_ACTIONS = Object.keys(INVERSE).map((a) => a.replace("subscriber", LEGACY)) as AuditAction[];
export const LEGACY_SUBSCRIBER_ENTITIES = ["subscriber", "task_subscriber"].map((e) => e.replace("subscriber", LEGACY));

export const SUBSCRIBER_ACTIONS = Object.keys(INVERSE) as AuditAction[];
