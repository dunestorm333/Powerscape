import { randomUUID } from "node:crypto";
import { taskMoveToTeamBoardSchema, type MemberDTO, type ProjectDetailDTO, type TaskDTO } from "@powerscape/shared";
import { transaction, type DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { isPersonalProject, projectWorkspaceId, requireProjectRole } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite } from "./phaseSchedule.js";
import { getPhaseRow, getTaskRow, taskDTO, type TaskRow } from "./phaseService.js";
import { getProjectRow, loadProjectDTO } from "./projectService.js";
import { PERSONAL_END, PERSONAL_START } from "./personalBoardService.js";
import { auditTaskSubscribersRemoved, dropForeignSubscribers } from "./subscriberService.js";
import { remapTaskTags } from "./tagService.js";
import { applySiblingOrder, leaveLinked, planOrder, requireUnmirrored, saveTask } from "./taskCore.js";
import { inWorkspace } from "./workspaceService.js";

/** A workspace's Team board project id, if it exists yet. */
export async function teamBoardProjectId(db: DB, workspaceId: number): Promise<number | null> {
  const [row] = await db<{ id: number }[]>`SELECT id FROM projects WHERE is_team_board AND workspace_id = ${workspaceId}`;
  return row?.id ?? null;
}

/**
 * A workspace's one Team board, created on first use with a General phase (owned by the user who
 * first opens it). It is a hidden project so its tasks keep every phase and project invariant, but
 * it never shows on the roadmap, and every member of the workspace may edit it.
 */
export async function ensureTeamBoard(db: DB, workspaceId: number, user: UserRow): Promise<number> {
  const existing = await teamBoardProjectId(db, workspaceId);
  if (existing !== null) return existing;
  return transaction(db, async (tx) => {
    // Two first uses at once: the unique index lets one insert win and the other read it.
    const [created] = await tx<{ id: number }[]>`
      INSERT INTO projects (owner_id, name, description, status, start_date, predicted_end_date, is_team_board, workspace_id)
      VALUES (${user.id}, 'Team board', '', 'active', ${PERSONAL_START}, ${PERSONAL_END}, true, ${workspaceId})
      ON CONFLICT (workspace_id) WHERE is_team_board DO NOTHING
      RETURNING id`;
    if (!created) {
      const id = await teamBoardProjectId(tx, workspaceId);
      if (id === null) throw badRequest("The Team board could not be created");
      return id;
    }
    await tx`
      INSERT INTO project_phases (project_id, name, order_index, start_date)
      VALUES (${created.id}, 'General', 0, NULL)`;
    return created.id;
  });
}

/** The workspace's members, as the people a Team board task can be handed to. */
async function workspaceMembers(db: DB, workspaceId: number): Promise<MemberDTO[]> {
  const rows = await db<{ user_id: number; display_name: string; email: string; system_role: MemberDTO["systemRole"]; role: string }[]>`
    SELECT u.id AS user_id, u.display_name, u.email, u.system_role, wm.role
    FROM workspace_members wm JOIN users u ON u.id = wm.user_id AND u.is_active
    WHERE wm.workspace_id = ${workspaceId} ORDER BY u.display_name, u.id`;
  return rows.map((r) => ({
    userId: r.user_id,
    role: r.role === "admin" ? "admin" : "editor",
    isOwner: false,
    displayName: r.display_name,
    email: r.email,
    systemRole: r.system_role,
    isWorkspaceAdmin: r.role === "admin",
  }));
}

/** GET /api/team-board: same shape as GET /api/projects/:id, with the workspace's members as its members. */
export async function getTeamBoard(db: DB, user: UserRow, workspaceId: number): Promise<ProjectDetailDTO> {
  const id = await ensureTeamBoard(db, workspaceId, user);
  const [{ color }] = await db<{ color: string }[]>`SELECT team_board_color AS color FROM workspaces WHERE id = ${workspaceId}`;
  const project = await loadProjectDTO(db, await getProjectRow(db, id), await requireProjectRole(db, user, id, "viewer"));
  return {
    // The board wears the workspace's Team board colour, which its admins choose in Settings.
    project: { ...project, color },
    dependencies: [],
    members: await workspaceMembers(db, workspaceId),
  };
}

/**
 * Moves any task the caller can edit to the end of a phase of the workspace's Team board. Sub-tasks
 * go along; a sub-task moved alone becomes a top-level task. The task keeps its owner when that is
 * a member of the workspace, and otherwise (an unowned backlog task, or a task from My board) goes
 * to the caller. Its subscriber overrides are dropped, and tags of My board are swapped for the
 * workspace's tags of the same name. A task from another workspace goes through My board first.
 * One audit batch, so it is undoable.
 */
export async function moveToTeamBoard(db: DB, user: UserRow, taskId: number, workspaceId: number, input: unknown): Promise<TaskDTO & { batchId: string }> {
  const data = taskMoveToTeamBoardSchema.parse(input ?? {});
  const boardId = await ensureTeamBoard(db, workspaceId, user);
  return transaction(db, async (tx) => {
    const before = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, before.project_id, "editor");
    if (before.project_id === boardId) throw badRequest("That task is already on the Team board");
    await requireUnmirrored(tx, before);
    const fromPersonal = await isPersonalProject(tx, before.project_id);
    if (!fromPersonal && (await projectWorkspaceId(tx, before.project_id)) !== workspaceId) {
      throw badRequest("Move the task to My board first to take it to another workspace");
    }
    let phaseId = data.phaseId;
    if (phaseId === undefined) {
      const [first] = await tx<{ id: number }[]>`SELECT id FROM project_phases WHERE project_id = ${boardId} ORDER BY order_index, id LIMIT 1`;
      phaseId = first!.id;
    } else if ((await getPhaseRow(tx, phaseId)).project_id !== boardId) {
      throw badRequest("That phase isn't on the Team board");
    }
    const keepsOwner = async (ownerId: number | null) => ownerId !== null && !fromPersonal && (await inWorkspace(tx, ownerId, workspaceId));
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
      owner_id: (await keepsOwner(card.owner_id)) ? card.owner_id : user.id,
    });
    for (const child of children) {
      await saveTask(tx, user.id, batchId, child, {
        project_id: boardId,
        phase_id: phaseId,
        owner_id: (await keepsOwner(child.owner_id)) ? child.owner_id : user.id,
      });
    }
    const ids = [card.id, ...children.map((c) => c.id)];
    if (fromPersonal) await remapTaskTags(tx, user.id, batchId, ids, boardId, { workspaceId });
    await dropForeignSubscribers(tx, user.id, batchId, ids, workspaceId);
    // Close the gap it left behind, then let the source phase unblock its successors.
    await applySiblingOrder(tx, user.id, batchId, (await planOrder(tx, before.phase_id, null, undefined, before.parent_id)).moves);
    await completePhaseWrite(w, { touched: [before.phase_id, ...unlinked] });
    return { ...(await taskDTO(tx, taskId)), batchId };
  });
}
