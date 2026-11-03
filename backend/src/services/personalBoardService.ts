import { randomUUID } from "node:crypto";
import {
  taskMoveToBoardSchema,
  taskMoveToRoadmapSchema,
  type ProjectDetailDTO,
  type TaskDTO,
} from "@powerscape/shared";
import type { DB } from "../db/sqlite.js";
import { badRequest } from "../errors.js";
import { isBacklogProject, isPersonalProject, requireProjectRole } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite, requireUnblocked } from "./phaseSchedule.js";
import { PERSONAL_PHASE_START, getPhaseRow, getTaskRow, toTaskDTOs, type TaskRow } from "./phaseService.js";
import { getProjectRow, toProjectDTO } from "./projectService.js";
import { auditTaskSubscribersRemoved } from "./subscriberService.js";
import { applySiblingOrder, leaveLinked, ownerOk, planOrder, saveTask, linkedPartner } from "./taskCore.js";

/** Dates of a personal project: so wide they never constrain or show anything. Its phases have no dates. */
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
        PERSONAL_PHASE_START,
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
    const before = first;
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
    // A linked sub-tasks card moves whole, both sections together; a sub-task just loses its mirror.
    const partner = linkedPartner(db, before);
    const unlinked = partner ? new Set<number>() : leaveLinked(db, user.id, batchId, before);
    const cards = [taskId, ...(partner ? [partner.id] : [])].map((id) => getTaskRow(db, id));
    const { at } = planOrder(db, phaseId, null, undefined);
    cards.forEach((card, i) => {
      const children = db.prepare("SELECT * FROM tasks WHERE parent_id = ? ORDER BY order_index, id").all(card.id) as TaskRow[];
      for (const row of [card, ...children]) {
        auditTaskSubscribersRemoved(db, user.id, batchId, row);
        db.prepare("DELETE FROM task_subscribers WHERE task_id = ?").run(row.id);
      }
      saveTask(db, user.id, batchId, card, {
        project_id: boardId,
        phase_id: phaseId,
        parent_id: null,
        order_index: at + i,
        owner_id: user.id,
      });
      for (const child of children) {
        saveTask(db, user.id, batchId, child, { project_id: boardId, phase_id: phaseId, owner_id: user.id });
      }
    });
    // Close the gap it left behind, then let the source phase unblock its successors.
    applySiblingOrder(db, user.id, batchId, planOrder(db, before.phase_id, null, undefined, before.parent_id).moves);
    completePhaseWrite(w, { touched: [before.phase_id, ...unlinked] });
    return { ...toTaskDTOs(db, [getTaskRow(db, taskId)])[0]!, batchId };
  })();
}

/**
 * Moves a top-level task of the caller's personal board or the shared backlog into a phase of a
 * project they can edit, under the rules of creating a task there. It stays theirs (the backlog
 * keeps its owner), sub-tasks go with it, and a backlog task keeps its reminder off. One undoable batch.
 */
export function moveToRoadmap(db: DB, user: UserRow, taskId: number, input: unknown): TaskDTO & { batchId: string } {
  const data = taskMoveToRoadmapSchema.parse(input);
  const first = getTaskRow(db, taskId);
  const before0 = first;
  requireProjectRole(db, user, first.project_id, "editor");
  if (!isPersonalProject(db, first.project_id) && !isBacklogProject(db, first.project_id)) {
    throw badRequest("Only tasks on your board or in the backlog can be moved to the roadmap");
  }
  if (first.parent_id !== null) throw badRequest("Move the parent task; sub-tasks go with it");
  requireProjectRole(db, user, data.projectId, "editor");
  if (isPersonalProject(db, data.projectId)) throw badRequest("Choose a roadmap project");
  return db.transaction(() => {
    const phase = getPhaseRow(db, data.phaseId);
    if (phase.project_id !== data.projectId) throw badRequest("That phase belongs to a different project");
    // A backlog task keeps its owner, who may not be a member of the target project; a board task
    // is always the caller's own. An unowned backlog task goes to the caller, so no roadmap task
    // is left without an owner.
    if (isPersonalProject(db, first.project_id) || first.owner_id === null) ownerOk(db, data.projectId, user.id);
    const batchId = randomUUID();
    const w = beginPhaseWrite(db, user.id, batchId, data.projectId);
    // A linked sub-tasks card moves whole, both sections together.
    const partner = linkedPartner(db, before0);
    const cards = [taskId, ...(partner ? [partner.id] : [])].map((id) => getTaskRow(db, id));
    const kids = cards.map((card) => db.prepare("SELECT * FROM tasks WHERE parent_id = ? ORDER BY order_index, id").all(card.id) as TaskRow[]);
    // To-do gate, as when creating a task in a blocked phase.
    if (cards.some((c, i) => c.status !== "todo" || kids[i]!.some((k) => k.status !== "todo"))) requireUnblocked(db, phase);
    const { at } = planOrder(db, phase.id, null, undefined);
    // The reminder (if any) comes along unchanged.
    cards.forEach((card, i) => {
      const owner = card.owner_id === null ? { owner_id: user.id } : {};
      saveTask(db, user.id, batchId, card, { project_id: data.projectId, phase_id: phase.id, order_index: at + i, ...owner });
      for (const child of kids[i]!) {
        saveTask(db, user.id, batchId, child, {
          project_id: data.projectId,
          phase_id: phase.id,
          ...(child.owner_id === null ? { owner_id: user.id } : {}),
        });
      }
    });
    applySiblingOrder(db, user.id, batchId, planOrder(db, first.phase_id, null, undefined).moves);
    completePhaseWrite(w, { touched: [phase.id, first.phase_id] });
    return { ...toTaskDTOs(db, [getTaskRow(db, taskId)])[0]!, batchId };
  })();
}
