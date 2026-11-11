import { randomUUID } from "node:crypto";
import { linkCandidatesQuerySchema, taskLinkSchema, type LinkCandidateDTO, type TaskDTO } from "@powerscape/shared";
import { transaction, readTransaction, type DB } from "../db/postgres.js";
import { badRequest, conflict } from "../errors.js";
import { requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite } from "./phaseSchedule.js";
import { getTaskRow, taskDTO, type TaskRow } from "./phaseService.js";
import { auditTaskSubscribersRemoved } from "./subscriberService.js";
import { leaveLinked, saveTask } from "./taskCore.js";
import { insertCopy, reopenDoneParent, type TaskResultDTO } from "./taskService.js";

/** The result of linking or unlinking: the task acted on, its partner and the usual schedule fields. */
export interface LinkResultDTO extends TaskResultDTO {
  partner: TaskDTO;
}

const children = (db: DB, parentId: number) =>
  db<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${parentId} ORDER BY order_index, id`;

/**
 * Gives `parent` a To do copy of the sub-task `src` at `orderIndex` of its list and points the two
 * at each other (`twin_id`), so edits to the shared list are mirrored.
 */
async function mirrorInto(db: DB, userId: number, batchId: string, src: TaskRow, parent: TaskRow, orderIndex: number): Promise<void> {
  const copy = await insertCopy(db, userId, batchId, src, {
    parent_id: parent.id,
    project_id: parent.project_id,
    phase_id: parent.phase_id,
    order_index: orderIndex,
  });
  await saveTask(db, userId, batchId, copy, { twin_id: src.id });
  await saveTask(db, userId, batchId, await getTaskRow(db, src.id), { twin_id: copy.id });
}

/** Deletes a sub-task (and its subscriber overrides), audited so undo restores it. */
async function deleteSub(db: DB, userId: number, batchId: string, row: TaskRow): Promise<void> {
  await auditTaskSubscribersRemoved(db, userId, batchId, row);
  await db`DELETE FROM tasks WHERE id = ${row.id}`;
  await writeAudit(db, userId, batchId, "task_deleted", "task", row.id, row, null);
}

/**
 * Links two top-level tasks of one board so they share a sub-task list while staying separate
 * cards. A task links to at most one other. `mode` matters only when both already have sub-tasks:
 * without it that is a 409 with code SUBTASKS_CONFLICT. "merge" gives both the list "this task's
 * sub-tasks, then the target's"; "overwrite" deletes the target's own sub-tasks and gives it
 * copies of this task's. When only one side has sub-tasks the other gets copies of them. New
 * copies start at To do (each task ticks its own status). One audit batch, so one undo reverts it.
 */
export async function linkSubtasks(db: DB, user: UserRow, taskId: number, input: unknown): Promise<LinkResultDTO> {
  const data = taskLinkSchema.parse(input ?? {});
  return transaction(db, async (tx) => {
    const task = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, task.project_id, "editor");
    if (task.parent_id !== null) throw badRequest("Sub-tasks can't be linked; link their parent task instead");
    if (data.targetId === taskId) throw badRequest("A task can't be linked to itself");
    const target = await getTaskRow(tx, data.targetId);
    if (target.project_id !== task.project_id) throw badRequest("Tasks can only be linked within the same board");
    if (target.parent_id !== null) throw badRequest("Sub-tasks can't be linked; link their parent task instead");
    if (task.linked_with_id !== null) throw badRequest("This task is already linked; unlink its sub-tasks first");
    if (target.linked_with_id !== null) throw badRequest("That task is already linked to another task");

    const mine = await children(tx, task.id);
    const theirs = await children(tx, target.id);
    if (mine.length > 0 && theirs.length > 0 && data.mode === undefined) {
      throw conflict(
        "Both tasks have sub-tasks: choose merge or overwrite",
        {
          subtaskCount: mine.length,
          targetSubtaskCount: theirs.length,
          subtasks: mine.map((t) => ({ title: t.title, status: t.status })),
          targetSubtasks: theirs.map((t) => ({ title: t.title, status: t.status })),
        },
        "SUBTASKS_CONFLICT",
      );
    }

    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, task.project_id);
    const gained = new Set<number>(); // tasks that received new To do sub-tasks
    if (mine.length > 0 && theirs.length === 0) {
      for (const [i, sub] of mine.entries()) await mirrorInto(tx, user.id, batchId, sub, target, i);
      gained.add(target.id);
    } else if (mine.length === 0 && theirs.length > 0) {
      for (const [i, sub] of theirs.entries()) await mirrorInto(tx, user.id, batchId, sub, task, i);
      gained.add(task.id);
    } else if (mine.length > 0 && theirs.length > 0) {
      if (data.mode === "overwrite") {
        for (const sub of theirs) await deleteSub(tx, user.id, batchId, sub);
        for (const [i, sub] of mine.entries()) await mirrorInto(tx, user.id, batchId, sub, target, i);
        gained.add(target.id);
      } else {
        // One shared list: this task's sub-tasks first, then the target's, on both cards. The
        // target is the destination: all its sub-tasks end up open (To do); this task keeps the
        // statuses of its own and receives the target's as To do copies.
        for (const [j, sub] of theirs.entries()) {
          // The destination's own sub-tasks are reopened too: after a merge every one of them is open there.
          await saveTask(tx, user.id, batchId, sub, { order_index: mine.length + j, status: "todo", completed_at: null });
        }
        for (const [i, sub] of mine.entries()) await mirrorInto(tx, user.id, batchId, sub, target, i);
        for (const [j, sub] of theirs.entries()) await mirrorInto(tx, user.id, batchId, sub, task, mine.length + j);
        gained.add(task.id);
        gained.add(target.id);
      }
    }
    await saveTask(tx, user.id, batchId, await getTaskRow(tx, task.id), { linked_with_id: target.id });
    await saveTask(tx, user.id, batchId, await getTaskRow(tx, target.id), { linked_with_id: task.id });
    // A Done task that received open sub-tasks falls back to Review.
    for (const id of gained) await reopenDoneParent(tx, user.id, batchId, id);
    const result = await completePhaseWrite(w, { touched: [task.phase_id, target.phase_id] });
    return { task: await taskDTO(tx, task.id), partner: await taskDTO(tx, target.id), ...result, batchId };
  });
}

/** Splits a link: each task keeps its own copy of the sub-task list, with its own statuses. One undoable batch. */
export async function unlinkSubtasks(db: DB, user: UserRow, taskId: number): Promise<LinkResultDTO> {
  return transaction(db, async (tx) => {
    const task = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, task.project_id, "editor");
    if (task.parent_id !== null || task.linked_with_id === null) throw badRequest("This task has no linked sub-tasks");
    const partnerId = task.linked_with_id;
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, task.project_id);
    const touched = await leaveLinked(tx, user.id, batchId, task);
    const result = await completePhaseWrite(w, { touched });
    return { task: await taskDTO(tx, taskId), partner: await taskDTO(tx, partnerId), ...result, batchId };
  });
}

/**
 * The tasks `taskId` could be linked to: other top-level tasks of the same board (project,
 * personal board or backlog) that aren't linked yet, optionally filtered by a title search `q`,
 * in board order. Capped at 100.
 */
export async function linkCandidates(db: DB, user: UserRow, taskId: number, query: unknown): Promise<LinkCandidateDTO[]> {
  const { q } = linkCandidatesQuerySchema.parse(query ?? {});
  const like = q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null;
  return readTransaction(db, async (db) => {
    const task = await getTaskRow(db, taskId);
    await requireProjectRole(db, user, task.project_id, "editor");
    if (task.parent_id !== null) throw badRequest("Sub-tasks can't be linked; link their parent task instead");
    const rows = await db<{ id: number; title: string; phase_id: number; phase_name: string; owner_id: number | null; owner_name: string | null; subtask_count: number }[]>`
      SELECT t.id, t.title, t.phase_id, ph.name AS phase_name, t.owner_id, u.display_name AS owner_name,
             (SELECT COUNT(*) FROM tasks c WHERE c.parent_id = t.id)::int AS subtask_count
      FROM tasks t
      JOIN project_phases ph ON ph.id = t.phase_id
      LEFT JOIN users u ON u.id = t.owner_id
      WHERE t.project_id = ${task.project_id} AND t.archived_at IS NULL AND t.parent_id IS NULL AND t.id <> ${task.id}
        AND t.linked_with_id IS NULL
        AND (${like}::text IS NULL OR t.title ILIKE ${like}::text)
      ORDER BY ph.order_index, t.order_index, t.id
      LIMIT 100`;
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      phaseId: r.phase_id,
      phaseName: r.phase_name,
      ownerId: r.owner_id,
      ownerName: r.owner_name,
      subtaskCount: r.subtask_count,
    }));
  });
}
