import { taskBlockerAddSchema, type TaskDTO } from "@powerscape/shared";
import { transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import { hasRole, projectRoleFor, requireProjectRole } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { announceChange, projectAudience } from "./changeStream.js";
import { getTaskRow, taskDTO } from "./phaseService.js";

/** Whether `fromId` already waits on `toId`, directly or through other tasks. */
async function waitsOn(db: DB, fromId: number, toId: number): Promise<boolean> {
  const [row] = await db<{ found: boolean }[]>`
    WITH RECURSIVE up(id) AS (
      SELECT blocker_task_id FROM task_blockers WHERE blocked_task_id = ${fromId}
      UNION
      SELECT b.blocker_task_id FROM task_blockers b JOIN up ON b.blocked_task_id = up.id
    )
    SELECT EXISTS (SELECT 1 FROM up WHERE id = ${toId}) AS found`;
  return row?.found ?? false;
}

/** Tells the viewers of both tasks' boards that they changed. */
async function announce(db: DB, user: UserRow, projectIds: readonly number[]): Promise<void> {
  for (const projectId of new Set(projectIds)) await announceChange(db, "task", user.id, await projectAudience(db, projectId));
}

/**
 * Makes task `taskId` wait on `input.blockerId`: it reads as blocked until the blocker is done.
 * Needs edit rights on the blocked task and sight of the blocker. Links never loop, and a pair is
 * linked once.
 */
export async function addBlocker(db: DB, user: UserRow, taskId: number, input: unknown): Promise<TaskDTO> {
  const { blockerId } = taskBlockerAddSchema.parse(input);
  return transaction(db, async (tx) => {
    const blocked = await getTaskRow(tx, taskId);
    await requireProjectRole(tx, user, blocked.project_id, "editor");
    if (blockerId === taskId) throw badRequest("A task can't block itself");
    const blocker = await getTaskRow(tx, blockerId);
    await requireProjectRole(tx, user, blocker.project_id, "viewer");
    if (blocked.archived_at !== null || blocker.archived_at !== null) throw badRequest("Archived tasks can't be linked");
    if (await waitsOn(tx, blockerId, taskId)) throw badRequest("That would make the two tasks wait on each other");
    const inserted = await tx`
      INSERT INTO task_blockers (blocker_task_id, blocked_task_id, created_by)
      VALUES (${blockerId}, ${taskId}, ${user.id})
      ON CONFLICT DO NOTHING RETURNING 1`;
    if (inserted.length === 0) throw conflict("That task already blocks this one");
    await announce(tx, user, [blocked.project_id, blocker.project_id]);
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
