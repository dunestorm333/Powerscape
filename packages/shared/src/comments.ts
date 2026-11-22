/*
 * Task comments, mentions and task references: the DTOs of
 * the comment endpoints, the tokens stored in a comment's text, and the helpers that read them,
 * shared by the backend (which parses the tokens) and the frontend (which renders the text as
 * text, links, mention chips and reference chips).
 *
 * A comment's `body` is plain text with its line breaks. A mention is stored as the token
 * `@[user:<id>]` (see `mentionToken`), never as a name, so a later rename shows the new name and a
 * deleted user reads "Former member" (`FORMER_MEMBER`). A task reference is stored as
 * `![task:<id>]` (see `referenceToken`), never as a title, so a later rename shows the new title;
 * a deleted task, or one the reader can't see, reads "Unavailable task" (`UNAVAILABLE_TASK`).
 * Older comments hold references as `!![task:<id>]`; every parser reads both forms as the same
 * reference.
 *
 * A parent's comment thread is the merged timeline of its own comments and those of its
 * non-archived sub-tasks: pages list them oldest first, each comment carrying the id
 * of the task it was written on.
 */
import { z } from "zod";
import type { ActivityActorDTO } from "./activity.js";

// ---- Limits ----

/** The longest comment, in characters as `commentLength` counts them (a mention or reference counts as one). */
export const COMMENT_MAX_LENGTH = 5000;
/** Comments a page of `GET /api/tasks/:id/comments` holds: the latest 30, then Show older. */
export const COMMENT_PAGE_SIZE = 30;
/** What a mention of a user who no longer exists reads as. */
export const FORMER_MEMBER = "Former member";

// ---- Mention tokens ----

/** A mention as stored in a comment's text: `@[user:42]`. */
export function mentionToken(userId: number): string {
  return `@[user:${userId}]`;
}

/** Matches every mention token; group 1 is the user id. Global: reset `lastIndex` or use `matchAll`. */
export const MENTION_TOKEN_PATTERN = /@\[user:(\d{1,9})\]/g;

/** The ids mentioned in a comment's text, each once, in the order they first appear. */
export function parseMentionIds(body: string): number[] {
  const ids: number[] = [];
  for (const m of body.matchAll(MENTION_TOKEN_PATTERN)) {
    const id = Number(m[1]);
    if (id > 0 && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Replaces every mention token with what `replace` returns for its user id. */
export function replaceMentions(body: string, replace: (userId: number) => string): string {
  return body.replace(MENTION_TOKEN_PATTERN, (_token, id: string) => replace(Number(id)));
}

/**
 * The comment as plain text, each mention as "@Name" (`nameOf` returns null for a user that no
 * longer exists, read as "@Former member"). Used for notification details, emails and MCP.
 * Each task reference is rendered as "!Title" from `titleOf` (null reads "!Unavailable task");
 * with no `titleOf` the reference tokens are left as stored.
 */
export function commentPlainText(
  body: string,
  nameOf: (userId: number) => string | null,
  titleOf?: (taskId: number) => string | null,
): string {
  const named = replaceMentions(body, (id) => `@${nameOf(id) ?? FORMER_MEMBER}`);
  if (!titleOf) return named;
  return replaceReferences(named, (id) => `!${titleOf(id) ?? UNAVAILABLE_TASK}`);
}

/** The first non-blank line of a comment as plain text, cut to `max` characters with "…". */
export function commentFirstLine(
  body: string,
  nameOf: (userId: number) => string | null,
  max = 200,
  titleOf?: (taskId: number) => string | null,
): string {
  const line =
    commentPlainText(body, nameOf, titleOf)
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l !== "") ?? "";
  const chars = [...line];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : line;
}

/**
 * A short excerpt of a comment as plain text: its first `maxLines` non-blank lines kept on their
 * line breaks, then cut to `max` characters with "…". For places that show a few lines of the
 * conversation — the expanded card's newest-comment row.
 */
export function commentExcerpt(
  body: string,
  nameOf: (userId: number) => string | null,
  maxLines = 5,
  maxChars = 400,
  titleOf?: (taskId: number) => string | null,
): string {
  const lines = commentPlainText(body, nameOf, titleOf)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
  const chars = [...lines.slice(0, maxLines).join("\n")];
  return chars.length > maxChars ? `${chars.slice(0, maxChars - 1).join("").trimEnd()}…` : chars.join("");
}

// ---- Reference tokens ----

/** What a reference to a deleted task, or one the reader can't see, reads as. */
export const UNAVAILABLE_TASK = "Unavailable task";

/** A task reference as stored in a comment's text: `![task:42]`. */
export function referenceToken(taskId: number): string {
  return `![task:${taskId}]`;
}

/**
 * Matches every reference token, the current `![task:42]` and the older `!![task:42]` alike; group 1
 * is the task id. Global: reset `lastIndex` or use `matchAll`.
 */
export const REFERENCE_TOKEN_PATTERN = /!!?\[task:(\d{1,9})\]/g;

/** The ids referenced in a comment's text, each once, in the order they first appear. */
export function parseReferenceIds(body: string): number[] {
  const ids: number[] = [];
  for (const m of body.matchAll(REFERENCE_TOKEN_PATTERN)) {
    const id = Number(m[1]);
    if (id > 0 && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Replaces every reference token with what `replace` returns for its task id. */
export function replaceReferences(body: string, replace: (taskId: number) => string): string {
  return body.replace(REFERENCE_TOKEN_PATTERN, (_token, id: string) => replace(Number(id)));
}

/** Rewrites older `!![task:<id>]` references in the current `![task:<id>]` form; the text is otherwise unchanged. */
export function currentReferenceTokens(body: string): string {
  return replaceReferences(body, referenceToken);
}

/** One scan matches either kind of token (both reference forms); group 1 is a user id, group 2 a task id. Global. */
export const TOKEN_PATTERN = /@\[user:(\d{1,9})\]|!!?\[task:(\d{1,9})\]/g;

// ---- Length and validation ----

/** Line breaks as "\n" and no leading or trailing blank space: the form a comment is stored in. */
export function normalizeCommentBody(raw: string): string {
  return raw.replace(/\r\n?/g, "\n").trim();
}

/**
 * A comment's length as the 5,000-character limit counts it: characters (code points, so an emoji
 * is one), with each mention and each reference token counted as one character whatever the name
 * or title it shows.
 */
export function commentLength(body: string): number {
  return [...body.replace(TOKEN_PATTERN, "•")].length;
}

/** Hard cap on the stored text itself (mention tokens are longer than the one character they count as). */
const COMMENT_MAX_STORED = COMMENT_MAX_LENGTH * 12;

/** A comment's text as the endpoints accept it: normalised, not empty, at most 5,000 characters. */
export const commentBody = z
  .string()
  .max(COMMENT_MAX_STORED, `A comment can be at most ${COMMENT_MAX_LENGTH.toLocaleString("en-US")} characters`)
  .transform(normalizeCommentBody)
  .refine((s) => s !== "", "A comment can't be empty")
  .refine((s) => commentLength(s) <= COMMENT_MAX_LENGTH, `A comment can be at most ${COMMENT_MAX_LENGTH.toLocaleString("en-US")} characters`);

/** POST /api/tasks/:id/comments and PATCH /api/comments/:id. */
export const commentWriteSchema = z.object({ body: commentBody }).strict();
export type CommentWriteInput = z.input<typeof commentWriteSchema>;

// ---- Rendering: text, links, mentions and references ----

export type CommentSegment =
  | { type: "text"; text: string }
  /** `href` is what the link opens (`www.` links get `https://`); `text` is what was typed. */
  | { type: "url"; text: string; href: string }
  | { type: "mention"; userId: number }
  /** A task reference chip: the title is resolved from the comment's `references`. */
  | { type: "reference"; taskId: number };

/** http(s) URLs and bare `www.` addresses. */
const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
/** Punctuation that ends a sentence rather than the URL. */
const TRAILING_PUNCTUATION = /[.,;:!?'"*_~]+$/;

/** Trims sentence punctuation and an unbalanced closing bracket off the end of a matched URL. */
function trimUrl(url: string): string {
  let u = url;
  for (;;) {
    const before = u;
    u = u.replace(TRAILING_PUNCTUATION, "");
    for (const [open, close] of [
      ["(", ")"],
      ["[", "]"],
      ["{", "}"],
    ] as const) {
      if (u.endsWith(close) && u.split(close).length > u.split(open).length) u = u.slice(0, -1);
    }
    if (u === before) return u;
  }
}

function linkify(text: string, out: CommentSegment[]): void {
  let last = 0;
  for (const m of text.matchAll(URL_PATTERN)) {
    const url = trimUrl(m[0]);
    if (!/^(?:https?:\/\/|www\.)[^\s]*[a-z0-9]/i.test(url) || url.toLowerCase() === "www.") continue;
    const start = m.index;
    if (start > last) out.push({ type: "text", text: text.slice(last, start) });
    out.push({ type: "url", text: url, href: /^https?:\/\//i.test(url) ? url : `https://${url}` });
    last = start + url.length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
}

/**
 * Splits a comment's text into what the comment shows: plain text (line breaks kept, for
 * `white-space: pre-wrap`), links, mention chips and reference chips. Adjacent text is merged, so
 * the result never has two text segments in a row or an empty one.
 */
export function commentSegments(body: string): CommentSegment[] {
  const raw: CommentSegment[] = [];
  let last = 0;
  for (const m of body.matchAll(TOKEN_PATTERN)) {
    if (m.index > last) linkify(body.slice(last, m.index), raw);
    raw.push(m[1] !== undefined ? { type: "mention", userId: Number(m[1]) } : { type: "reference", taskId: Number(m[2]) });
    last = m.index + m[0].length;
  }
  if (last < body.length) linkify(body.slice(last), raw);
  const out: CommentSegment[] = [];
  for (const s of raw) {
    const prev = out[out.length - 1];
    if (s.type === "text" && s.text === "") continue;
    if (s.type === "text" && prev?.type === "text") prev.text += s.text;
    else out.push(s);
  }
  return out;
}

// ---- DTOs ----

/** A comment's author: a deleted user reads "Former member" with a null id. */
export type CommentAuthorDTO = ActivityActorDTO;

/** A user a comment mentions, by their current name. A mention whose user is gone isn't listed. */
export interface CommentMentionDTO {
  userId: number;
  name: string;
}

/**
 * A task a comment references, resolved for the reading user. `available` is false
 * for a deleted task or one in a project the reader can't see: the chip then reads
 * `UNAVAILABLE_TASK` and isn't a link. A token with no entry here reads the same way.
 */
export interface CommentReferenceDTO {
  taskId: number;
  /** The task's current title; empty when unavailable. */
  title: string;
  /** Struck through on the chip, but the reference still opens. */
  archived: boolean;
  available: boolean;
}

export interface TaskCommentDTO {
  id: number;
  /** The task the comment was written on: the parent's or one of its sub-tasks. */
  taskId: number;
  author: CommentAuthorDTO;
  /** Plain text with `@[user:<id>]` mention and `![task:<id>]` (or older `!![task:<id>]`) reference tokens (render with `commentSegments`); "" once deleted. */
  body: string;
  /** The users the text mentions, for the chips' names. A token with no entry here reads "Former member". */
  mentions: CommentMentionDTO[];
  /** The tasks the text references, for the chips' titles. A token with no entry here reads "Unavailable task". */
  references: CommentReferenceDTO[];
  createdAt: string;
  /** When the text was last edited (shown "(edited)"); null if never. */
  editedAt: string | null;
  /** Set on a deleted comment, which keeps its place as "Comment deleted" with no text. */
  deletedAt: string | null;
  /** The personal API key the comment was posted through (MCP), for the "via key" badge; null from the app. */
  viaKey: string | null;
  /** The signed-in user may edit it: their own, not deleted, the task not archived. */
  canEdit: boolean;
  /** The signed-in user may delete it: their own, or they are a project or system admin; not deleted, the task not archived. */
  canDelete: boolean;
}

/** A sub-task whose comments appear in a parent's merged page: what the source chip shows. */
export interface CommentThreadTaskDTO {
  id: number;
  title: string;
}

/** GET /api/tasks/:id/comments: one page of the task's thread, oldest first. */
export interface TaskCommentPageDTO {
  taskId: number;
  /**
   * This page's comments, oldest first (deleted ones as placeholders). On a top-level task they are
   * the merged timeline: its own comments and those of its non-archived sub-tasks, each comment
   * carrying its own `taskId`. A sub-task's page holds only its own comments.
   */
  comments: TaskCommentDTO[];
  /** Comments that aren't deleted, across the thread: the section header's count. */
  commentCount: number;
  /** Every comment row in the thread, deleted placeholders included. */
  total: number;
  /** There are older comments than this page (Show older). */
  hasOlder: boolean;
  /** Pass as `?before=` for the next older page; null when there is none. */
  nextBefore: number | null;
  /** False while the task is archived: comments are read only and there is no composer. */
  canComment: boolean;
  /** The sub-tasks with comments on this page, by their current titles; empty on a sub-task's page. */
  threadTasks: CommentThreadTaskDTO[];
}

/** POST /api/tasks/:id/comments, PATCH and DELETE /api/comments/:id. */
export interface TaskCommentResultDTO {
  comment: TaskCommentDTO;
  /** The task's comment count after the change (not counting deleted ones). */
  commentCount: number;
  /**
   * The merged-thread count as seen from the thread's page header: the commenting task's own thread
   * when it is top-level, and its parent's when it is a sub-task (the parent page patches from this).
   */
  threadCommentCount: number;
}

/** Someone the mention picker offers: a person who can see the task, other than you. */
export interface MentionCandidateDTO {
  id: number;
  displayName: string;
  email: string;
  avatarUrl: string | null;
  accentColor: string;
}

/** GET /api/tasks/:id/comments/mention-candidates. */
export interface MentionCandidateListDTO {
  users: MentionCandidateDTO[];
}

/**
 * A task the `!` picker offers: a task or sub-task of the commented task's project,
 * not archived, other than the task being commented on.
 */
export interface ReferenceCandidateDTO {
  id: number;
  title: string;
  /** Set on a sub-task; its parent's title shows beside it in the picker. */
  parentId: number | null;
  parentTitle: string | null;
}

/** GET /api/tasks/:id/reference-candidates. */
export interface ReferenceCandidateListDTO {
  tasks: ReferenceCandidateDTO[];
}

/** The unread state of one card after comments were marked read. */
export interface CommentUnreadSummaryDTO {
  taskId: number;
  /** Unread comments remain in the thread this card dots for: the task's own plus, for a parent, its non-archived sub-tasks'. */
  hasUnreadComments: boolean;
}

/** POST /api/tasks/:id/comments/read. */
export interface CommentReadResultDTO {
  taskId: number;
  /** The user's read marker for the task, now. */
  readAt: string;
  /** Unread `comment_mention` notifications about the thread that this marked read. */
  notificationsRead: number;
  /**
   * Every card whose unread dot changed: the task read and, on a parent, its non-archived sub-tasks
   * (all cleared); on a sub-task, its parent (recomputed, as other sub-tasks may still be unread).
   */
  summaries: CommentUnreadSummaryDTO[];
}
