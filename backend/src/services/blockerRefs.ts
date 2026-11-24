import type { TaskBlockerRefDTO } from "@powerscape/shared";
import type { DB } from "../db/postgres.js";
import { projectRoleFor } from "./accessService.js";
import type { UserRow } from "./authService.js";

export interface BlockerRefs {
  blockedBy: TaskBlockerRefDTO[];
  blocking: TaskBlockerRefDTO[];
}

interface LinkRow {
  blocker_task_id: number;
  blocked_task_id: number;
  other_id: number;
  title: string;
  status: string;
  archived_at: string | null;
  project_id: number;
  place: "roadmap" | "backlog" | "board" | "team-board";
}

/**
 * Both ends of every blocker link touching `taskIds`, resolved for the viewer: a task in a project
 * they can't read is unavailable, with no title. With no viewer (background work) every task is
 * readable.
 */
export async function loadBlockerRefs(db: DB, taskIds: readonly number[], viewerId: number | null): Promise<Map<number, BlockerRefs>> {
  const result = new Map<number, BlockerRefs>();
  if (taskIds.length === 0) return result;
  const ids = [...new Set(taskIds)];
  const rows = await db<(LinkRow & { side: "blockedBy" | "blocking"; owner_id: number })[]>`
    SELECT b.blocker_task_id, b.blocked_task_id, 'blockedBy' AS side, b.blocked_task_id AS owner_id,
           t.id AS other_id, t.title, t.status, t.archived_at, t.project_id, 
           CASE WHEN p.is_backlog THEN 'backlog' WHEN p.personal_owner_id IS NOT NULL THEN 'board' WHEN p.is_team_board THEN 'team-board' ELSE 'roadmap' END AS place
    FROM task_blockers b JOIN tasks t ON t.id = b.blocker_task_id JOIN projects p ON p.id = t.project_id
    WHERE b.blocked_task_id = ANY(${ids}::int[])
    UNION ALL
    SELECT b.blocker_task_id, b.blocked_task_id, 'blocking' AS side, b.blocker_task_id AS owner_id,
           t.id AS other_id, t.title, t.status, t.archived_at, t.project_id, 
           CASE WHEN p.is_backlog THEN 'backlog' WHEN p.personal_owner_id IS NOT NULL THEN 'board' WHEN p.is_team_board THEN 'team-board' ELSE 'roadmap' END AS place
    FROM task_blockers b JOIN tasks t ON t.id = b.blocked_task_id JOIN projects p ON p.id = t.project_id
    WHERE b.blocker_task_id = ANY(${ids}::int[])
    ORDER BY other_id`;
  if (rows.length === 0) return result;

  const readable = new Map<number, boolean>();
  if (viewerId !== null) {
    const [viewer] = await db<UserRow[]>`SELECT * FROM users WHERE id = ${viewerId}`;
    for (const projectId of new Set(rows.map((r) => r.project_id))) {
      readable.set(projectId, viewer !== undefined && (await projectRoleFor(db, viewer, projectId)) !== null);
    }
  }
  for (const r of rows) {
    const available = viewerId === null || readable.get(r.project_id) === true;
    const ref: TaskBlockerRefDTO = {
      taskId: r.other_id,
      title: available ? r.title : "",
      done: r.status === "done" || r.archived_at !== null,
      projectId: available ? r.project_id : null,
      place: available ? r.place : null,
      available,
    };
    const entry = result.get(r.owner_id) ?? { blockedBy: [], blocking: [] };
    entry[r.side].push(ref);
    result.set(r.owner_id, entry);
  }
  return result;
}
