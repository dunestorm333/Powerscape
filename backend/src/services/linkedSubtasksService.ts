import { randomUUID } from "node:crypto";
import { copyTitle } from "@powerscape/shared";
import { transaction, type DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireProjectRole } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite } from "./phaseSchedule.js";
import { getTaskRow, taskDTO, type TaskRow } from "./phaseService.js";
import { applySiblingOrder, leaveLinked, planOrder, saveTask } from "./taskCore.js";
import { insertCopy, type TaskResultDTO } from "./taskService.js";

/**
 * Linked sub-tasks: copies a top-level task into a second task drawn in the same card. The copy is
 * titled "<title> (copy)", starts at To do with To do sub-tasks, keeps the description, owner,
 * pin, tags and reminder, and sits right after the original in the same phase. Each of its
 * sub-tasks is mirrored by the original's (they point at each other through `twin_id`). A card
 * holds at most two tasks. One audit batch, so one undo removes the copy and the link.
 */
export async function linkSubtasks(db: DB, user: UserRow, taskId: number): Promise<TaskResultDTO> {
  return transaction(db, async (tx) => {
    const original = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, original.project_id, "editor");
    if (original.parent_id !== null) throw badRequest("Sub-tasks can't be linked; link the parent task's sub-tasks instead");
    if (original.linked_id !== null) throw badRequest("This card already holds two tasks");
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, original.project_id);
    const { at, moves } = await planOrder(tx, original.phase_id, -1, original.order_index + 1, null);
    const copy = await insertCopy(tx, user.id, batchId, original, { title: copyTitle(original.title), order_index: at, linked_id: null });
    await applySiblingOrder(tx, user.id, batchId, moves);
    const linkedId = original.id;
    const copyId = copy.id;
    const children = await tx<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${original.id} ORDER BY order_index, id`;
    for (const child of children) {
      const twin = await insertCopy(tx, user.id, batchId, child, { parent_id: copyId, order_index: child.order_index });
      await saveTask(tx, user.id, batchId, twin, { twin_id: child.id });
      await saveTask(tx, user.id, batchId, await getTaskRow(tx, child.id), { twin_id: twin.id });
    }
    await saveTask(tx, user.id, batchId, await getTaskRow(tx, original.id), { linked_id: linkedId });
    await saveTask(tx, user.id, batchId, await getTaskRow(tx, copyId), { linked_id: linkedId });
    const result = await completePhaseWrite(w, { touched: [original.phase_id] });
    return { task: await taskDTO(tx, copyId), ...result, batchId };
  });
}

/** Unlinks sub-tasks: splits a linked sub-tasks card into two ordinary adjacent cards, each with its own sub-tasks. */
export async function unlinkSubtasks(db: DB, user: UserRow, taskId: number): Promise<TaskResultDTO> {
  return transaction(db, async (tx) => {
    const task = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, task.project_id, "editor");
    if (task.linked_id === null || task.parent_id !== null) throw badRequest("This task has no linked sub-tasks");
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, task.project_id);
    const touched = await leaveLinked(tx, user.id, batchId, task);
    const result = await completePhaseWrite(w, { touched });
    return { task: await taskDTO(tx, taskId), ...result, batchId };
  });
}
