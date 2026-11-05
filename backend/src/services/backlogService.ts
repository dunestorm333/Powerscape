import { randomUUID } from "node:crypto";
import {
  backlogReorderSchema,
  backlogTaskCreateSchema,
  taskMoveToBacklogSchema,
  type BacklogDTO,
  type TaskDTO,
} from "@powerscape/shared";
import { nowISO, readTransaction, transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict } from "../errors.js";
import { requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite } from "./phaseSchedule.js";
import { PERSONAL_PHASE_START, getTaskRow, loadPhaseList, taskDTO, toTaskDTOs, type TaskRow } from "./phaseService.js";
import { applySiblingOrder, insertAuditedTask, leaveLinked, linkedPartner, planOrder, saveTask } from "./taskCore.js";

/** The workspace's hidden backlog project, if it exists yet. */
export async function backlogProjectId(db: DB): Promise<number | null> {
  const [row] = await db<{ id: number }[]>`SELECT id FROM projects WHERE is_backlog`;
  return row?.id ?? null;
}

/**
 * The one workspace backlog, created on first use (owned by the user who first opens it). It is
 * a hidden project so every task keeps its phase and project invariants, but it never shows on
 * the roadmap, in search's project/phase results or in anyone's board.
 */
export async function ensureBacklogProject(db: DB, user?: UserRow): Promise<number> {
  const existing = await backlogProjectId(db);
  if (existing !== null) return existing;
  return transaction(db, async (tx) => {
    const [owner] = user ? [{ id: user.id }] : await tx<{ id: number }[]>`SELECT id FROM users ORDER BY id LIMIT 1`;
    if (!owner) throw badRequest("The backlog needs at least one user");
    // Two first uses at once: the unique index lets one insert win and the other read it.
    const [created] = await tx<{ id: number }[]>`
      INSERT INTO projects (owner_id, name, description, color_tag, status, start_date, predicted_end_date, is_backlog)
      VALUES (${owner.id}, 'Backlog', '', '#52525b', 'active', '2000-01-01', '2099-12-31', true)
      ON CONFLICT (is_backlog) WHERE is_backlog DO NOTHING
      RETURNING id`;
    if (!created) return (await backlogProjectId(tx))!;
    await tx`
      INSERT INTO project_phases (project_id, name, order_index, start_date, end_date)
      VALUES (${created.id}, 'Backlog', 0, ${PERSONAL_PHASE_START}, NULL)`;
    return created.id;
  });
}

export async function backlogPhaseId(db: DB, projectId: number): Promise<number> {
  const [row] = await db<{ id: number }[]>`
    SELECT id FROM project_phases WHERE project_id = ${projectId} ORDER BY order_index, id LIMIT 1`;
  return row!.id;
}

/** GET /api/backlog: every task in the workspace backlog, in the shared order. */
export async function getBacklog(db: DB, user: UserRow): Promise<BacklogDTO> {
  const projectId = await ensureBacklogProject(db, user);
  return readTransaction(db, async (db) => {
    const phase = (await loadPhaseList(db, projectId)).phases[0]!;
    const rows = await db<TaskRow[]>`SELECT * FROM tasks WHERE project_id = ${projectId} ORDER BY order_index, id`;
    return { projectId, phase, tasks: await toTaskDTOs(db, rows) };
  });
}

/** Adds a task straight into the backlog; its owner is optional and defaults to none. */
export async function createBacklogTask(db: DB, user: UserRow, input: unknown): Promise<TaskDTO & { batchId: string }> {
  const data = backlogTaskCreateSchema.parse(input);
  const ownerId = data.ownerId ?? null;
  const projectId = await ensureBacklogProject(db, user);
  return transaction(db, async (tx) => {
    if (ownerId !== null) {
      const [active] = await tx`SELECT 1 FROM users WHERE id = ${ownerId} AND is_active`;
      if (!active) throw badRequest("Owner must be an active user");
    }
    const phaseId = await backlogPhaseId(tx, projectId);
    const { at } = await planOrder(tx, phaseId, null, undefined);
    const now = nowISO();
    const batchId = randomUUID();
    const task = await insertAuditedTask(tx, user.id, batchId, {
      project_id: projectId,
      phase_id: phaseId,
      parent_id: null,
      order_index: at,
      owner_id: ownerId,
      title: data.title,
      description: data.description,
      status: "todo",
      is_pinned: false,
      reminder_at: null,
      reminder_sent_for: null,
      linked_id: null,
      twin_id: null,
      completed_at: null,
      created_at: now,
      updated_at: now,
    });
    return { ...(await taskDTO(tx, task.id)), batchId };
  });
}

/**
 * Moves any task the caller can edit into the workspace backlog, with its sub-tasks. The owner is
 * kept (the backlog is shared, so nobody is reassigned), and reminders are cleared: backlog tasks
 * have no reminder. A linked sub-tasks card moves whole. One audit batch, so one undo puts it back
 * with its reminder and its state.
 */
export async function moveToBacklog(db: DB, user: UserRow, taskId: number, input: unknown): Promise<TaskDTO & { batchId: string }> {
  taskMoveToBacklogSchema.parse(input ?? {});
  const projectId = await ensureBacklogProject(db, user);
  return transaction(db, async (tx) => {
    const before = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, before.project_id, "editor");
    if (before.project_id === projectId) throw badRequest("That task is already in the backlog");
    const phaseId = await backlogPhaseId(tx, projectId);
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, before.project_id);
    // A linked sub-tasks card moves whole, both sections together; a sub-task just loses its mirror.
    const partner = await linkedPartner(tx, before);
    const unlinked = partner ? new Set<number>() : await leaveLinked(tx, user.id, batchId, before);
    const cards: TaskRow[] = [];
    for (const id of [taskId, ...(partner ? [partner.id] : [])]) cards.push(await getTaskRow(tx, id));
    const { at } = await planOrder(tx, phaseId, null, undefined);
    for (const [i, card] of cards.entries()) {
      const children = await tx<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${card.id} ORDER BY order_index, id`;
      await saveTask(tx, user.id, batchId, card, {
        project_id: projectId,
        phase_id: phaseId,
        parent_id: null,
        order_index: at + i,
        reminder_at: null,
        reminder_sent_for: null,
      });
      for (const child of children) {
        await saveTask(tx, user.id, batchId, child, {
          project_id: projectId,
          phase_id: phaseId,
          reminder_at: null,
          reminder_sent_for: null,
        });
      }
    }
    await applySiblingOrder(tx, user.id, batchId, (await planOrder(tx, before.phase_id, null, undefined, before.parent_id)).moves);
    await completePhaseWrite(w, { touched: [before.phase_id, ...unlinked] });
    return { ...(await taskDTO(tx, taskId)), batchId };
  });
}

/**
 * Saves the workspace-wide order of the backlog's top-level cards. `taskIds` must list every
 * top-level task in the backlog exactly once. One audit batch, so one undo restores the order.
 */
export async function reorderBacklog(db: DB, user: UserRow, input: unknown): Promise<{ tasks: TaskDTO[]; batchId: string }> {
  const data = backlogReorderSchema.parse(input);
  const projectId = await ensureBacklogProject(db, user);
  return transaction(db, async (tx) => {
    const current = await tx<TaskRow[]>`
      SELECT * FROM tasks WHERE project_id = ${projectId} AND parent_id IS NULL ORDER BY order_index, id FOR UPDATE`;
    const ids = new Set(data.taskIds);
    if (ids.size !== current.length || current.some((t) => !ids.has(t.id))) {
      throw conflict("taskIds must list every task in the backlog exactly once");
    }
    const batchId = randomUUID();
    for (const [index, taskId] of data.taskIds.entries()) {
      const before = await getTaskRow(tx, taskId);
      if (before.order_index === index) continue;
      await saveTask(tx, user.id, batchId, before, { order_index: index });
    }
    const rows = await tx<TaskRow[]>`SELECT * FROM tasks WHERE project_id = ${projectId} ORDER BY order_index, id`;
    return { tasks: await toTaskDTOs(tx, rows), batchId };
  });
}
