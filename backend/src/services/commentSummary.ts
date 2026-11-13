import type { DB } from "../db/postgres.js";

/** A task's comment fields on its DTO (Phase 6.17). */
export interface CommentSummary {
  commentCount: number;
  hasUnreadComments: boolean;
}

export const NO_COMMENTS: CommentSummary = { commentCount: 0, hasUnreadComments: false };

/**
 * Since when `userId` could see each project's tasks, as SQL: comments written before that count
 * as read, so joining a project doesn't light up every card. It is the earliest grant the user
 * holds now: membership (`project_members.created_at`), a project subscription
 * (`subscribers.created_at`), or, for a system admin (who sees every roadmap project) and for the
 * shared backlog (every user's), the user's own creation. My board is its owner's from the start.
 * Null when the user can't see the project, so nothing there is unread for them.
 */
export function visibleSinceSql(db: DB, userId: number, projectIds: readonly number[]) {
  return db`
    SELECT p.id AS project_id,
      CASE
        WHEN p.personal_owner_id IS NOT NULL THEN CASE WHEN p.personal_owner_id = ${userId} THEN '-infinity'::timestamptz END
        WHEN p.is_backlog THEN u.created_at
        ELSE LEAST(m.created_at, s.created_at, CASE WHEN u.system_role = 'admin' THEN u.created_at END)
      END AS since
    FROM projects p
    CROSS JOIN (SELECT created_at, system_role FROM users WHERE id = ${userId}) u
    LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = ${userId}
    LEFT JOIN subscribers s ON s.project_id = p.id AND s.user_id = ${userId}
    WHERE p.id = ANY(${[...new Set(projectIds)]}::int[])`;
}

/**
 * Comment count and unread state of many tasks for one viewer, in one query. A comment is unread
 * for the viewer when it isn't deleted, someone else wrote it, and it was written after both their
 * read marker for the task and the moment they could see the task (`visibleSinceSql`). Each task
 * counts its own comments only: a sub-task's never roll up to its parent. With no viewer (a
 * background job), nothing is unread.
 */
export async function loadCommentSummaries(
  db: DB,
  tasks: readonly { id: number; project_id: number }[],
  viewerId: number | null,
): Promise<Map<number, CommentSummary>> {
  const result = new Map<number, CommentSummary>();
  const ids = [...new Set(tasks.map((t) => t.id))];
  if (ids.length === 0) return result;
  const rows =
    viewerId === null
      ? await db<{ task_id: number; count: number; unread: boolean }[]>`
          SELECT task_id, COUNT(*) AS count, false AS unread FROM task_comments
          WHERE task_id = ANY(${ids}::int[]) AND deleted_at IS NULL GROUP BY task_id`
      : await db<{ task_id: number; count: number; unread: boolean }[]>`
          WITH vis AS (${visibleSinceSql(db, viewerId, tasks.map((t) => t.project_id))})
          SELECT c.task_id, COUNT(*) AS count,
                 COALESCE(bool_or(c.author_id IS DISTINCT FROM ${viewerId}::int
                                  AND c.created_at > COALESCE(r.read_at, '-infinity'::timestamptz)
                                  AND c.created_at > v.since), false) AS unread
          FROM task_comments c
          JOIN tasks t ON t.id = c.task_id
          LEFT JOIN vis v ON v.project_id = t.project_id
          LEFT JOIN task_comment_reads r ON r.task_id = c.task_id AND r.user_id = ${viewerId}::int
          WHERE c.task_id = ANY(${ids}::int[]) AND c.deleted_at IS NULL
          GROUP BY c.task_id`;
  for (const r of rows) result.set(r.task_id, { commentCount: r.count, hasUnreadComments: r.unread });
  return result;
}
