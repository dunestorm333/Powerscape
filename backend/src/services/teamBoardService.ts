import { randomUUID } from "node:crypto";
import {
  projectProgress,
  taskMoveToTeamBoardSchema,
  teamBoardPhaseLinkSchema,
  teamBoardPhaseUnlinkSchema,
  teamBoardTaskMoveSchema,
  type MemberDTO,
  type PhaseDTO,
  type PhaseListDTO,
  type ProjectDetailDTO,
  type TaskDTO,
} from "@powerscape/shared";
import { nowISO, readTransaction, single, transaction, type DB } from "../db/postgres.js";
import { badRequest, notFound } from "../errors.js";
import { AddPhaseForbidden, hasRole, isPersonalProject, projectRoleFor, projectWorkspaceId, requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { beginPhaseWrite, completePhaseWrite, requireUnblocked } from "./phaseSchedule.js";
import { getPhaseRow, getTaskRow, loadPhaseList, taskDTO, writePhaseRow, type PhaseRow, type TaskRow } from "./phaseService.js";
import { getProjectRow, loadProjectDTO, type ProjectRow } from "./projectService.js";
import { deletePhaseDependency, type PhaseDependencyRow } from "./phaseDependencyService.js";
import { PERSONAL_END, PERSONAL_START } from "./personalBoardService.js";
import { auditTaskSubscribersRemoved, dropForeignSubscribers } from "./subscriberService.js";
import { remapTaskTags } from "./tagService.js";
import { applySiblingOrder, leaveLinked, planOrder, requireUnmirrored, saveTask } from "./taskCore.js";
import { inWorkspace } from "./workspaceService.js";

/** A workspace's Unscheduled board project id, if it exists yet. */
export async function teamBoardProjectId(db: DB, workspaceId: number): Promise<number | null> {
  const [row] = await db<{ id: number }[]>`SELECT id FROM projects WHERE is_team_board AND workspace_id = ${workspaceId}`;
  return row?.id ?? null;
}

/**
 * A workspace's one Unscheduled, created on first use with a General phase (owned by the user who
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
      VALUES (${user.id}, 'Unscheduled', '', 'active', ${PERSONAL_START}, ${PERSONAL_END}, true, ${workspaceId})
      ON CONFLICT (workspace_id) WHERE is_team_board DO NOTHING
      RETURNING id`;
    if (!created) {
      const id = await teamBoardProjectId(tx, workspaceId);
      if (id === null) throw badRequest("The Unscheduled board could not be created");
      return id;
    }
    await tx`
      INSERT INTO project_phases (project_id, name, order_index, start_date)
      VALUES (${created.id}, 'General', 0, NULL)`;
    return created.id;
  });
}

/** The workspace's members, as the people an Unscheduled board task can be handed to. */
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
    // The board wears the workspace's Unscheduled board colour, which its admins choose in Settings.
    project: { ...project, color },
    dependencies: [],
    members: await workspaceMembers(db, workspaceId),
  };
}

/**
 * Moves any task the caller can edit to the end of a phase of the workspace's Unscheduled board. Sub-tasks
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
    if (before.project_id === boardId) throw badRequest("That task is already on the Unscheduled board");
    await requireUnmirrored(tx, before);
    const fromPersonal = await isPersonalProject(tx, before.project_id);
    if (!fromPersonal && (await projectWorkspaceId(tx, before.project_id)) !== workspaceId) {
      throw badRequest("Move the task to My board first to take it to another workspace");
    }
    const batchId = randomUUID();
    let phaseId = data.phaseId;
    if (phaseId === undefined) {
      phaseId = await firstBoardPhase(tx, user.id, batchId, boardId);
    } else if ((await getPhaseRow(tx, phaseId)).project_id !== boardId) {
      throw badRequest("That phase isn't on the Unscheduled board");
    }
    const keepsOwner = async (ownerId: number | null) => ownerId !== null && !fromPersonal && (await inWorkspace(tx, ownerId, workspaceId));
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

// ---- The board's columns: its own phases and every project's unscheduled ones ----

/**
 * The workspace's roadmap projects that have an unscheduled phase, in roadmap order. Every member
 * of a workspace can see all of its projects, so every viewer gets the same list.
 */
async function sourceProjects(db: DB, workspaceId: number): Promise<ProjectRow[]> {
  return db<ProjectRow[]>`
    SELECT p.* FROM projects p
    WHERE p.workspace_id = ${workspaceId} AND p.personal_owner_id IS NULL AND NOT p.is_backlog AND NOT p.is_team_board
      AND p.status <> 'archived'
      AND EXISTS (SELECT 1 FROM project_phases ph WHERE ph.project_id = p.id AND ph.start_date IS NULL AND ph.archived_at IS NULL)
    ORDER BY p.start_date, p.id`;
}

/** A roadmap project whose unscheduled phases show on its workspace's Unscheduled board. */
function isSourceProject(project: ProjectRow): boolean {
  return project.personal_owner_id === null && !project.is_backlog && !project.is_team_board && project.status !== "archived";
}

/**
 * The Unscheduled board's phase list (GET /api/projects/:teamBoardId/phases): the board's own phases
 * first, then each project's unscheduled phases with all their tasks, project by project in
 * roadmap order. Every phase says which project it belongs to and whether the viewer may edit
 * it. A phase leaves the board once it is scheduled. No phase links: the board has no dates.
 */
export async function loadTeamBoardList(db: DB, user: UserRow, boardId: number): Promise<PhaseListDTO> {
  return readTransaction(db, async (db) => {
    const board = await getProjectRow(db, boardId);
    const own = await loadPhaseList(db, boardId, user.id);
    const boardEdit = hasRole(await projectRoleFor(db, user, boardId), "editor");
    const phases: PhaseDTO[] = own.phases.map((p) => ({ ...p, board: { project: null, canEdit: boardEdit } }));
    const tasks: TaskDTO[] = [...own.tasks];
    for (const row of await sourceProjects(db, board.workspace_id!)) {
      const role = await projectRoleFor(db, user, row.id);
      if (role === null) continue;
      const project = await loadProjectDTO(db, row, role);
      const list = await loadPhaseList(db, row.id, user.id);
      const unscheduled = list.phases.filter((p) => p.startDate === null);
      const ids = new Set(unscheduled.map((p) => p.id));
      const canEdit = hasRole(role, "editor");
      for (const p of unscheduled) phases.push({ ...p, board: { project: { id: row.id, name: row.name, color: project.color }, canEdit } });
      for (const t of list.tasks) if (ids.has(t.phaseId)) tasks.push(t);
    }
    return { phases, dependencies: [], tasks, progress: projectProgress(phases.map((p) => p.progress)) };
  });
}

/** The phase is on its workspace's Unscheduled board: one of the board's own, or an unscheduled roadmap phase. */
async function onBoard(db: DB, phase: PhaseRow, workspaceId: number): Promise<boolean> {
  const project = await getProjectRow(db, phase.project_id);
  if (project.workspace_id !== workspaceId) return false;
  return project.is_team_board || (isSourceProject(project) && phase.start_date === null);
}

/** The board's first own phase, adding a General one when every phase has been linked away. */
export async function firstBoardPhase(db: DB, userId: number, batchId: string, boardId: number): Promise<number> {
  const [first] = await db<{ id: number }[]>`
    SELECT id FROM project_phases WHERE project_id = ${boardId} AND archived_at IS NULL ORDER BY order_index, id LIMIT 1`;
  if (first) return first.id;
  const [row] = await db<PhaseRow[]>`
    INSERT INTO project_phases (project_id, name, order_index, start_date) VALUES (${boardId}, 'General', 0, NULL) RETURNING *`;
  await writeAudit(db, userId, batchId, "phase_created", "phase", row!.id, null, row);
  return row!.id;
}

/**
 * Moves a top-level task, with its sub-tasks, to another phase on the Unscheduled board, which may belong
 * to another project of the workspace (or be one of the board's own). The caller needs edit
 * rights on both projects. The task keeps its owner, tags and subscribers, which all belong to
 * the workspace; a link to another task's sub-tasks ends, as on any move off a board. Started or
 * finished work can't go into a blocked phase. One undoable batch.
 */
export async function moveTaskOnTeamBoard(db: DB, user: UserRow, taskId: number, input: unknown): Promise<TaskDTO & { batchId: string }> {
  const data = teamBoardTaskMoveSchema.parse(input);
  return transaction(db, async (tx) => {
    const before = await getTaskRow(tx, taskId);
    if (before.parent_id !== null) throw badRequest("Move the sub-task's parent, or promote the sub-task first");
    if (before.archived_at !== null) throw notFound("Task not found");
    await requireProjectRole(tx, user, before.project_id, "editor");
    const target = await getPhaseRow(tx, data.phaseId);
    await requireProjectRole(tx, user, target.project_id, "editor");
    const workspaceId = await projectWorkspaceId(tx, before.project_id);
    const source = await getPhaseRow(tx, before.phase_id);
    if (workspaceId === null || !(await onBoard(tx, source, workspaceId)) || !(await onBoard(tx, target, workspaceId))) {
      throw badRequest("Both phases must be on the Unscheduled board of the same workspace");
    }
    const batchId = randomUUID();
    const projects = [...new Set([before.project_id, target.project_id])];
    const writes = [];
    for (const projectId of projects) writes.push(await beginPhaseWrite(tx, user.id, batchId, projectId));
    const unlinked = before.project_id === target.project_id ? new Set<number>() : await leaveLinked(tx, user.id, batchId, before);
    const card = await getTaskRow(tx, taskId);
    const kids = await tx<TaskRow[]>`SELECT * FROM tasks WHERE parent_id = ${card.id} ORDER BY order_index, id`;
    // To-do gate, as when creating a task in a blocked phase.
    if (target.id !== card.phase_id && (card.status !== "todo" || kids.some((k) => k.status !== "todo"))) await requireUnblocked(tx, target);
    const { at, moves } = await planOrder(tx, target.id, card.id, data.orderIndex);
    await applySiblingOrder(tx, user.id, batchId, moves);
    await saveTask(tx, user.id, batchId, card, { project_id: target.project_id, phase_id: target.id, order_index: at });
    for (const kid of kids) await saveTask(tx, user.id, batchId, kid, { project_id: target.project_id, phase_id: target.id });
    // Close the gap it left behind.
    if (source.id !== target.id) await applySiblingOrder(tx, user.id, batchId, (await planOrder(tx, source.id, null, undefined)).moves);
    for (const w of writes) await completePhaseWrite(w, { touched: [source.id, target.id, ...unlinked] });
    return { ...(await taskDTO(tx, taskId)), batchId };
  });
}

/**
 * Links one of the Unscheduled board's own phases to a roadmap project of the same workspace: the phase
 * and all its tasks move into the project as its last phase (or just before `beforePhaseId`), still unscheduled, so they stay on
 * the board under the project's name until someone schedules the phase there. Adding a phase to
 * a project is its owner's and admins' call, so linking is too. unlinkBoardPhase takes it back. One
 * undoable batch.
 */
export async function linkBoardPhase(db: DB, user: UserRow, phaseId: number, input: unknown): Promise<PhaseDTO & { batchId: string }> {
  const data = teamBoardPhaseLinkSchema.parse(input);
  return transaction(db, async (tx) => {
    const phase = await getPhaseRow(tx, phaseId);
    const board = await getProjectRow(tx, phase.project_id);
    if (!board.is_team_board) throw badRequest("Only an Unscheduled board phase that isn't linked yet can be linked to a project");
    await requireProjectRole(tx, user, board.id, "editor");
    const project = await getProjectRow(tx, data.projectId);
    if (project.workspace_id !== board.workspace_id || (await projectRoleFor(tx, user, project.id)) === null) throw notFound("Project not found");
    if (!isSourceProject(project)) throw badRequest("Choose a roadmap project that isn't archived");
    if ((await requireProjectRole(tx, user, project.id, "viewer")) !== "admin") throw new AddPhaseForbidden(project.id);
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, project.id);
    let { next } = await single(tx<{ next: number }[]>`
      SELECT COALESCE(MAX(order_index) + 1, 0) AS next FROM project_phases WHERE project_id = ${project.id} AND archived_at IS NULL`);
    if (data.beforePhaseId !== undefined) {
      const before = await getPhaseRow(tx, data.beforePhaseId);
      if (before.project_id !== project.id) throw badRequest("That phase belongs to a different project");
      // Make room: the phases from there on move one place along.
      const later = await tx<PhaseRow[]>`
        SELECT * FROM project_phases WHERE project_id = ${project.id} AND order_index >= ${before.order_index} AND archived_at IS NULL
        ORDER BY order_index DESC, id DESC`;
      for (const row of later) {
        const moved = { ...row, order_index: row.order_index + 1, updated_at: nowISO() };
        await writePhaseRow(tx, moved);
        await writeAudit(tx, user.id, batchId, "phase_updated", "phase", row.id, row, moved);
      }
      next = before.order_index;
    }
    // The tasks are audited before the phase, so undo restores the phase to the board first.
    const tasks = await tx<TaskRow[]>`SELECT * FROM tasks WHERE phase_id = ${phase.id} ORDER BY parent_id NULLS FIRST, order_index, id`;
    for (const task of tasks) await saveTask(tx, user.id, batchId, task, { project_id: project.id });
    const after: PhaseRow = { ...phase, project_id: project.id, order_index: next, start_date: null, end_date: null, updated_at: nowISO() };
    await writePhaseRow(tx, after);
    await writeAudit(tx, user.id, batchId, "phase_updated", "phase", phase.id, phase, after);
    // Close the gap in the board's own phase order.
    const rest = await tx<PhaseRow[]>`SELECT * FROM project_phases WHERE project_id = ${board.id} AND archived_at IS NULL ORDER BY order_index, id`;
    for (const [index, row] of rest.entries()) {
      if (row.order_index === index) continue;
      const moved = { ...row, order_index: index, updated_at: nowISO() };
      await writePhaseRow(tx, moved);
      await writeAudit(tx, user.id, batchId, "phase_updated", "phase", row.id, row, moved);
    }
    await completePhaseWrite(w, { touched: [phase.id] });
    const list = await loadPhaseList(tx, project.id, user.id);
    return { ...list.phases.find((p) => p.id === phase.id)!, batchId };
  });
}

/**
 * Takes a project's unscheduled phase, with all its tasks, back to its workspace's Unscheduled
 * board as a phase with no project (the reverse of linkBoardPhase), just before `beforePhaseId`
 * among the board's own phases, or at their end. The board has no phase links, so the links the
 * phase waits on go (none can wait on it while it is unscheduled). Like linking, it is the
 * project owner's and admins' call. A project may be left with no phases. One undoable batch.
 */
export async function unlinkBoardPhase(db: DB, user: UserRow, phaseId: number, input: unknown): Promise<PhaseDTO & { batchId: string }> {
  const data = teamBoardPhaseUnlinkSchema.parse(input ?? {});
  return transaction(db, async (tx) => {
    const phase = await getPhaseRow(tx, phaseId);
    const project = await getProjectRow(tx, phase.project_id);
    if (!isSourceProject(project) || phase.start_date !== null) {
      throw badRequest("Only an unscheduled phase of a roadmap project can be taken off it");
    }
    if ((await requireProjectRole(tx, user, project.id, "viewer")) !== "admin") throw new AddPhaseForbidden(project.id);
    const boardId = await ensureTeamBoard(tx, project.workspace_id!, user);
    await requireProjectRole(tx, user, boardId, "editor");
    const batchId = randomUUID();
    const w = await beginPhaseWrite(tx, user.id, batchId, project.id);
    const links = await tx<PhaseDependencyRow[]>`
      SELECT id, source_phase_id, target_phase_id FROM phase_dependencies
      WHERE source_phase_id = ${phase.id} OR target_phase_id = ${phase.id} ORDER BY id`;
    for (const link of links) await deletePhaseDependency(tx, user.id, batchId, link, project.id);
    let { next } = await single(tx<{ next: number }[]>`
      SELECT COALESCE(MAX(order_index) + 1, 0) AS next FROM project_phases WHERE project_id = ${boardId} AND archived_at IS NULL`);
    if (data.beforePhaseId !== undefined) {
      const before = await getPhaseRow(tx, data.beforePhaseId);
      if (before.project_id !== boardId) throw badRequest("That phase isn't one of the board's own");
      const later = await tx<PhaseRow[]>`
        SELECT * FROM project_phases WHERE project_id = ${boardId} AND order_index >= ${before.order_index} AND archived_at IS NULL
        ORDER BY order_index DESC, id DESC`;
      for (const row of later) {
        const moved = { ...row, order_index: row.order_index + 1, updated_at: nowISO() };
        await writePhaseRow(tx, moved);
        await writeAudit(tx, user.id, batchId, "phase_updated", "phase", row.id, row, moved);
      }
      next = before.order_index;
    }
    // The tasks are audited before the phase, so undo puts the phase back in its project first.
    const tasks = await tx<TaskRow[]>`SELECT * FROM tasks WHERE phase_id = ${phase.id} ORDER BY parent_id NULLS FIRST, order_index, id`;
    for (const task of tasks) await saveTask(tx, user.id, batchId, task, { project_id: boardId });
    const after: PhaseRow = { ...phase, project_id: boardId, order_index: next, updated_at: nowISO() };
    await writePhaseRow(tx, after);
    await writeAudit(tx, user.id, batchId, "phase_updated", "phase", phase.id, phase, after);
    // Close the gap it left in the project's phase order.
    const rest = await tx<PhaseRow[]>`SELECT * FROM project_phases WHERE project_id = ${project.id} AND archived_at IS NULL ORDER BY order_index, id`;
    for (const [index, row] of rest.entries()) {
      if (row.order_index === index) continue;
      const moved = { ...row, order_index: index, updated_at: nowISO() };
      await writePhaseRow(tx, moved);
      await writeAudit(tx, user.id, batchId, "phase_updated", "phase", row.id, row, moved);
    }
    await completePhaseWrite(w, { touched: links.map((l) => l.target_phase_id).filter((id) => id !== phase.id) });
    const list = await loadPhaseList(tx, boardId, user.id);
    return { ...list.phases.find((p) => p.id === phase.id)!, batchId };
  });
}
