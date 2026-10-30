import { randomUUID } from "node:crypto";
import { copyTitle } from "@powerscape/shared";
import type { DB } from "../db/sqlite.js";
import { badRequest } from "../errors.js";
import { requireProjectRole } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite } from "./phaseSchedule.js";
import { getTaskRow, toTaskDTOs, type TaskRow } from "./phaseService.js";
import { applySiblingOrder, leaveStack, planOrder, saveTask } from "./taskCore.js";
import { insertCopy, type TaskResultDTO } from "./taskService.js";

/**
 * Stack duplicate: copies a top-level task into a second task drawn in the same card. The copy is
 * titled "<title> (copy)", starts at To do with To do sub-tasks, keeps the description, owner,
 * quadrant, tags and reminder, and sits right after the original in the same phase. Each of its
 * sub-tasks is mirrored by the original's (they point at each other through `twin_id`). A card
 * holds at most two tasks. One audit batch, so one undo removes the copy and the stack.
 */
export function stackDuplicate(db: DB, user: UserRow, taskId: number): TaskResultDTO {
  const original = getTaskRow(db, taskId);
  requireProjectRole(db, user, original.project_id, "editor");
  if (original.parent_id !== null) throw badRequest("Sub-tasks can't be stacked; stack the parent task instead");
  if (original.stack_id !== null) throw badRequest("This card already holds two tasks");
  return db.transaction(() => {
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, original.project_id);
    const { at, moves } = planOrder(db, original.phase_id, -1, original.order_index + 1, null);
    const copy = insertCopy(db, user.id, batchId, original, { title: copyTitle(original.title), order_index: at, stack_id: null });
    applySiblingOrder(db, user.id, batchId, moves);
    const stackId = original.id;
    const copyId = copy.id;
    const children = db.prepare("SELECT * FROM tasks WHERE parent_id = ? ORDER BY order_index, id").all(original.id) as TaskRow[];
    for (const child of children) {
      const twin = insertCopy(db, user.id, batchId, child, { parent_id: copyId, order_index: child.order_index });
      saveTask(db, user.id, batchId, twin, { twin_id: child.id });
      saveTask(db, user.id, batchId, getTaskRow(db, child.id), { twin_id: twin.id });
    }
    saveTask(db, user.id, batchId, getTaskRow(db, original.id), { stack_id: stackId });
    saveTask(db, user.id, batchId, getTaskRow(db, copyId), { stack_id: stackId });
    const result = completePhaseWrite(w, { touched: [original.phase_id] });
    return { task: toTaskDTOs(db, [getTaskRow(db, copyId)])[0]!, ...result, batchId };
  })();
}

/** Splits a stacked card into two ordinary adjacent cards, each with its own sub-tasks. */
export function unstackTask(db: DB, user: UserRow, taskId: number): TaskResultDTO {
  const task = getTaskRow(db, taskId);
  requireProjectRole(db, user, task.project_id, "editor");
  if (task.stack_id === null || task.parent_id !== null) throw badRequest("This task isn't stacked");
  return db.transaction(() => {
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, task.project_id);
    const touched = leaveStack(db, user.id, batchId, task);
    const result = completePhaseWrite(w, { touched });
    return { task: toTaskDTOs(db, [getTaskRow(db, taskId)])[0]!, ...result, batchId };
  })();
}
