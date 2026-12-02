import { commentExcerpt, FORMER_MEMBER, parseMentionIds, parseReferenceIds, type TaskCardCommentDTO } from "@powerscape/shared";
import type { DB } from "../db/postgres.js";

/** A task's comment fields on its DTO. */
export interface CommentSummary {
  commentCount: number;
  hasUnreadComments: boolean;
  /** The newest active comment of the task's thread, for the expanded card's line; null when none. */
  latest: TaskCardCommentDTO | null;
}

export const NO_COMMENTS: CommentSummary = { commentCount: 0, hasUnreadComments: false, latest: null };

/**
 * Since when `userId` could see each project's tasks, as SQL: comments written before that count
 * as read, so joining a project doesn't light up every card. It is the earliest grant the user
 * holds now: membership (`project_members.created_at`), a project subscription
 * (`subscribers.created_at`), or, for the Global Admin and the admins of the project's workspace (who
 * see every project in it) and for the backlog (every member's), the user's own creation. Personal Board is its owner's from the start.
 * Null when the user can't see the project, so nothing there is unread for them.
 */
export function visibleSinceSql(db: DB, userId: number, projectIds: readonly number[]) {
  return db`
    SELECT p.id AS project_id,
      CASE
        WHEN p.personal_owner_id IS NOT NULL THEN CASE WHEN p.personal_owner_id = ${userId} THEN '-infinity'::timestamptz END
        WHEN p.is_backlog THEN u.created_at
        ELSE LEAST(m.created_at, s.created_at,
                   CASE WHEN u.system_role = 'global_admin' OR wa.user_id IS NOT NULL THEN u.created_at END)
      END AS since
    FROM projects p
    CROSS JOIN (SELECT created_at, system_role FROM users WHERE id = ${userId}) u
    LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = ${userId}
    LEFT JOIN subscribers s ON s.project_id = p.id AND s.user_id = ${userId}
    LEFT JOIN workspace_members wa ON wa.workspace_id = p.workspace_id AND wa.user_id = ${userId} AND wa.role = 'admin'
    WHERE p.id = ANY(${[...new Set(projectIds)]}::int[])`;
}

/**
 * Comment count, unread state and newest active comment of many tasks for one viewer, in a few
 * queries. A comment is unread for the viewer when it isn't deleted, someone else wrote it, and it
 * was written after both their read marker for the task and the moment they could see the task
 * (`visibleSinceSql`). A top-level task's `hasUnreadComments` rolls up: its own unread comments, or
 * those of any non-archived sub-task, so a parent's dot shows with the sub-task list
 * folded. The ids asked for may name a parent without its children (the Pinned list only holds
 * top-level tasks), so children's comments are aggregated through a join on `parent_id` as well as
 * directly. Sub-task rows keep their own unread (their own comments only), and `commentCount`
 * always stays per-task-own. `latest` follows the sheet's merged thread — the task's own newest
 * non-deleted comment or any non-archived sub-task's, whichever is newer; a sub-task's
 * own `latest` covers only its own comments. With no viewer (a background job), nothing is unread.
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
      ? await db<{ task_id: number; parent_id: number | null; archived: boolean; count: number; unread: boolean }[]>`
          SELECT c.task_id, t.parent_id, t.archived_at IS NOT NULL AS archived, COUNT(*) AS count, false AS unread
          FROM task_comments c
          JOIN tasks t ON t.id = c.task_id
          WHERE (c.task_id = ANY(${ids}::int[]) OR (t.parent_id = ANY(${ids}::int[]) AND t.archived_at IS NULL))
            AND c.deleted_at IS NULL
          GROUP BY c.task_id, t.parent_id, t.archived_at`
      : await db<{ task_id: number; parent_id: number | null; archived: boolean; count: number; unread: boolean }[]>`
          WITH vis AS (${visibleSinceSql(db, viewerId, tasks.map((t) => t.project_id))})
          SELECT c.task_id, t.parent_id, t.archived_at IS NOT NULL AS archived, COUNT(*) AS count,
                 COALESCE(bool_or(c.author_id IS DISTINCT FROM ${viewerId}::int
                                   AND c.created_at > COALESCE(r.read_at, '-infinity'::timestamptz)
                                   AND c.created_at > v.since), false) AS unread
          FROM task_comments c
          JOIN tasks t ON t.id = c.task_id
          LEFT JOIN vis v ON v.project_id = t.project_id
          LEFT JOIN task_comment_reads r ON r.task_id = c.task_id AND r.user_id = ${viewerId}::int
          WHERE (c.task_id = ANY(${ids}::int[]) OR (t.parent_id = ANY(${ids}::int[]) AND t.archived_at IS NULL))
            AND c.deleted_at IS NULL
          GROUP BY c.task_id, t.parent_id, t.archived_at`;
  const wanted = new Set(ids);
  for (const r of rows) {
    if (wanted.has(r.task_id)) result.set(r.task_id, { commentCount: r.count, hasUnreadComments: r.unread, latest: null });
  }
  for (const r of rows) {
    // A sub-task's unread rolls up to the parent when that parent was asked for; archived don't count.
    if (r.parent_id !== null && !r.archived && wanted.has(r.parent_id) && r.unread) {
      const parent = result.get(r.parent_id) ?? { commentCount: 0, hasUnreadComments: false, latest: null };
      parent.hasUnreadComments = true;
      result.set(r.parent_id, parent);
    }
  }
  await attachLatestComments(db, ids, result);
  return result;
}

/**
 * The newest active comment of each asked-for task's thread, one query, then the
 * mention names and reference titles inside those lines resolved in two more, so the card text
 * reads like the sheet does. Comments are visible to everyone who can see the task, and every
 * task asked for passed its project's access check, so the line needs no per-viewer filter; a
 * reference to a task that no longer exists reads "Unavailable task" as in the sheet.
 */
async function attachLatestComments(db: DB, ids: readonly number[], result: Map<number, CommentSummary>): Promise<void> {
  const newest = await db<{ for_task: number; id: number; body: string; author_name: string | null; created_at: string }[]>`
    WITH thread AS (
      SELECT c.task_id AS for_task, c.id, c.body, c.author_id, c.created_at
      FROM task_comments c
      WHERE c.task_id = ANY(${ids}::int[]) AND c.deleted_at IS NULL
      UNION ALL
      SELECT t.parent_id, c.id, c.body, c.author_id, c.created_at
      FROM task_comments c
      JOIN tasks t ON t.id = c.task_id
      WHERE t.parent_id = ANY(${ids}::int[]) AND t.archived_at IS NULL AND c.deleted_at IS NULL
    ),
    per_task AS (
      SELECT DISTINCT ON (for_task) for_task, id, body, author_id, created_at
      FROM thread
      ORDER BY for_task, created_at DESC, id DESC
    )
    SELECT p.for_task, p.id, p.body, p.created_at, a.display_name AS author_name
    FROM per_task p
    LEFT JOIN users a ON a.id = p.author_id`;
  if (newest.length === 0) return;
  const mentionIds = new Set<number>();
  const referenceIds = new Set<number>();
  for (const r of newest) {
    for (const id of parseMentionIds(r.body)) mentionIds.add(id);
    for (const id of parseReferenceIds(r.body)) referenceIds.add(id);
  }
  const names = new Map<number, string>(
    mentionIds.size === 0
      ? []
      : (await db<{ id: number; display_name: string }[]>`SELECT id, display_name FROM users WHERE id = ANY(${[...mentionIds]}::int[])`).map(
          (u) => [u.id, u.display_name],
        ),
  );
  const titles = new Map<number, string>(
    referenceIds.size === 0
      ? []
      : (await db<{ id: number; title: string }[]>`SELECT id, title FROM tasks WHERE id = ANY(${[...referenceIds]}::int[])`).map((t) => [
          t.id,
          t.title,
        ]),
  );
  for (const r of newest) {
    const entry = result.get(r.for_task) ?? { commentCount: 0, hasUnreadComments: false, latest: null };
    entry.latest = {
      id: r.id,
      authorName: r.author_name ?? FORMER_MEMBER,
      text: commentExcerpt(r.body, (id) => names.get(id) ?? null, 5, 400, (id) => titles.get(id) ?? null),
      createdAt: r.created_at,
    };
    result.set(r.for_task, entry);
  }
}
