import { z } from "zod";
import { COMMENT_PAGE_SIZE, commentBody, commentPlainText, type TaskCommentDTO } from "@powerscape/shared";
import { addComment, listComments } from "../services/commentService.js";
import { defineTool, type Tool } from "./registry.js";
import { id } from "./writeShared.js";

/**
 * Task comments through MCP (Phase 6.17): read a task's comments and post one as the key's user.
 * Posting isn't guarded by the owner-approval rule, since a comment doesn't change the task, and
 * it is a write tool, so a read-only key can't. There are no edit or delete tools, matching the
 * no-deletes rule. A comment posted here carries its key, so the app shows "via *key name*".
 */

const taskId = id.describe("Task or sub-task id (from list_tasks, get_task or search)");

/** A comment as MCP shows it: mentions as "@Name" in `text`, and by id in `mentions`. */
function shapeComment(c: TaskCommentDTO) {
  const names = new Map(c.mentions.map((m) => [m.userId, m.name]));
  return {
    id: c.id,
    author: { id: c.author.id, name: c.author.name },
    text: c.deletedAt === null ? commentPlainText(c.body, (uid) => names.get(uid) ?? null) : null,
    mentions: c.mentions.map((m) => ({ id: m.userId, name: m.name })),
    createdAt: c.createdAt,
    editedAt: c.editedAt,
    deleted: c.deletedAt !== null,
    viaKey: c.viaKey,
  };
}

const listTaskComments = defineTool({
  name: "list_task_comments",
  description: `A task's (or sub-task's) comments, the latest ${COMMENT_PAGE_SIZE} first page, oldest first within it; pass nextCursor as before for older ones. Deleted comments show as deleted with no text.`,
  input: z
    .object({
      taskId,
      before: z.string().regex(/^\d+$/, "Must be a nextCursor from a previous page").optional().describe("A previous page's nextCursor, for older comments"),
      limit: z.number().int().min(1).max(100).default(COMMENT_PAGE_SIZE).describe(`Comments per page (default ${COMMENT_PAGE_SIZE}, at most 100)`),
    })
    .strict(),
  readOnly: true,
  handler: async ({ db, user }, input) => {
    const page = await listComments(db, user, input.taskId, { before: input.before === undefined ? undefined : Number(input.before), limit: input.limit });
    return {
      comments: page.comments.map(shapeComment),
      commentCount: page.commentCount,
      total: page.total,
      nextCursor: page.nextBefore === null ? null : String(page.nextBefore),
      readOnly: !page.canComment,
    };
  },
});

const addTaskComment = defineTool({
  name: "add_task_comment",
  description:
    "Posts a comment on a task or sub-task as you: plain text (line breaks kept, up to 5,000 characters). " +
    "To mention people, pass their user ids in mentions (they must be able to see the task: its project's members and subscribers, anyone for a backlog task, nobody else on My board); " +
    "each mentioned person is notified. A comment changes no task, so it needs no approval, even on another user's task. " +
    "Not allowed on archived tasks. Comments can't be edited or deleted through MCP.",
  input: z
    .object({
      taskId,
      body: commentBody.describe("The comment's text"),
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
