import { taskBlockerAddSchema, type TaskDTO } from "@powerscape/shared";
import { transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { hasRole, projectRoleFor, requireProjectRole } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { announceChange, projectAudience } from "./changeStream.js";
import { getPhaseRow, getTaskRow, taskDTO } from "./phaseService.js";

/**
 * Whether any of `fromIds` already waits on task `toId`, directly or through other tasks. A task
 * that waits on a phase waits on every open task in it.
 */
async function waitsOn(db: DB, fromIds: readonly number[], toId: number): Promise<boolean> {
  if (fromIds.length === 0) return false;
  const [row] = await db<{ found: boolean }[]>`
    WITH RECURSIVE edges(blocked, blocker) AS (
      SELECT blocked_task_id, blocker_task_id FROM task_blockers
      UNION ALL
      SELECT b.task_id, t.id FROM task_phase_blockers b JOIN tasks t ON t.phase_id = b.phase_id AND t.archived_at IS NULL
    ),
    up(id) AS (
      SELECT blocker FROM edges WHERE blocked = ANY(${fromIds}::int[])
      UNION
      SELECT e.blocker FROM edges e JOIN up ON e.blocked = up.id
    )
    SELECT EXISTS (SELECT 1 FROM up WHERE id = ${toId}) AS found`;
  return row?.found ?? false;
}

/** Tells the viewers of both tasks' boards that they changed. */
async function announce(db: DB, user: UserRow, projectIds: readonly number[]): Promise<void> {
  for (const projectId of new Set(projectIds)) await announceChange(db, "task", user.id, await projectAudience(db, projectId));
}

/**
 * Makes task `taskId` wait on another task (`blockerId`) or a phase (`phaseId`): it reads as blocked
 * until the blocker is done. Needs edit rights on the blocked task and sight of the blocker. Links
 * never loop, and a pair is linked once.
 */
export async function addBlocker(db: DB, user: UserRow, taskId: number, input: unknown): Promise<TaskDTO> {
  const data = taskBlockerAddSchema.parse(input);
  if ("phaseId" in data) return addPhaseBlocker(db, user, taskId, data.phaseId);
  const { blockerId } = data;
  return transaction(db, async (tx) => {
    const blocked = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, blocked.project_id, "editor");
    if (blockerId === taskId) throw badRequest("A task can't block itself");
    const blocker = await getTaskRow(tx, blockerId);
    await requireProjectRole(tx, user, blocker.project_id, "viewer");
    if (blocked.archived_at !== null || blocker.archived_at !== null) throw badRequest("Archived tasks can't be linked");
    if (await waitsOn(tx, [blockerId], taskId)) throw badRequest("That would make the two tasks wait on each other");
    const inserted = await tx`
      INSERT INTO task_blockers (blocker_task_id, blocked_task_id, created_by)
      VALUES (${blockerId}, ${taskId}, ${user.id})
      ON CONFLICT DO NOTHING RETURNING 1`;
    if (inserted.length === 0) throw conflict("That task already blocks this one");
    await announce(tx, user, [blocked.project_id, blocker.project_id]);
    return taskDTO(tx, taskId);
  });
}

/**
 * Makes task `taskId` wait on phase `phaseId` until every task in the phase is done. Needs edit
 * rights on the task and sight of the phase. A task can't wait on its own phase, nor on a phase
 * whose tasks already wait on it.
 */
async function addPhaseBlocker(db: DB, user: UserRow, taskId: number, phaseId: number): Promise<TaskDTO> {
  return transaction(db, async (tx) => {
    const blocked = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, blocked.project_id, "editor");
    const phase = await getPhaseRow(tx, phaseId);
    await requireProjectRole(tx, user, phase.project_id, "viewer");
    if (blocked.archived_at !== null) throw badRequest("Archived tasks can't be linked");
    if (blocked.phase_id === phaseId) throw badRequest("A task can't wait on its own phase");
    const inPhase = (await tx<{ id: number }[]>`SELECT id FROM tasks WHERE phase_id = ${phaseId} AND archived_at IS NULL`).map((r) => r.id);
    if (await waitsOn(tx, inPhase, taskId)) throw badRequest("That phase already waits on this task");
    const inserted = await tx`
      INSERT INTO task_phase_blockers (phase_id, task_id, created_by)
      VALUES (${phaseId}, ${taskId}, ${user.id})
      ON CONFLICT DO NOTHING RETURNING 1`;
    if (inserted.length === 0) throw conflict("That phase already blocks this task");
    await announce(tx, user, [blocked.project_id, phase.project_id]);
    return taskDTO(tx, taskId);
  });
}

/** Ends task `taskId`'s wait on `blockerId`. Needs edit rights on either task. */
export async function removeBlocker(db: DB, user: UserRow, taskId: number, blockerId: number): Promise<TaskDTO> {
  return transaction(db, async (tx) => {
    const blocked = await getTaskRow(tx, taskId);
    const blocker = await getTaskRow(tx, blockerId);
    const role = await projectRoleFor(tx, user, blocked.project_id);
    if (role === null) throw notFound("Task not found");
    // Whoever can edit the blocker may let go of it too.
    if (!hasRole(role, "editor") && !hasRole(await projectRoleFor(tx, user, blocker.project_id), "editor")) throw forbidden();
    const removed = await tx`DELETE FROM task_blockers WHERE blocker_task_id = ${blockerId} AND blocked_task_id = ${taskId} RETURNING 1`;
    if (removed.length === 0) throw notFound("That task doesn't block this one");
    await announce(tx, user, [blocked.project_id, blocker.project_id]);
    return taskDTO(tx, taskId);
  });
}

/** Ends task `taskId`'s wait on phase `phaseId`. Needs edit rights on the task or the phase's project. */
export async function removePhaseBlocker(db: DB, user: UserRow, taskId: number, phaseId: number): Promise<TaskDTO> {
  return transaction(db, async (tx) => {
    const blocked = await getTaskRow(tx, taskId);
    const phase = await getPhaseRow(tx, phaseId);
    const role = await projectRoleFor(tx, user, blocked.project_id);
    if (role === null) throw notFound("Task not found");
    // Whoever can edit the phase's project may let go of it too.
    if (!hasRole(role, "editor") && !hasRole(await projectRoleFor(tx, user, phase.project_id), "editor")) throw forbidden();
    const removed = await tx`DELETE FROM task_phase_blockers WHERE phase_id = ${phaseId} AND task_id = ${taskId} RETURNING 1`;
    if (removed.length === 0) throw notFound("That phase doesn't block this task");
    await announce(tx, user, [blocked.project_id, phase.project_id]);
    return taskDTO(tx, taskId);
  });
}
