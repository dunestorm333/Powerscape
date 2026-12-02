import { randomUUID } from "node:crypto";
import {
  taskMoveToBoardSchema,
  taskMoveToRoadmapSchema,
  type ProjectDetailDTO,
  type TaskDTO,
} from "@powerscape/shared";
import { transaction, type DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { isBacklogProject, isPersonalProject, isTeamBoardProject, projectWorkspaceId, requireProjectRole } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite, requireUnblocked } from "./phaseSchedule.js";
import { PERSONAL_PHASE_START, getPhaseRow, getTaskRow, taskDTO, type TaskRow } from "./phaseService.js";
import { getProjectRow, loadProjectDTO } from "./projectService.js";
import { auditTaskSubscribersRemoved, dropForeignSubscribers } from "./subscriberService.js";
import { remapTaskTags } from "./tagService.js";
import { applySiblingOrder, leaveLinked, ownerOk, planOrder, requireUnmirrored, saveTask } from "./taskCore.js";

/** Dates of a personal project: so wide they never constrain or show anything. Its phases have no dates. */
export const PERSONAL_START = "2000-01-01";
export const PERSONAL_END = "2099-12-31";

/** The user's personal project id, created with a General phase on first use. */
export async function ensurePersonalProject(db: DB, user: UserRow): Promise<number> {
  const find = async () => (await db<{ id: number }[]>`SELECT id FROM projects WHERE personal_owner_id = ${user.id}`)[0]?.id;
  return (
    (await find()) ??
    transaction(db, async (tx) => {
      // Two first uses at once: the unique index lets one insert win and the other read it.
      const [created] = await tx<{ id: number }[]>`
        INSERT INTO projects (owner_id, name, status, start_date, predicted_end_date, personal_owner_id)
        VALUES (${user.id}, 'Personal Board', 'active', ${PERSONAL_START}, ${PERSONAL_END}, ${user.id})
        ON CONFLICT (personal_owner_id) WHERE personal_owner_id IS NOT NULL DO NOTHING
        RETURNING id`;
      if (!created) {
        const [row] = await tx<{ id: number }[]>`SELECT id FROM projects WHERE personal_owner_id = ${user.id}`;
        return row!.id;
      }
      await tx`
        INSERT INTO project_phases (project_id, name, order_index, start_date)
        VALUES (${created.id}, 'General', 0, ${PERSONAL_PHASE_START})`;
      return created.id;
    })
  );
}

/** GET /api/personal-project: same shape as GET /api/projects/:id, with nobody but the owner. */
export async function getPersonalProject(db: DB, user: UserRow): Promise<ProjectDetailDTO> {
  const id = await ensurePersonalProject(db, user);
  return {
    project: await loadProjectDTO(db, await getProjectRow(db, id), await requireProjectRole(db, user, id, "viewer")),
    dependencies: [],
    members: [],
  };
}

/**
 * Moves any task the caller can edit to the end of a phase of their personal board. The caller
 * becomes its owner; sub-tasks go along; a sub-task moved alone becomes a top-level task. The
 * task's subscriber overrides are dropped, and its workspace tags are swapped for the caller's
 * personal tags of the same name (created when missing). One audit batch, so it is undoable.
 */
export async function moveToBoard(db: DB, user: UserRow, taskId: number, input: unknown): Promise<TaskDTO & { batchId: string }> {
  const data = taskMoveToBoardSchema.parse(input);
  const boardId = await ensurePersonalProject(db, user);
  return transaction(db, async (tx) => {
    const before = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, before.project_id, "editor");
    if (before.project_id === boardId) throw badRequest("That task is already on your board");
    let phaseId = data.phaseId;
    if (phaseId === undefined) {
      const [first] = await tx<{ id: number }[]>`
        SELECT id FROM project_phases WHERE project_id = ${boardId} AND archived_at IS NULL ORDER BY order_index, id LIMIT 1`;
      phaseId = first!.id;
    } else if ((await getPhaseRow(tx, phaseId)).project_id !== boardId) {
      throw badRequest("That phase isn't on your board");
    }
    await requireUnmirrored(tx, before);
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, before.project_id);
    // Leaving the board ends the link; the partner keeps its own copy of the sub-tasks.
    const unlinked = await leaveLinked(tx, user.id, batchId, before);
    const card = await getTaskRow(tx, taskId);
    const { at } = await planOrder(tx, phaseId, null, undefined);
    const children = await tx<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${card.id} ORDER BY order_index, id`;
    for (const row of [card, ...children]) {
      await auditTaskSubscribersRemoved(tx, user.id, batchId, row);
      await tx`DELETE FROM task_subscribers WHERE task_id = ${row.id}`;
    }
    await saveTask(tx, user.id, batchId, card, {
      project_id: boardId,
      phase_id: phaseId,
      parent_id: null,
      order_index: at,
      owner_id: user.id,
    });
    for (const child of children) {
      await saveTask(tx, user.id, batchId, child, { project_id: boardId, phase_id: phaseId, owner_id: user.id });
    }
    await remapTaskTags(tx, user.id, batchId, [card.id, ...children.map((c) => c.id)], boardId, { ownerUserId: user.id });
    // Close the gap it left behind, then let the source phase unblock its successors.
    await applySiblingOrder(tx, user.id, batchId, (await planOrder(tx, before.phase_id, null, undefined, before.parent_id)).moves);
    await completePhaseWrite(w, { touched: [before.phase_id, ...unlinked] });
    return { ...(await taskDTO(tx, taskId)), batchId };
  });
}

/**
 * Moves a top-level task of the caller's personal board or the backlog into a phase of a
 * project they can edit, under the rules of creating a task there. It stays theirs (the backlog
 * keeps its owner), sub-tasks go with it, and a backlog task keeps its reminder off. A sub-task
 * moves on its own and becomes a task there. One undoable batch.
 */
export async function moveToRoadmap(db: DB, user: UserRow, taskId: number, input: unknown): Promise<TaskDTO & { batchId: string }> {
  const data = taskMoveToRoadmapSchema.parse(input);
  return transaction(db, async (tx) => {
    const first = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, first.project_id, "editor");
    const fromBoard = await isPersonalProject(tx, first.project_id);
    if (!fromBoard && !(await isBacklogProject(tx, first.project_id)) && !(await isTeamBoardProject(tx, first.project_id))) {
      throw badRequest("Only tasks on a board or in the backlog can be moved to the roadmap");
    }
    await requireUnmirrored(tx, first);
    await requireProjectRole(tx, user, data.projectId, "editor");
    if (await isPersonalProject(tx, data.projectId)) throw badRequest("Choose a roadmap project");
    const phase = await getPhaseRow(tx, data.phaseId);
    if (phase.project_id !== data.projectId) throw badRequest("That phase belongs to a different project");
    // A backlog task stays in its workspace; only Personal Board carries tasks between workspaces.
    const targetWorkspace = (await projectWorkspaceId(tx, data.projectId))!;
    if (!fromBoard && (await projectWorkspaceId(tx, first.project_id)) !== targetWorkspace) {
      throw badRequest("Move the task to Personal Board first to take it to another workspace");
    }
    // A backlog task keeps its owner, who may not be a member of the target project; a board task
    // is always the caller's own. An unowned backlog task goes to the caller, so no roadmap task
    // is left without an owner.
    if (fromBoard || first.owner_id === null) await ownerOk(tx, data.projectId, user.id);
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, data.projectId);
    // Leaving the board ends the link; the partner keeps its own copy of the sub-tasks.
    const unlinked = await leaveLinked(tx, user.id, batchId, first);
    const card = await getTaskRow(tx, taskId);
    const kids = await tx<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${card.id} ORDER BY order_index, id`;
    // To-do gate, as when creating a task in a blocked phase.
    if (card.status !== "todo" || kids.some((k) => k.status !== "todo")) await requireUnblocked(tx, phase);
    const { at } = await planOrder(tx, phase.id, null, undefined);
    // The reminder (if any) comes along unchanged.
    await saveTask(tx, user.id, batchId, card, {
      project_id: data.projectId,
      phase_id: phase.id,
      parent_id: null,
      order_index: at,
      ...(card.owner_id === null ? { owner_id: user.id } : {}),
    });
    for (const child of kids) {
      await saveTask(tx, user.id, batchId, child, {
        project_id: data.projectId,
        phase_id: phase.id,
        ...(child.owner_id === null ? { owner_id: user.id } : {}),
      });
    }
    if (fromBoard) {
      const ids = [card.id, ...kids.map((k) => k.id)];
      await remapTaskTags(tx, user.id, batchId, ids, data.projectId, { workspaceId: targetWorkspace });
      await dropForeignSubscribers(tx, user.id, batchId, ids, targetWorkspace);
    }
    await applySiblingOrder(tx, user.id, batchId, (await planOrder(tx, first.phase_id, null, undefined, first.parent_id)).moves);
    await completePhaseWrite(w, { touched: [phase.id, first.phase_id, ...unlinked] });
    return { ...(await taskDTO(tx, taskId)), batchId };
  });
}
