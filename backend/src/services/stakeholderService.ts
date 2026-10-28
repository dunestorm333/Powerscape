import { randomUUID } from "node:crypto";
import {
  resolveStakeholders,
  stakeholderSetSchema,
  taskStakeholderSetSchema,
  type EffectiveStakeholderDTO,
  type StakeholderDTO,
  type StakeholderRole,
  type TaskStakeholderDTO,
  type TaskStakeholderListDTO,
} from "@powerscape/shared";
import type { DB } from "../db/sqlite.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { projectRoleFor, requireProjectRole } from "./accessService.js";
import { writeAudit, type AuditAction, type AuditRow } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { getTaskRow, type TaskRow } from "./phaseService.js";
import { getProjectRow } from "./projectService.js";

/**
 * Stakeholders (spec §2.5): accountability and visibility, not edit access. A project
 * stakeholder can read the project (accessService). Tasks inherit the project's stakeholders;
 * a task-level override adds a user (or changes their role) for that task, or excludes an
 * inherited stakeholder. One role per user per project, and per task override.
 *
 * Access (spec §4.1 Access rules): anyone who can see the project reads them. Project
 * stakeholders are managed by project admins, because being one grants read access, like
 * membership. Task overrides are part of editing a task (editor) and grant no access.
 */

export interface StakeholderRow {
  id: number;
  project_id: number;
  user_id: number;
  stakeholder_role: StakeholderRole;
}

export interface TaskStakeholderRow {
  id: number;
  task_id: number;
  user_id: number;
  stakeholder_role: StakeholderRole | null;
  is_excluded: number;
}

/** Audit snapshot of a task override; project_id lets undo re-check access. */
type TaskStakeholderSnapshot = TaskStakeholderRow & { project_id: number };

export interface StakeholderResult {
  stakeholder: StakeholderDTO;
  /** Null when nothing changed (same role as before). */
  batchId: string | null;
}

export interface TaskStakeholderResult extends TaskStakeholderListDTO {
  batchId: string | null;
}

// ---- Rows and DTOs ----

function userSummary(db: DB, userId: number): { display_name: string; email: string } {
  return db.prepare("SELECT display_name, email FROM users WHERE id = ?").get(userId) as { display_name: string; email: string };
}

function toStakeholderDTO(db: DB, row: StakeholderRow): StakeholderDTO {
  const u = userSummary(db, row.user_id);
  return {
    id: row.id,
    projectId: row.project_id,
    userId: row.user_id,
    role: row.stakeholder_role,
    displayName: u.display_name,
    email: u.email,
  };
}

function toTaskStakeholderDTO(row: TaskStakeholderRow): TaskStakeholderDTO {
  return {
    id: row.id,
    taskId: row.task_id,
    userId: row.user_id,
    role: row.stakeholder_role,
    isExcluded: row.is_excluded === 1,
  };
}

function projectRows(db: DB, projectId: number): StakeholderRow[] {
  return db.prepare("SELECT * FROM stakeholders WHERE project_id = ? ORDER BY id").all(projectId) as StakeholderRow[];
}

function taskRows(db: DB, taskId: number): TaskStakeholderRow[] {
  return db.prepare("SELECT * FROM task_stakeholders WHERE task_id = ? ORDER BY id").all(taskId) as TaskStakeholderRow[];
}

function projectRow(db: DB, projectId: number, userId: number): StakeholderRow | undefined {
  return db.prepare("SELECT * FROM stakeholders WHERE project_id = ? AND user_id = ?").get(projectId, userId) as
    | StakeholderRow
    | undefined;
}

function taskRow(db: DB, taskId: number, userId: number): TaskStakeholderRow | undefined {
  return db.prepare("SELECT * FROM task_stakeholders WHERE task_id = ? AND user_id = ?").get(taskId, userId) as
    | TaskStakeholderRow
    | undefined;
}

/** A task's effective stakeholders (spec §4.1 Stakeholder resolution). */
export function effectiveStakeholders(db: DB, task: Pick<TaskRow, "id" | "project_id">): EffectiveStakeholderDTO[] {
  const resolved = resolveStakeholders(
    projectRows(db, task.project_id).map((r) => ({ userId: r.user_id, role: r.stakeholder_role })),
    taskRows(db, task.id).map((r) => ({ userId: r.user_id, role: r.stakeholder_role, isExcluded: r.is_excluded === 1 })),
  );
  return resolved.map((s) => ({ ...s, displayName: userSummary(db, s.userId).display_name }));
}

function taskList(db: DB, task: Pick<TaskRow, "id" | "project_id">): TaskStakeholderListDTO {
  return { effective: effectiveStakeholders(db, task), overrides: taskRows(db, task.id).map(toTaskStakeholderDTO) };
}

function requireActiveUser(db: DB, userId: number): UserRow {
  const user = db.prepare("SELECT * FROM users WHERE id = ? AND is_active = 1").get(userId) as UserRow | undefined;
  if (!user) throw badRequest("User not found or inactive");
  return user;
}

// ---- Project stakeholders ----

export function listProjectStakeholders(db: DB, user: UserRow, projectId: number): StakeholderDTO[] {
  requireProjectRole(db, user, projectId, "viewer");
  return projectRows(db, projectId).map((r) => toStakeholderDTO(db, r));
}

/** Adds a stakeholder, or changes their role (one role per user per project). */
export function setProjectStakeholder(db: DB, user: UserRow, projectId: number, input: unknown): StakeholderResult {
  const data = stakeholderSetSchema.parse(input);
  requireProjectRole(db, user, projectId, "admin");
  return db.transaction(() => {
    requireActiveUser(db, data.userId);
    if (getProjectRow(db, projectId).owner_id === data.userId) {
      throw badRequest("The project owner can't also be one of its stakeholders");
    }
    const before = projectRow(db, projectId, data.userId);
    if (before?.stakeholder_role === data.role) return { stakeholder: toStakeholderDTO(db, before), batchId: null };
    const batchId = randomUUID();
    if (before) {
      db.prepare("UPDATE stakeholders SET stakeholder_role = ? WHERE id = ?").run(data.role, before.id);
      const after = { ...before, stakeholder_role: data.role };
      writeAudit(db, user.id, batchId, "stakeholder_updated", "stakeholder", before.id, before, after);
      return { stakeholder: toStakeholderDTO(db, after), batchId };
    }
    const id = Number(
      db
        .prepare("INSERT INTO stakeholders (project_id, user_id, stakeholder_role) VALUES (?, ?, ?)")
        .run(projectId, data.userId, data.role).lastInsertRowid,
    );
    const after = projectRow(db, projectId, data.userId)!;
    writeAudit(db, user.id, batchId, "stakeholder_added", "stakeholder", id, null, after);
    return { stakeholder: toStakeholderDTO(db, after), batchId };
  })();
}

/**
 * Removes a project stakeholder. Their task-level override rows in the project are kept: they
 * are explicit per-task decisions and apply again if the user is re-added.
 */
export function removeProjectStakeholder(db: DB, user: UserRow, projectId: number, userId: number): { batchId: string } {
  requireProjectRole(db, user, projectId, "admin");
  return db.transaction(() => {
    const before = projectRow(db, projectId, userId);
    if (!before) throw notFound("Stakeholder not found");
    const batchId = randomUUID();
    db.prepare("DELETE FROM stakeholders WHERE id = ?").run(before.id);
    writeAudit(db, user.id, batchId, "stakeholder_removed", "stakeholder", before.id, before, null);
    return { batchId };
  })();
}

// ---- Task overrides ----

export function listTaskStakeholders(db: DB, user: UserRow, taskId: number): TaskStakeholderListDTO {
  const task = getTaskRow(db, taskId);
  requireProjectRole(db, user, task.project_id, "viewer");
  return taskList(db, task);
}

function taskSnapshot(row: TaskStakeholderRow, projectId: number): TaskStakeholderSnapshot {
  return { ...row, project_id: projectId };
}

/** Sets a task-level override: a role for a user on this task, or an exclusion of an inherited one. */
export function setTaskStakeholder(db: DB, user: UserRow, taskId: number, input: unknown): TaskStakeholderResult {
  const data = taskStakeholderSetSchema.parse(input);
  const task = getTaskRow(db, taskId);
  requireProjectRole(db, user, task.project_id, "editor");
  return db.transaction(() => {
    const target = requireActiveUser(db, data.userId);
    const role = data.isExcluded ? null : data.role;
    if (data.isExcluded) {
      if (!projectRow(db, task.project_id, data.userId)) {
        throw badRequest("Only an inherited project stakeholder can be excluded from a task");
      }
    } else if (!projectRoleFor(db, target, task.project_id)) {
      // Overrides grant no access, so a task stakeholder must already be able to see the project.
      throw badRequest("A task stakeholder must be a member or stakeholder of the project");
    }
    const excluded = data.isExcluded ? 1 : 0;
    const before = taskRow(db, taskId, data.userId);
    if (before && before.stakeholder_role === role && before.is_excluded === excluded) {
      return { ...taskList(db, task), batchId: null };
    }
    const batchId = randomUUID();
    if (before) {
      db.prepare("UPDATE task_stakeholders SET stakeholder_role = ?, is_excluded = ? WHERE id = ?").run(role, excluded, before.id);
      const after = taskRow(db, taskId, data.userId)!;
      writeAudit(
        db,
        user.id,
        batchId,
        "task_stakeholder_updated",
        "task_stakeholder",
        before.id,
        taskSnapshot(before, task.project_id),
        taskSnapshot(after, task.project_id),
      );
    } else {
      const id = Number(
        db
          .prepare("INSERT INTO task_stakeholders (task_id, user_id, stakeholder_role, is_excluded) VALUES (?, ?, ?, ?)")
          .run(taskId, data.userId, role, excluded).lastInsertRowid,
      );
      const after = taskRow(db, taskId, data.userId)!;
      writeAudit(db, user.id, batchId, "task_stakeholder_added", "task_stakeholder", id, null, taskSnapshot(after, task.project_id));
    }
    return { ...taskList(db, task), batchId };
  })();
}

/** Removes a task override, so the user is back to whatever the project gives them. */
export function removeTaskStakeholder(db: DB, user: UserRow, taskId: number, userId: number): TaskStakeholderResult {
  const task = getTaskRow(db, taskId);
  requireProjectRole(db, user, task.project_id, "editor");
  return db.transaction(() => {
    const before = taskRow(db, taskId, userId);
    if (!before) throw notFound("Task stakeholder not found");
    const batchId = randomUUID();
    db.prepare("DELETE FROM task_stakeholders WHERE id = ?").run(before.id);
    writeAudit(db, user.id, batchId, "task_stakeholder_removed", "task_stakeholder", before.id, taskSnapshot(before, task.project_id), null);
    return { ...taskList(db, task), batchId };
  })();
}

/**
 * Audits a task's override rows as removed, before the task is deleted (the rows go with it by
 * cascade). Written before the task's own `task_deleted` row so undo, which runs newest first,
 * restores the task before its overrides.
 */
export function auditTaskStakeholdersRemoved(db: DB, userId: number, batchId: string, task: Pick<TaskRow, "id" | "project_id">): void {
  for (const row of taskRows(db, task.id)) {
    writeAudit(db, userId, batchId, "task_stakeholder_removed", "task_stakeholder", row.id, taskSnapshot(row, task.project_id), null);
  }
}

export function hasTaskStakeholders(db: DB, taskId: number): boolean {
  return db.prepare("SELECT 1 FROM task_stakeholders WHERE task_id = ?").pluck().get(taskId) !== undefined;
}

// ---- Undo / redo ----

const CHANGED = "These stakeholders have changed since, so this can't be undone";

const INVERSE: Partial<Record<AuditAction, AuditAction>> = {
  stakeholder_added: "stakeholder_removed",
  stakeholder_removed: "stakeholder_added",
  stakeholder_updated: "stakeholder_updated",
  task_stakeholder_added: "task_stakeholder_removed",
  task_stakeholder_removed: "task_stakeholder_added",
  task_stakeholder_updated: "task_stakeholder_updated",
};

const sameProjectRow = (a: StakeholderRow | undefined, b: StakeholderRow) =>
  a !== undefined && a.id === b.id && a.user_id === b.user_id && a.stakeholder_role === b.stakeholder_role;

const sameTaskRow = (a: TaskStakeholderRow | undefined, b: TaskStakeholderRow) =>
  a !== undefined &&
  a.id === b.id &&
  a.task_id === b.task_id &&
  a.user_id === b.user_id &&
  a.stakeholder_role === b.stakeholder_role &&
  a.is_excluded === b.is_excluded;

/**
 * Reverts one stakeholder or task-override audit row, recording the reversal under
 * `undoBatchId` (so undoing the undo is redo). Access is re-checked now with the same role the
 * forward action needs: admin for project stakeholders, editor for task overrides.
 */
export function undoStakeholderRow(db: DB, user: UserRow, undoBatchId: string, row: AuditRow): void {
  const oldValues = row.old_values === null ? null : JSON.parse(row.old_values);
  const newValues = row.new_values === null ? null : JSON.parse(row.new_values);
  const inverse = INVERSE[row.action];
  if (!inverse) throw badRequest("This change can't be undone");

  if (row.entity_type === "stakeholder") {
    const values = (oldValues ?? newValues) as StakeholderRow;
    requireProjectRole(db, user, values.project_id, "admin");
    const current = db.prepare("SELECT * FROM stakeholders WHERE id = ?").get(row.entity_id) as StakeholderRow | undefined;
    if (row.action === "stakeholder_removed") {
      const old = oldValues as StakeholderRow;
      if (projectRow(db, old.project_id, old.user_id)) throw conflict(CHANGED);
      insertKeepingId(db, "stakeholders", old, ["id", "project_id", "user_id", "stakeholder_role"]);
      const restored = projectRow(db, old.project_id, old.user_id)!;
      writeAudit(db, user.id, undoBatchId, inverse, "stakeholder", restored.id, null, restored);
      return;
    }
    if (!sameProjectRow(current, newValues as StakeholderRow)) throw conflict(CHANGED);
    if (row.action === "stakeholder_added") {
      db.prepare("DELETE FROM stakeholders WHERE id = ?").run(current!.id);
      writeAudit(db, user.id, undoBatchId, inverse, "stakeholder", current!.id, current, null);
    } else {
      const restored = { ...current!, stakeholder_role: (oldValues as StakeholderRow).stakeholder_role };
      db.prepare("UPDATE stakeholders SET stakeholder_role = ? WHERE id = ?").run(restored.stakeholder_role, restored.id);
      writeAudit(db, user.id, undoBatchId, inverse, "stakeholder", restored.id, current, restored);
    }
    return;
  }

  const values = (oldValues ?? newValues) as TaskStakeholderSnapshot;
  requireProjectRole(db, user, values.project_id, "editor");
  const current = db.prepare("SELECT * FROM task_stakeholders WHERE id = ?").get(row.entity_id) as TaskStakeholderRow | undefined;
  if (row.action === "task_stakeholder_removed") {
    const old = oldValues as TaskStakeholderSnapshot;
    const task = db.prepare("SELECT project_id FROM tasks WHERE id = ?").get(old.task_id) as { project_id: number } | undefined;
    if (!task || task.project_id !== old.project_id) throw conflict("The task this stakeholder was on no longer exists");
    if (taskRow(db, old.task_id, old.user_id)) throw conflict(CHANGED);
    insertKeepingId(db, "task_stakeholders", old, ["id", "task_id", "user_id", "stakeholder_role", "is_excluded"]);
    const restored = taskRow(db, old.task_id, old.user_id)!;
    writeAudit(db, user.id, undoBatchId, inverse, "task_stakeholder", restored.id, null, taskSnapshot(restored, old.project_id));
    return;
  }
  if (!sameTaskRow(current, newValues as TaskStakeholderSnapshot)) throw conflict(CHANGED);
  if (row.action === "task_stakeholder_added") {
    db.prepare("DELETE FROM task_stakeholders WHERE id = ?").run(current!.id);
    writeAudit(db, user.id, undoBatchId, inverse, "task_stakeholder", current!.id, taskSnapshot(current!, values.project_id), null);
  } else {
    const old = oldValues as TaskStakeholderSnapshot;
    db.prepare("UPDATE task_stakeholders SET stakeholder_role = ?, is_excluded = ? WHERE id = ?").run(
      old.stakeholder_role,
      old.is_excluded,
      current!.id,
    );
    const restored = db.prepare("SELECT * FROM task_stakeholders WHERE id = ?").get(current!.id) as TaskStakeholderRow;
    writeAudit(
      db,
      user.id,
      undoBatchId,
      inverse,
      "task_stakeholder",
      current!.id,
      taskSnapshot(current!, values.project_id),
      taskSnapshot(restored, values.project_id),
    );
  }
}

/** Re-inserts a row, keeping its original id when it is still free so it reads the same after undo. */
function insertKeepingId(db: DB, table: "stakeholders" | "task_stakeholders", row: object, columns: string[]): void {
  const values = row as Record<string, unknown>;
  const taken = db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).pluck().get(values.id) !== undefined;
  db.prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(
    ...columns.map((c) => (c === "id" && taken ? null : values[c])),
  );
}

export const STAKEHOLDER_ACTIONS = Object.keys(INVERSE) as AuditAction[];
