import { randomUUID } from "node:crypto";
import {
  taskMoveToBoardSchema,
  taskMoveToRoadmapSchema,
  type ProjectDetailDTO,
  type TaskDTO,
} from "@powerscape/shared";
import type { DB } from "../db/sqlite.js";
import { badRequest } from "../errors.js";
import { isPersonalProject, requireProjectRole } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite, requireUnblocked } from "./phaseSchedule.js";
import { getPhaseRow, getTaskRow, recomputePhaseEnd, toTaskDTOs, type TaskRow } from "./phaseService.js";
import { detachFromGroup } from "./linkService.js";
import { getProjectRow, toProjectDTO } from "./projectService.js";
import { auditTaskSubscribersRemoved } from "./subscriberService.js";
import { applySiblingOrder, checkTaskDates, ownerOk, planOrder, saveTask } from "./taskService.js";

/** Dates of a personal project: so wide they never constrain or show anything. */
export const PERSONAL_START = "2000-01-01";
export const PERSONAL_END = "2099-12-31";

/** The user's personal project id, created with a General phase on first use. */
export function ensurePersonalProject(db: DB, user: UserRow): number {
  const find = () =>
    db.prepare("SELECT id FROM projects WHERE personal_owner_id = ?").pluck().get(user.id) as number | undefined;
  return (
    find() ??
    db.transaction(() => {
      const id = Number(
        db
          .prepare(
            `INSERT INTO projects (owner_id, name, color_tag, status, start_date, predicted_end_date, personal_owner_id)
             VALUES (?, 'My board', '#6366f1', 'active', ?, ?, ?)`,
          )
          .run(user.id, PERSONAL_START, PERSONAL_END, user.id).lastInsertRowid,
      );
      db.prepare("INSERT INTO project_phases (project_id, name, order_index, start_date) VALUES (?, 'General', 0, ?)").run(
        id,
        PERSONAL_START,
      );
      return id;
    })()
  );
}

/** GET /api/personal-project: same shape as GET /api/projects/:id, with nobody but the owner. */
export function getPersonalProject(db: DB, user: UserRow): ProjectDetailDTO {
  const id = ensurePersonalProject(db, user);
  return {
    project: toProjectDTO(getProjectRow(db, id), requireProjectRole(db, user, id, "viewer")),
    dependencies: [],
    members: [],
  };
}

/**
 * Moves any task the caller can edit to the end of a phase of their personal board. The caller
 * becomes its owner; sub-tasks go along; a sub-task moved alone becomes a top-level task. The
 * task's subscriber overrides are dropped. One audit batch of task updates, so it is undoable.
 */
export function moveToBoard(db: DB, user: UserRow, taskId: number, input: unknown): TaskDTO & { batchId: string } {
  const data = taskMoveToBoardSchema.parse(input);
  const first = getTaskRow(db, taskId);
  requireProjectRole(db, user, first.project_id, "editor");
  return db.transaction(() => {
    let before = first;
    const boardId = ensurePersonalProject(db, user);
    if (before.project_id === boardId) throw badRequest("That task is already on your board");
    let phaseId = data.phaseId;
    if (phaseId === undefined) {
      phaseId = db.prepare("SELECT id FROM project_phases WHERE project_id = ? ORDER BY order_index, id LIMIT 1").pluck().get(boardId) as number;
    } else if (getPhaseRow(db, phaseId).project_id !== boardId) {
      throw badRequest("That phase isn't on your board");
    }
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, before.project_id);
    // A linked card leaves its group first (taking copies of the shared sub-tasks).
    const unlinked = detachFromGroup(db, user.id, batchId, before, { copyChildren: true });
    before = getTaskRow(db, taskId);
    const children = db.prepare("SELECT * FROM tasks WHERE parent_id = ? ORDER BY order_index, id").all(taskId) as TaskRow[];
    for (const row of [before, ...children]) {
      auditTaskSubscribersRemoved(db, user.id, batchId, row);
      db.prepare("DELETE FROM task_subscribers WHERE task_id = ?").run(row.id);
    }
    const { at } = planOrder(db, phaseId, null, undefined);
    saveTask(db, user.id, batchId, before, {
      project_id: boardId,
      phase_id: phaseId,
      parent_id: null,
      order_index: at,
      owner_id: user.id,
    });
    for (const child of children) {
      saveTask(db, user.id, batchId, child, { project_id: boardId, phase_id: phaseId, owner_id: user.id });
    }
    // Close the gap it left behind, then let the source phase recompute its end (and unblock).
    applySiblingOrder(db, user.id, batchId, planOrder(db, before.phase_id, null, undefined, before.parent_id).moves);
    recomputePhaseEnd(db, phaseId);
    completePhaseWrite(w, { touched: [before.phase_id, ...unlinked] });
    return { ...toTaskDTOs(db, [getTaskRow(db, taskId)])[0]!, batchId };
  })();
}

/**
 * Moves a top-level task of the caller's personal board into a phase of a project they can edit,
 * under the rules of creating a task there. It stays theirs; sub-tasks go with it. One undoable batch.
 */
export function moveToRoadmap(db: DB, user: UserRow, taskId: number, input: unknown): TaskDTO & { batchId: string } {
  const data = taskMoveToRoadmapSchema.parse(input);
  const first = getTaskRow(db, taskId);
  const before0 = first;
  requireProjectRole(db, user, first.project_id, "editor");
  if (!isPersonalProject(db, first.project_id)) throw badRequest("Only tasks on your board can be moved to the roadmap");
  if (first.parent_id !== null) throw badRequest("Move the parent task; sub-tasks go with it");
  requireProjectRole(db, user, data.projectId, "editor");
  if (isPersonalProject(db, data.projectId)) throw badRequest("Choose a roadmap project");
  return db.transaction(() => {
    const phase = getPhaseRow(db, data.phaseId);
    if (phase.project_id !== data.projectId) throw badRequest("That phase belongs to a different project");
    checkTaskDates(data.startDate, data.dueDate);
    ownerOk(db, data.projectId, user.id);
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, data.projectId);
    // A linked card leaves its group first (taking copies of the shared sub-tasks). A later
    // rejection rolls the whole transaction back.
    const unlinked = detachFromGroup(db, user.id, batchId, before0, { copyChildren: true });
    for (const id of unlinked) recomputePhaseEnd(db, id);
    const before = getTaskRow(db, taskId);
    const children = db.prepare("SELECT * FROM tasks WHERE parent_id = ? ORDER BY order_index, id").all(taskId) as TaskRow[];
    // To-do gate, as when creating a task in a blocked phase.
    if (before.status !== "todo" || children.some((c) => c.status !== "todo")) requireUnblocked(db, phase);
    const { at } = planOrder(db, phase.id, null, undefined);
    const dates = { start_date: data.startDate, due_date: data.dueDate };
    saveTask(db, user.id, batchId, before, { project_id: data.projectId, phase_id: phase.id, order_index: at, ...dates });
    for (const child of children) {
      saveTask(db, user.id, batchId, child, { project_id: data.projectId, phase_id: phase.id, ...dates });
    }
    applySiblingOrder(db, user.id, batchId, planOrder(db, before.phase_id, null, undefined).moves);
    recomputePhaseEnd(db, before.phase_id);
    completePhaseWrite(w, { touched: [phase.id], shiftFrom: [phase.id] });
    return { ...toTaskDTOs(db, [getTaskRow(db, taskId)])[0]!, batchId };
  })();
}
