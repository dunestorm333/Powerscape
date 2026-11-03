import { randomUUID } from "node:crypto";
import {
  backlogReorderSchema,
  backlogTaskCreateSchema,
  taskMoveToBacklogSchema,
  type BacklogDTO,
  type TaskDTO,
} from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";
import { badRequest, conflict } from "../errors.js";
import { requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite } from "./phaseSchedule.js";
import { PERSONAL_PHASE_START, getPhaseRow, getTaskRow, loadPhaseList, toTaskDTOs, type TaskRow } from "./phaseService.js";
import { applySiblingOrder, insertAuditedTask, leaveLinked, linkedPartner, planOrder, saveTask } from "./taskCore.js";

/** The workspace's hidden backlog project (see migration 017). */
export function backlogProjectId(db: DB): number | null {
  return (db.prepare("SELECT id FROM projects WHERE is_backlog = 1").pluck().get() as number | undefined) ?? null;
}

export function backlogProjectIds(db: DB): number[] {
  return db.prepare("SELECT id FROM projects WHERE is_backlog = 1").pluck().all() as number[];
}

/**
 * The one workspace backlog, created on first use when the migration found no user to own it.
 * It is a hidden project so every task keeps its phase and project invariants, but it never shows
 * on the roadmap, in search's project/phase results or in anyone's board.
 */
export function ensureBacklogProject(db: DB, user?: UserRow): number {
  const existing = backlogProjectId(db);
  if (existing !== null) return existing;
  const ownerId = user?.id ?? (db.prepare("SELECT id FROM users ORDER BY id LIMIT 1").pluck().get() as number | undefined);
  if (ownerId === undefined) throw badRequest("The backlog needs at least one user");
  const id = Number(
    db
      .prepare(
        `INSERT INTO projects (owner_id, name, description, color_tag, status, start_date, predicted_end_date, is_backlog)
         VALUES (?, 'Backlog', '', '#52525b', 'active', '2000-01-01', '2099-12-31', 1)`,
      )
      .run(ownerId).lastInsertRowid,
  );
  db.prepare("INSERT INTO project_phases (project_id, name, order_index, start_date, end_date) VALUES (?, 'Backlog', 0, ?, NULL)").run(
    id,
    PERSONAL_PHASE_START,
  );
  return id;
}

export function backlogPhaseId(db: DB, projectId = ensureBacklogProject(db)): number {
  return db.prepare("SELECT id FROM project_phases WHERE project_id = ? ORDER BY order_index, id LIMIT 1").pluck().get(projectId) as number;
}

export function isBacklogProject(db: DB, projectId: number): boolean {
  return db.prepare("SELECT is_backlog = 1 FROM projects WHERE id = ?").pluck().get(projectId) === 1;
}

/** GET /api/backlog: every task in the workspace backlog, in the shared order. */
export function getBacklog(db: DB, user: UserRow): BacklogDTO {
  const projectId = ensureBacklogProject(db, user);
  const phase = loadPhaseList(db, projectId).phases[0]!;
  const rows = db
    .prepare("SELECT * FROM tasks WHERE project_id = ? ORDER BY order_index, id")
    .all(projectId) as TaskRow[];
  return { projectId, phase, tasks: toTaskDTOs(db, rows) };
}

/** Adds a task straight into the backlog; its owner is optional and defaults to none. */
export function createBacklogTask(db: DB, user: UserRow, input: unknown): TaskDTO & { batchId: string } {
  const data = backlogTaskCreateSchema.parse(input);
  const ownerId = data.ownerId ?? null;
  if (ownerId !== null) {
    const active = db.prepare("SELECT 1 FROM users WHERE id = ? AND is_active = 1").pluck().get(ownerId);
    if (!active) throw badRequest("Owner must be an active user");
  }
  return db.transaction(() => {
    const projectId = ensureBacklogProject(db, user);
    const phaseId = backlogPhaseId(db, projectId);
    const { at } = planOrder(db, phaseId, null, undefined);
    const now = nowISO();
    const batchId = randomUUID();
    const task = insertAuditedTask(db, user.id, batchId, {
      project_id: projectId,
      phase_id: phaseId,
      parent_id: null,
      order_index: at,
      owner_id: ownerId,
      title: data.title,
      description: data.description,
      status: "todo",
      is_pinned: 0,
      reminder_at: null,
      reminder_sent_for: null,
      linked_id: null,
      twin_id: null,
      completed_at: null,
      created_at: now,
      updated_at: now,
    });
    return { ...toTaskDTOs(db, [getTaskRow(db, task.id)])[0]!, batchId };
  })();
}

/**
 * Moves any task the caller can edit into the workspace backlog, with its sub-tasks. The owner is
 * kept (the backlog is shared, so nobody is reassigned), and reminders are cleared: backlog tasks
 * have no reminder. A linked sub-tasks card moves whole. One audit batch, so one undo puts it back
 * with its reminder and its state.
 */
export function moveToBacklog(db: DB, user: UserRow, taskId: number, input: unknown): TaskDTO & { batchId: string } {
  taskMoveToBacklogSchema.parse(input ?? {});
  const first = getTaskRow(db, taskId);
  requireProjectRole(db, user, first.project_id, "editor");
  return db.transaction(() => {
    const before = first;
    const projectId = ensureBacklogProject(db, user);
    if (before.project_id === projectId) throw badRequest("That task is already in the backlog");
    const phaseId = backlogPhaseId(db, projectId);
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, before.project_id);
    // A linked sub-tasks card moves whole, both sections together; a sub-task just loses its mirror.
    const partner = linkedPartner(db, before);
    const unlinked = partner ? new Set<number>() : leaveLinked(db, user.id, batchId, before);
    const cards = [taskId, ...(partner ? [partner.id] : [])].map((id) => getTaskRow(db, id));
    const { at } = planOrder(db, phaseId, null, undefined);
    cards.forEach((card, i) => {
      const children = db.prepare("SELECT * FROM tasks WHERE parent_id = ? ORDER BY order_index, id").all(card.id) as TaskRow[];
      saveTask(db, user.id, batchId, card, {
        project_id: projectId,
        phase_id: phaseId,
        parent_id: null,
        order_index: at + i,
        reminder_at: null,
        reminder_sent_for: null,
      });
      for (const child of children) {
        saveTask(db, user.id, batchId, child, {
          project_id: projectId,
          phase_id: phaseId,
          reminder_at: null,
          reminder_sent_for: null,
        });
      }
    });
    applySiblingOrder(db, user.id, batchId, planOrder(db, before.phase_id, null, undefined, before.parent_id).moves);
    completePhaseWrite(w, { touched: [before.phase_id, ...unlinked] });
    return { ...toTaskDTOs(db, [getTaskRow(db, taskId)])[0]!, batchId };
  })();
}

/**
 * Saves the workspace-wide order of the backlog's top-level cards. `taskIds` must list every
 * top-level task in the backlog exactly once. One audit batch, so one undo restores the order.
 */
export function reorderBacklog(db: DB, user: UserRow, input: unknown): { tasks: TaskDTO[]; batchId: string } {
  const data = backlogReorderSchema.parse(input);
  const projectId = ensureBacklogProject(db, user);
  return db.transaction(() => {
    const current = db
      .prepare("SELECT * FROM tasks WHERE project_id = ? AND parent_id IS NULL ORDER BY order_index, id")
      .all(projectId) as TaskRow[];
    const ids = new Set(data.taskIds);
    if (ids.size !== current.length || current.some((t) => !ids.has(t.id))) {
      throw conflict("taskIds must list every task in the backlog exactly once");
    }
    const batchId = randomUUID();
    for (const taskId of data.taskIds) {
      const before = getTaskRow(db, taskId);
      if (before.order_index === data.taskIds.indexOf(taskId)) continue;
      saveTask(db, user.id, batchId, before, { order_index: data.taskIds.indexOf(taskId) });
    }
    const rows = db.prepare("SELECT * FROM tasks WHERE project_id = ? ORDER BY order_index, id").all(projectId) as TaskRow[];
    return { tasks: toTaskDTOs(db, rows), batchId };
  })();
}
