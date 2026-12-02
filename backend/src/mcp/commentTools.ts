import { z } from "zod";
import { COMMENT_PAGE_SIZE, commentBody, commentPlainText, type TaskCommentDTO } from "@powerscape/shared";
import { addComment, listComments } from "../services/commentService.js";
import type { DB } from "../db/postgres.js";
import type { UserRow } from "../services/authService.js";
import { defineTool, type Tool } from "./registry.js";
import { id } from "./writeShared.js";

/**
 * Task comments through MCP: read a task's comments and post one as the key's user.
 * Posting isn't guarded by the owner-approval rule, since a comment doesn't change the task, and
 * it is a write tool, so a read-only key can't. There are no edit or delete tools, matching the
 * no-deletes rule. A comment posted here carries its key, so the app shows "via *key name*".
 * A parent's list is the merged thread of its sub-tasks' comments too, each entry
 * saying where it was written; bodies may carry `![task:<id>]` references.
 */

const taskId = id.describe("Task or sub-task id (from list_tasks, get_task or search)");

/** A comment as MCP shows it: mentions as "@Name" and references as "!Title" in `text`, and by id in `mentions` and `references`. */
function shapeComment(c: TaskCommentDTO) {
  const names = new Map(c.mentions.map((m) => [m.userId, m.name]));
  const refs = new Map(c.references.map((r) => [r.taskId, r]));
  return {
    id: c.id,
    /** The task or sub-task this comment was written on; on a parent's merged list, entries may name its sub-tasks. */
    taskId: c.taskId,
    author: { id: c.author.id, name: c.author.name },
    text:
      c.deletedAt === null
        ? commentPlainText(c.body, (uid) => names.get(uid) ?? null, (tid) => {
            const r = refs.get(tid);
            return r?.available ? r.title : null;
          })
        : null,
    mentions: c.mentions.map((m) => ({ id: m.userId, name: m.name })),
    references: c.references.map((r) => ({ id: r.taskId, title: r.available ? r.title : null, archived: r.archived })),
    createdAt: c.createdAt,
    editedAt: c.editedAt,
    deleted: c.deletedAt !== null,
    viaKey: c.viaKey,
  };
}

/** A page of a task's comments as list_task_comments (and get_task's includeComments) return it. */
export async function commentPage(db: DB, user: UserRow, taskId: number, query: { before?: number | undefined; limit: number }) {
  const page = await listComments(db, user, taskId, query);
  return {
    comments: page.comments.map(shapeComment),
    commentCount: page.commentCount,
    total: page.total,
    nextCursor: page.nextBefore === null ? null : String(page.nextBefore),
    readOnly: !page.canComment,
  };
}

const listTaskComments = defineTool({
  name: "list_task_comments",
  description:
    `A task's (or sub-task's) comments, the latest ${COMMENT_PAGE_SIZE} first page, oldest first within it; pass nextCursor as before for older ones. ` +
    "On a parent task this is the merged timeline: its own comments and those of its non-archived sub-tasks interleaved, each entry's taskId saying where it was written; a sub-task's list holds only its own. " +
    "Deleted comments show as deleted with no text.",
  input: z
    .object({
      taskId,
      before: z.string().regex(/^\d+$/, "Must be a nextCursor from a previous page").optional().describe("A previous page's nextCursor, for older comments"),
      limit: z.number().int().min(1).max(100).default(COMMENT_PAGE_SIZE).describe(`Comments per page (default ${COMMENT_PAGE_SIZE}, at most 100)`),
    })
    .strict(),
  readOnly: true,
  handler: async ({ db, user }, input) =>
    commentPage(db, user, input.taskId, { before: input.before === undefined ? undefined : Number(input.before), limit: input.limit }),
});

const addTaskComment = defineTool({
  name: "add_task_comment",
  description:
    "Posts a comment on a task or sub-task as you, up to 5,000 characters of Markdown (shown formatted in the app, like task descriptions: `code`, ``` code blocks, lists, **bold** and the rest). " +
    "To mention people, pass their user ids in mentions (they must be able to see the task: anyone in its workspace, nobody else on the Personal Board); " +
    "each mentioned person is notified. " +
    "The body may carry ![task:<id>] tokens referencing tasks or sub-tasks of the same project (anything else is refused); a reference only links: it notifies nobody and copies nothing. " +
    "The older !![task:<id>] form is still accepted and reads the same. " +
    "A comment changes no task, so it needs no approval, even on another user's task. " +
    "Not allowed on archived tasks. Comments can't be edited or deleted through MCP.",
  input: z
    .object({
      taskId,
      body: commentBody.describe("The comment's text; may contain @[user:<id>] and ![task:<id>] tokens"),
      mentions: z.array(id).max(50).optional().describe("User ids to mention (list_project_members, list_task_subscribers or whoami give ids)"),
    })
    .strict(),
  readOnly: false,
  handler: async ({ db, user }, input) => {
    const { comment, commentCount } = await addComment(db, user, input.taskId, { body: input.body }, { mentions: input.mentions });
    return { comment: shapeComment(comment), commentCount };
  },
});

export const commentReadTools: readonly Tool[] = [listTaskComments];
export const commentWriteTools: readonly Tool[] = [addTaskComment];
