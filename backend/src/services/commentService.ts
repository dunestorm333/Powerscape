import {
  COMMENT_PAGE_SIZE,
  FORMER_MEMBER,
  commentFirstLine,
  commentWriteSchema,
  mentionToken,
  parseMentionIds,
  parseReferenceIds,
  replaceMentions,
  resolveSubscribers,
  type CommentAuthorDTO,
  type CommentReadResultDTO,
  type CommentReferenceDTO,
  type CommentThreadTaskDTO,
  type CommentUnreadSummaryDTO,
  type MentionCandidateDTO,
  type MentionCandidateListDTO,
  type ReferenceCandidateDTO,
  type ReferenceCandidateListDTO,
  type TaskCommentDTO,
  type TaskCommentPageDTO,
  type TaskCommentResultDTO,
} from "@powerscape/shared";
import { nowISO, single, transaction, type DB } from "../db/postgres.js";
import { badRequest, conflict, forbidden, HttpError, notFound } from "../errors.js";
import { administersProjectWorkspace, projectRoleFor } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { announceChange, projectAudience } from "./changeStream.js";
import { loadCommentSummaries } from "./commentSummary.js";
import { notify } from "./notificationService.js";
import { getTaskRow, type TaskRow } from "./phaseService.js";
import { currentApiKeyId } from "./requestContext.js";

/**
 * Task comments and mentions. Anyone who can see a task (viewers and subscribers
 * included) can read and post its comments, since a comment doesn't change the task; authors edit
 * their own, and authors, project admins and system admins delete them, leaving a placeholder.
 * Archived tasks keep their comments read only. Comments are not audited: they aren't in the
 * activity log and can't be undone.
 *
 * Mentions are `@[user:<id>]` tokens in the text. On every write the server keeps only tokens of
 * people who can see the task (`taskAudience`); any other token becomes plain "@Name" text. A
 * `comment_mention` notification goes to each person a post mentions, or an edit newly mentions,
 * never to the author.
 *
 * A top-level task's thread is the merged timeline of its own comments
 * and those of its non-archived sub-tasks: pages, counts and read markers work over the thread,
 * while a sub-task's own sheet lists only its own comments. And task references are `!![task:<id>]`
 * tokens: on every write the server refuses tokens that don't name a task in the commented task's
 * project (archived ones are kept; the chip strikes them through), and reads resolve the rest for
 * the reader. A reference only links: it notifies nobody and copies nothing.
 */

interface CommentRow {
  id: number;
  task_id: number;
  author_id: number | null;
  body: string;
  api_key_id: number | null;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
}

/** A comment with what its DTO shows besides the row. */
interface CommentListRow extends CommentRow {
  author_name: string | null;
  author_avatar: string | null;
  author_accent: string | null;
  via_key: string | null;
}

interface AudienceUser {
  id: number;
  display_name: string;
  email: string;
  avatar_url: string | null;
  accent_color: string;
}

/** What the signed-in user may do on a task's comments. */
interface TaskAccess {
  task: TaskRow;
  /** Project admin or system admin: may delete anyone's comment. */
  isAdmin: boolean;
  archived: boolean;
}

const ARCHIVED = "This task is archived, so its comments are read only";

/** The task and the user's access to its comments: 404 when they can't see it, as for reading the task. */
async function taskAccess(db: DB, user: UserRow, taskId: number): Promise<TaskAccess> {
  const task = await getTaskRow(db, taskId);
  const role = await projectRoleFor(db, user, task.project_id);
  if (!role) throw notFound("Project not found");
  // The backlog makes everyone an editor, so a system admin is told apart by their own role.
  return {
    task,
    isAdmin: role === "admin" || (await administersProjectWorkspace(db, user, task.project_id)),
    archived: task.archived_at !== null,
  };
}

/**
 * Who can see a task, for the mention picker and for keeping mentions: on My board only its owner;
 * in the backlog every member of its workspace; elsewhere the project's members and the task's effective
 * subscribers (project subscribers minus the task's exclusions, plus its own). Active users only,
 * by name.
 */
export async function taskAudience(db: DB, task: Pick<TaskRow, "id" | "project_id">): Promise<AudienceUser[]> {
  const project = await single(db<{ personal_owner_id: number | null; is_backlog: boolean; workspace_id: number | null }[]>`
    SELECT personal_owner_id, is_backlog, workspace_id FROM projects WHERE id = ${task.project_id}`);
  let ids: number[];
  if (project.personal_owner_id !== null) ids = [project.personal_owner_id];
  else if (project.is_backlog) {
    ids = (await db<{ user_id: number }[]>`
      SELECT user_id FROM workspace_members WHERE workspace_id = ${project.workspace_id}`).map((r) => r.user_id);
  } else {
    const members = await db<{ user_id: number }[]>`SELECT user_id FROM project_members WHERE project_id = ${task.project_id}`;
    const projectSubs = await db<{ user_id: number; subscriber_role: "reviewer" | "approver" | "notify" | "cc" }[]>`
      SELECT user_id, subscriber_role FROM subscribers WHERE project_id = ${task.project_id}`;
    const overrides = await db<{ user_id: number; subscriber_role: "reviewer" | "approver" | "notify" | "cc" | null; is_excluded: boolean }[]>`
      SELECT user_id, subscriber_role, is_excluded FROM task_subscribers WHERE task_id = ${task.id}`;
    const subscribers = resolveSubscribers(
      projectSubs.map((s) => ({ userId: s.user_id, role: s.subscriber_role })),
      overrides.map((o) => ({ userId: o.user_id, role: o.subscriber_role, isExcluded: o.is_excluded })),
    );
    ids = [...new Set([...members.map((m) => m.user_id), ...subscribers.map((s) => s.userId)])];
  }
  return db<AudienceUser[]>`
    SELECT id, display_name, email, avatar_url, accent_color FROM users
    WHERE is_active AND id = ANY(${ids}::int[])
    ORDER BY lower(display_name), id`;
}

/**
 * The tasks whose comments one task's sheet shows: a top-level task's own thread is
 * itself plus its non-archived sub-tasks; a sub-task's is itself alone. It reads the structure as
 * it is now, so nesting or promoting a task moves its comments between timelines.
 */
async function threadTaskIds(db: DB, task: TaskRow): Promise<number[]> {
  if (task.parent_id !== null) return [task.id];
  const children = await db<{ id: number }[]>`SELECT id FROM tasks WHERE parent_id = ${task.id} AND archived_at IS NULL ORDER BY id`;
  return [task.id, ...children.map((c) => c.id)];
}

/** GET /api/tasks/:id/comments/mention-candidates: who the picker offers (never the asker). */
export async function mentionCandidates(db: DB, user: UserRow, taskId: number): Promise<MentionCandidateListDTO> {
  const { task } = await taskAccess(db, user, taskId);
  const users: MentionCandidateDTO[] = (await taskAudience(db, task))
    .filter((u) => u.id !== user.id)
    .map((u) => ({ id: u.id, displayName: u.display_name, email: u.email, avatarUrl: u.avatar_url, accentColor: u.accent_color }));
  return { users };
}

/**
 * The stored form of a comment's text: tokens of people who can see the task stay (the author's
 * own included); any other token becomes "@Name" text, or goes when no such user exists.
 * Returns the text and the ids it mentions.
 */
async function keepVisibleMentions(db: DB, task: TaskRow, body: string): Promise<{ body: string; mentioned: number[] }> {
  const ids = parseMentionIds(body);
  if (ids.length === 0) return { body, mentioned: [] };
  const audience = new Set((await taskAudience(db, task)).map((u) => u.id));
  const invalid = ids.filter((id) => !audience.has(id));
  if (invalid.length === 0) return { body, mentioned: ids };
  const names = await userNames(db, invalid);
  const kept = replaceMentions(body, (id) => (audience.has(id) ? mentionToken(id) : names.has(id) ? `@${names.get(id)}` : ""));
  return { body: kept, mentioned: ids.filter((id) => audience.has(id)) };
}

async function userNames(db: DB, ids: readonly number[]): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db<{ id: number; display_name: string }[]>`SELECT id, display_name FROM users WHERE id = ANY(${[...ids]}::int[])`;
  return new Map(rows.map((r) => [r.id, r.display_name]));
}

/** Titles of tasks by id; a deleted task simply has no entry. */
async function taskTitles(db: DB, ids: readonly number[]): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db<{ id: number; title: string }[]>`SELECT id, title FROM tasks WHERE id = ANY(${[...ids]}::int[])`;
  return new Map(rows.map((r) => [r.id, r.title]));
}

/**
 * The reference check on a write: every `!![task:<id>]` token must name a task in the
 * same project as the commented task. Archived ones pass (the chip strikes them through), and so
 * does the commented task itself — only the picker leaves it out. Unknown ids and other projects
 * are refused, naming the offenders like the mention check does.
 */
async function checkReferences(db: DB, task: TaskRow, body: string): Promise<void> {
  const ids = parseReferenceIds(body);
  if (ids.length === 0) return;
  const inProject = await db<{ id: number }[]>`
    SELECT id FROM tasks WHERE id = ANY(${ids}::int[]) AND project_id = ${task.project_id}`;
  const outside = ids.filter((id) => !inProject.some((r) => r.id === id));
  if (outside.length > 0) throw badRequest(`Only tasks in this task's project can be referenced (not task ${outside.join(", ")})`);
}

function validBody(input: unknown): string {
  const parsed = commentWriteSchema.parse(input);
  return parsed.body;
}

/** Re-validates the length once invalid mentions have become names. */
function checkStored(body: string): string {
  const again = commentWriteSchema.safeParse({ body });
  if (!again.success) throw badRequest(again.error.issues[0]?.message ?? "Invalid comment");
  return again.data.body;
}

// ---- DTOs ----

async function loadRows(
  db: DB,
  where: { taskIds: readonly number[]; before: number | null; limit: number } | { ids: readonly number[] },
): Promise<CommentListRow[]> {
  const select = db`
    SELECT c.*, u.display_name AS author_name, u.avatar_url AS author_avatar, u.accent_color AS author_accent, k.name AS via_key
    FROM task_comments c
    LEFT JOIN users u ON u.id = c.author_id
    LEFT JOIN api_keys k ON k.id = c.api_key_id`;
  if ("ids" in where) return db<CommentListRow[]>`${select} WHERE c.id = ANY(${[...where.ids]}::int[]) ORDER BY c.id`;
  return db<CommentListRow[]>`
    ${select} WHERE c.task_id = ANY(${[...where.taskIds]}::int[]) AND (${where.before}::int IS NULL OR c.id < ${where.before}::int)
    ORDER BY c.id DESC LIMIT ${where.limit}`;
}

/**
 * Reference entries for every id the page's comments mention, resolved for the reading user: the
 * task exists and they can read its project (`projectRoleFor`, which covers system admins and
 * subscribers just as `taskAccess` does, asked once per project), or it reads "Unavailable task".
 */
async function resolveReferences(db: DB, user: UserRow, ids: readonly number[]): Promise<Map<number, CommentReferenceDTO>> {
  const found =
    ids.length === 0
      ? []
      : await db<{ id: number; title: string; archived_at: string | null; project_id: number }[]>`
          SELECT id, title, archived_at, project_id FROM tasks WHERE id = ANY(${[...ids]}::int[])`;
  const readable = new Map<number, boolean>();
  for (const t of found) {
    if (!readable.has(t.project_id)) readable.set(t.project_id, (await projectRoleFor(db, user, t.project_id)) !== null);
  }
  const byId = new Map(found.map((t) => [t.id, t]));
  return new Map(
    ids.map((id) => {
      const t = byId.get(id);
      const available = t !== undefined && readable.get(t.project_id) === true;
      return [
        id,
        available
          ? { taskId: id, title: t!.title, archived: t!.archived_at !== null, available: true }
          : { taskId: id, title: "", archived: false, available: false },
      ];
    }),
  );
}

async function toDTOs(db: DB, user: UserRow, access: TaskAccess, rows: readonly CommentListRow[]): Promise<TaskCommentDTO[]> {
  const names = await userNames(db, [...new Set(rows.flatMap((r) => parseMentionIds(r.body)))]);
  const references = await resolveReferences(db, user, [...new Set(rows.flatMap((r) => parseReferenceIds(r.body)))]);
  return rows.map((r) => {
    const author: CommentAuthorDTO =
      r.author_id === null || r.author_name === null
        ? { id: null, name: FORMER_MEMBER, avatarUrl: null, accentColor: null }
        : { id: r.author_id, name: r.author_name, avatarUrl: r.author_avatar, accentColor: r.author_accent };
    const live = r.deleted_at === null && !access.archived;
    const own = r.author_id === user.id;
    return {
      id: r.id,
      taskId: r.task_id,
      author,
      body: r.body,
      mentions: parseMentionIds(r.body)
        .filter((id) => names.has(id))
        .map((id) => ({ userId: id, name: names.get(id)! })),
      references: parseReferenceIds(r.body).map((id) => references.get(id)!),
      createdAt: r.created_at,
      editedAt: r.edited_at,
      deletedAt: r.deleted_at,
      viaKey: r.via_key,
      canEdit: live && own,
      canDelete: live && (own || access.isAdmin),
    };
  });
}

async function commentCount(db: DB, taskId: number): Promise<number> {
  const { count } = await single(db<{ count: number }[]>`SELECT COUNT(*) AS count FROM task_comments WHERE task_id = ${taskId} AND deleted_at IS NULL`);
  return count;
}

/**
 * The live count of the thread as the sheet that shows the commenting task's comments sees it
 *: written on a parent, the parent's merged thread; written on a sub-task, the
 * parent's, because the parent's page header is what shows the merged count too.
 */
async function threadCommentCount(db: DB, task: TaskRow): Promise<number> {
  const sheet = task.parent_id === null ? task : await getTaskRow(db, task.parent_id);
  const ids = await threadTaskIds(db, sheet);
  const { count } = await single(db<{ count: number }[]>`
    SELECT COUNT(*) AS count FROM task_comments WHERE task_id = ANY(${ids}::int[]) AND deleted_at IS NULL`);
  return count;
}

async function result(db: DB, user: UserRow, access: TaskAccess, commentId: number): Promise<TaskCommentResultDTO> {
  const [dto] = await toDTOs(db, user, access, await loadRows(db, { ids: [commentId] }));
  return {
    comment: dto!,
    commentCount: await commentCount(db, access.task.id),
    threadCommentCount: await threadCommentCount(db, access.task),
  };
}

// ---- Reading ----

export interface CommentPageQuery {
  /** Only comments older than this one (a previous page's `nextBefore`). */
  before?: number | undefined;
  limit?: number | undefined;
}

/**
 * GET /api/tasks/:id/comments: the latest page (or the one before `before`), oldest first. On a
 * top-level task that is the merged thread: its own comments and its non-archived sub-tasks',
 * paged together by comment id, each keeping the `taskId` it was written on. The
 * counts cover the thread; `threadTasks` names the sub-tasks on the page for the source chips.
 */
export async function listComments(db: DB, user: UserRow, taskId: number, query: CommentPageQuery = {}): Promise<TaskCommentPageDTO> {
  const access = await taskAccess(db, user, taskId);
  const limit = query.limit ?? COMMENT_PAGE_SIZE;
  const thread = await threadTaskIds(db, access.task);
  const rows = await loadRows(db, { taskIds: thread, before: query.before ?? null, limit: limit + 1 });
  const hasOlder = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  const { total, live } = await single(db<{ total: number; live: number }[]>`
    SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE deleted_at IS NULL) AS live FROM task_comments
    WHERE task_id = ANY(${thread}::int[])`);
  return {
    taskId,
    comments: await toDTOs(db, user, access, page),
    commentCount: live,
    total,
    hasOlder,
    nextBefore: hasOlder ? page[0]!.id : null,
    canComment: !access.archived,
    threadTasks: await threadTasksOnPage(db, access.task, page),
  };
}

/** The sub-tasks whose comments are on this page, by their current titles; empty on a sub-task's page. */
async function threadTasksOnPage(db: DB, task: TaskRow, page: readonly CommentListRow[]): Promise<CommentThreadTaskDTO[]> {
  if (task.parent_id !== null) return [];
  const ids = [...new Set(page.map((r) => r.task_id).filter((id) => id !== task.id))];
  if (ids.length === 0) return [];
  return db<CommentThreadTaskDTO[]>`SELECT id, title FROM tasks WHERE id = ANY(${ids}::int[]) ORDER BY lower(title), id`;
}

// ---- Writing ----

/** Sets a comment's mention rows to `ids`; returns the ids it didn't mention before. */
async function setMentions(db: DB, commentId: number, ids: readonly number[]): Promise<number[]> {
  const before = new Set(
    (await db<{ user_id: number }[]>`SELECT user_id FROM comment_mentions WHERE comment_id = ${commentId}`).map((r) => r.user_id),
  );
  await db`DELETE FROM comment_mentions WHERE comment_id = ${commentId} AND NOT (user_id = ANY(${[...ids]}::int[]))`;
  const added = ids.filter((id) => !before.has(id));
  if (added.length > 0) {
    await db`INSERT INTO comment_mentions (comment_id, user_id) SELECT ${commentId}::int, unnest(${added}::int[])`;
  }
  return added;
}

/** Tells people a comment newly mentions (never its author), in the bell and by email. */
async function notifyMentioned(db: DB, author: UserRow, task: TaskRow, commentId: number, body: string, userIds: readonly number[]): Promise<void> {
  if (userIds.length === 0) return;
  const project = await single(db<{ id: number; name: string; is_backlog: boolean; personal: boolean }[]>`
    SELECT id, name, is_backlog, personal_owner_id IS NOT NULL AS personal FROM projects WHERE id = ${task.project_id}`);
  const names = await userNames(db, parseMentionIds(body));
  const titles = await taskTitles(db, parseReferenceIds(body));
  await notify(
    db,
    userIds,
    {
      type: "comment_mention",
      entityType: "task",
      entityId: task.id,
      payload: {
        projectId: project.id,
        projectName: project.name,
        taskId: task.id,
        taskTitle: task.title,
        isBacklog: project.is_backlog,
        isPersonal: project.personal,
        commentId,
        authorId: author.id,
        authorName: author.display_name,
        excerpt: commentFirstLine(body, (id) => names.get(id) ?? null, 200, (id) => titles.get(id) ?? null),
      },
    },
    { exceptUserId: author.id },
  );
}

export interface AddCommentOptions {
  /**
   * People to mention on top of the text's own tokens (MCP's `mentions`): each must be able to
   * see the task, or the call is refused. Their tokens go at the start of the comment.
   */
  mentions?: readonly number[] | undefined;
}

/** POST /api/tasks/:id/comments. */
export async function addComment(db: DB, user: UserRow, taskId: number, input: unknown, options: AddCommentOptions = {}): Promise<TaskCommentResultDTO> {
  let body = validBody(input);
  return transaction(db, async (tx) => {
    const access = await taskAccess(tx, user, taskId);
    if (access.archived) throw conflict(ARCHIVED);
    const extra = [...new Set(options.mentions ?? [])].filter((id) => !parseMentionIds(body).includes(id));
    if (options.mentions && options.mentions.length > 0) {
      const audience = new Set((await taskAudience(tx, access.task)).map((u) => u.id));
      const outside = [...new Set(options.mentions)].filter((id) => !audience.has(id));
      if (outside.length > 0) throw badRequest(`Only people who can see this task can be mentioned (not user ${outside.join(", ")})`);
      if (extra.length > 0) body = `${extra.map(mentionToken).join(" ")} ${body}`;
    }
    const kept = await keepVisibleMentions(tx, access.task, body);
    const stored = checkStored(kept.body);
    await checkReferences(tx, access.task, stored);
    const now = nowISO();
    const [row] = await tx<{ id: number }[]>`
      INSERT INTO task_comments (task_id, author_id, body, api_key_id, created_at)
      VALUES (${taskId}, ${user.id}, ${stored}, ${currentApiKeyId()}, ${now}) RETURNING id`;
    const mentioned = await setMentions(tx, row!.id, kept.mentioned);
    await notifyMentioned(tx, user, access.task, row!.id, stored, mentioned);
    await announceChange(tx, "comment", user.id, await projectAudience(tx, access.task.project_id));
    return result(tx, user, access, row!.id);
  });
}

async function commentRow(db: DB, commentId: number): Promise<CommentRow> {
  const [row] = await db<CommentRow[]>`SELECT * FROM task_comments WHERE id = ${commentId} FOR UPDATE`;
  if (!row) throw notFound("Comment not found");
  return row;
}

/** Access to a comment's task; a comment on a task the user can't see doesn't exist for them. */
async function commentAccess(db: DB, user: UserRow, row: CommentRow): Promise<TaskAccess> {
  try {
    return await taskAccess(db, user, row.task_id);
  } catch (err) {
    if (err instanceof HttpError && err.statusCode === 404) throw notFound("Comment not found");
    throw err;
  }
}

/** PATCH /api/comments/:id: the author changes the text; only people newly mentioned are notified. */
export async function editComment(db: DB, user: UserRow, commentId: number, input: unknown): Promise<TaskCommentResultDTO> {
  const body = validBody(input);
  return transaction(db, async (tx) => {
    const row = await commentRow(tx, commentId);
    const access = await commentAccess(tx, user, row);
    if (row.deleted_at !== null) throw conflict("This comment was deleted");
    if (row.author_id !== user.id) throw forbidden("Only its author can edit a comment");
    if (access.archived) throw conflict(ARCHIVED);
    const kept = await keepVisibleMentions(tx, access.task, body);
    const stored = checkStored(kept.body);
    await checkReferences(tx, access.task, stored);
    if (stored !== row.body) {
      await tx`UPDATE task_comments SET body = ${stored}, edited_at = ${nowISO()} WHERE id = ${commentId}`;
    }
    const added = await setMentions(tx, commentId, kept.mentioned);
    await notifyMentioned(tx, user, access.task, commentId, stored, added);
    await announceChange(tx, "comment", user.id, await projectAudience(tx, access.task.project_id));
    return result(tx, user, access, commentId);
  });
}

/**
 * DELETE /api/comments/:id: the author, a project admin or a system admin. The row stays as a
 * placeholder with no text; notifications already sent stay too. Deleting a deleted comment
 * returns it as it is.
 */
export async function deleteComment(db: DB, user: UserRow, commentId: number): Promise<TaskCommentResultDTO> {
  return transaction(db, async (tx) => {
    const row = await commentRow(tx, commentId);
    const access = await commentAccess(tx, user, row);
    if (row.author_id !== user.id && !access.isAdmin) throw forbidden("Only its author or an admin can delete a comment");
    if (access.archived) throw conflict(ARCHIVED);
    if (row.deleted_at === null) {
      await tx`UPDATE task_comments SET body = '', deleted_at = ${nowISO()} WHERE id = ${commentId}`;
      await tx`DELETE FROM comment_mentions WHERE comment_id = ${commentId}`;
      await announceChange(tx, "comment", user.id, await projectAudience(tx, access.task.project_id));
    }
    return result(tx, user, access, commentId);
  });
}

/**
 * POST /api/tasks/:id/comments/read: the user opened the task's sheet. On a parent that means the
 * whole thread: read markers go in for the task and its non-archived sub-tasks,
 * clearing the parent's dot and every sub-task row's, and unread mention notifications about any
 * of those tasks are marked read too. A sub-task's read covers only itself, as before.
 */
export async function markCommentsRead(db: DB, user: UserRow, taskId: number): Promise<CommentReadResultDTO> {
  return transaction(db, async (tx) => {
    const access = await taskAccess(tx, user, taskId);
    const readAt = nowISO();
    const thread = await threadTaskIds(tx, access.task);
    await tx`
      INSERT INTO task_comment_reads (user_id, task_id, read_at)
      SELECT ${user.id}::int, id, ${readAt}::timestamptz FROM unnest(${thread}::int[]) AS id
      ON CONFLICT (user_id, task_id) DO UPDATE SET read_at = GREATEST(task_comment_reads.read_at, EXCLUDED.read_at)`;
    const marked = await tx`
      UPDATE notifications SET read_at = ${readAt}
      WHERE user_id = ${user.id} AND type = 'comment_mention' AND entity_id = ANY(${thread}::int[]) AND read_at IS NULL`;
    return { taskId, readAt, notificationsRead: marked.count, summaries: await readSummaries(tx, user, access.task, thread) };
  });
}

/**
 * The cards whose dot this read changed: on a parent, the parent and every sub-task
 * it marked, all cleared; on a sub-task, the sub-task, and its parent recomputed — the other
 * sub-tasks may still be unread.
 */
async function readSummaries(db: DB, user: UserRow, task: TaskRow, marked: readonly number[]): Promise<CommentUnreadSummaryDTO[]> {
  if (task.parent_id === null) return marked.map((id) => ({ taskId: id, hasUnreadComments: false }));
  const parent = await single(db<{ id: number; project_id: number }[]>`SELECT id, project_id FROM tasks WHERE id = ${task.parent_id}`);
  const rolled = await loadCommentSummaries(db, [parent], user.id);
  return [
    { taskId: task.id, hasUnreadComments: false },
    { taskId: parent.id, hasUnreadComments: rolled.get(parent.id)?.hasUnreadComments ?? false },
  ];
}

/**
 * GET /api/tasks/:id/reference-candidates: what the `!!` picker offers — the tasks
 * and sub-tasks of the commented task's own project, not archived, other than that task itself,
 * by title. Access matches reading the task; everything on offer lives in a project the asker can
 * already see. The shared backlog and each personal board are single projects, so this one rule
 * is the plan's scope rules for free.
 */
export async function referenceCandidates(db: DB, user: UserRow, taskId: number): Promise<ReferenceCandidateListDTO> {
  const { task } = await taskAccess(db, user, taskId);
  const rows = await db<{ id: number; title: string; parent_id: number | null; parent_title: string | null }[]>`
    SELECT t.id, t.title, t.parent_id, p.title AS parent_title
    FROM tasks t LEFT JOIN tasks p ON p.id = t.parent_id
    WHERE t.project_id = ${task.project_id} AND t.id <> ${task.id} AND t.archived_at IS NULL
    ORDER BY lower(t.title), t.id`;
  const tasks: ReferenceCandidateDTO[] = rows.map((r) => ({ id: r.id, title: r.title, parentId: r.parent_id, parentTitle: r.parent_title }));
  return { tasks };
}
