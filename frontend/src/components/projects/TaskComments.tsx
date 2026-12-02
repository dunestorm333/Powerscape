import {
  COMMENT_MAX_LENGTH,
  commentLength,
  commentSegments,
  currentReferenceTokens,
  FORMER_MEMBER,
  normalizeCommentBody,
  UNAVAILABLE_TASK,
  type CommentReferenceDTO,
  type MentionCandidateDTO,
  type ReferenceCandidateDTO,
  type TaskCommentDTO,
} from "@powerscape/shared";
import { useSearch } from "@tanstack/react-router";
import { ChevronRight, Pencil, Trash2 } from "lucide-react";
import { motion } from "motion/react";
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { exactTime, relativeTime } from "../../lib/activity";
import { crossFade } from "../../lib/animations";
import { composerSegments, type ComposerHighlightKind, type ComposerSegment } from "../../lib/composerHighlight";
import { filterCandidates, insertMention, mentionQuery, toEditableText, toStoredBody, type ChosenMention } from "../../lib/mentions";
import { filterReferences, insertReference, referenceQuery, toEditableTextRefs, toStoredRefs, type ChosenReference } from "../../lib/references";
import {
  commentsOf,
  useDeleteComment,
  useEditComment,
  useMarkCommentsRead,
  useMentionCandidates,
  usePostComment,
  useReferenceCandidates,
  useTaskComments,
} from "../../queries/useComments";
import { useUiStore } from "../../stores/uiStore";
import { useBoardScope } from "../../lib/boardScope";
import { ActorAvatar, McpBadge } from "../shared/ActivitySection";
import { RichText, withLineGaps } from "../shared/RichText";
import { Button, ConfirmDialog, ErrorText } from "../shared/ui";

/*
 * The task sheet's Comments section, just above Activity and open by
 * default. On a parent task the server returns the MERGED thread: its own comments and those of
 * its non-archived sub-tasks, oldest first, in one page list (a sub-task's own sheet still lists
 * only its own comments). A rolled-up comment carries a chip with its sub-task's current title
 * just after the author's name, which opens that sub-task's sheet through the `opener` the sheet
 * passes down. The list shows the comments with their author, text (links, mention chips and
 * `!` reference chips that open the referenced task's sheet), time, "(edited)" and the MCP badge;
 * the author can edit theirs inline and an author or admin can delete one after a confirm, leaving
 * "Comment deleted". The composer sits at the bottom, absent while the task is archived, and always
 * posts to this task — the parent, on a merged thread. The header count is the page's thread count.
 *
 * Opening the section (once per sheet open) marks the thread read: the server also marks the
 * sub-tasks' comments, and the result's summaries patch every card's dot. `?comment=<id>` in the
 * URL (a mention notification) loads older pages until that comment is present, then scrolls to it
 * and highlights it. The card menu's Comment… asks for the composer to be focused through
 * uiStore's `composeTaskId`.
 *
 * Keys in a composer: Cmd/Ctrl+Enter posts (or saves an edit) without saving the sheet's form;
 * while a picker (mention or reference) is open the arrows move through it, Enter or Tab picks and
 * Escape closes it. Otherwise Escape clears the composer's text; an empty composer lets Escape
 * through, so it closes the sheet as anywhere else in it. Escape while editing cancels the edit.
 */

export const HIGHLIGHT_MS = 2500;
/** From here on the composer shows how many characters are left. */
const COUNTER_FROM = COMMENT_MAX_LENGTH - 500;

/** Opens the sheet of another task from a chip; null when it isn't in the lists the app has loaded. */
export type CommentTaskOpener = (taskId: number) => (() => void) | null;

export function TaskComments({ taskId, opener }: { taskId: number; opener: CommentTaskOpener }) {
  const id = useId();
  const [open, setOpen] = useState(true);
  const query = useTaskComments(taskId);
  const first = query.data?.pages[0];
  const comments = commentsOf(query.data);
  const count = first?.commentCount ?? 0;
  const canComment = first?.canComment ?? false;
  const composerRef = useRef<HTMLTextAreaElement>(null);

  // Opening the sheet marks its thread read (once per open, StrictMode's second run included). On
  // a parent the server cascades the read to its sub-tasks and answers with every card's new dot.
  const markRead = useMarkCommentsRead();
  const marked = useRef<number | null>(null);
  useEffect(() => {
    if (marked.current === taskId) return;
    marked.current = taskId;
    markRead.mutate(taskId);
  }, [taskId, markRead]);

  // Comment… on the card: focus the composer once the comments (and so the composer) are in.
  const composeTaskId = useUiStore((s) => s.composeTaskId);
  const setComposeTaskId = useUiStore((s) => s.setComposeTaskId);
  const loaded = first !== undefined;
  useEffect(() => {
    if (composeTaskId !== taskId || !loaded) return;
    setComposeTaskId(null);
    if (!canComment) return;
    setOpen(true);
    // After the sheet's own mount focus (it focuses its panel), so the composer keeps it. Not
    // cancelled on cleanup: clearing the request above re-runs this effect straight away.
    requestAnimationFrame(() => {
      composerRef.current?.scrollIntoView?.({ block: "nearest" });
      composerRef.current?.focus();
    });
  }, [composeTaskId, taskId, loaded, canComment, setComposeTaskId]);

  // ?comment=<id>: load older pages until it is present, then scroll to it and highlight it. A
  // click on the card's comment line while the sheet is already there (sheetJump) does it again.
  const { comment: target } = useSearch({ strict: false }) as { comment?: number };
  const jump = useUiStore((s) => s.sheetJump);
  const [lit, setLit] = useState<{ id: number; key: string } | null>(null);
  const highlight = lit?.id ?? null;
  const handled = useRef<string | null>(null);
  const targetKey = target === undefined ? null : `${taskId}:${target}:${jump}`;
  const present = target !== undefined && comments.some((c) => c.id === target);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    if (targetKey === null || handled.current === targetKey || !loaded) return;
    if (!present) {
      if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
      else if (!hasNextPage) handled.current = targetKey; // Not on this task: nothing to show.
      return;
    }
    handled.current = targetKey;
    setOpen(true);
    setLit({ id: target!, key: targetKey });
    requestAnimationFrame(() => document.getElementById(commentDomId(target!))?.scrollIntoView?.({ block: "center", behavior: "smooth" }));
  }, [targetKey, target, present, loaded, hasNextPage, isFetchingNextPage, fetchNextPage]);
  // Keyed on the jump, so a repeat while it is still lit restarts the fade.
  const litKey = lit?.key ?? null;
  useEffect(() => {
    if (litKey === null) return;
    const timer = setTimeout(() => setLit(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [litKey]);

  const [deleting, setDeleting] = useState<TaskCommentDTO | null>(null);
  const remove = useDeleteComment(taskId);
  const [editingId, setEditingId] = useState<number | null>(null);
  const candidates = useMentionCandidates(taskId, canComment).data?.users ?? [];
  const refCandidates = useReferenceCandidates(taskId, canComment).data?.tasks ?? [];
  const now = Date.now();
  const listId = `${id}-list`;

  // Titles for the rolled-up comments' sub-task chips, from every loaded page; later (older) pages
  // fill in tasks the first didn't list and the newest page wins, so a rename shows as soon as any
  // page carrying it reloads. A foreign comment whose task isn't in the map gets NO chip: the title
  // would be stale or guesswork, and omitting it only hides a convenience, not information.
  const threadTitles = new Map<number, string>();
  if (query.data) {
    for (let i = query.data.pages.length - 1; i >= 0; i -= 1) {
      for (const t of query.data.pages[i]!.threadTasks) threadTitles.set(t.id, t.title);
    }
  }

  return (
    <section aria-labelledby={`${id}-heading`} data-task-comments className="space-y-2 border-t border-zinc-800 pt-4">
      <h3 id={`${id}-heading`}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen(!open)}
          className="flex w-full min-w-0 items-center gap-1.5 rounded-md py-0.5 text-left text-sm hover:text-zinc-100"
        >
          <ChevronRight size={14} aria-hidden className={`shrink-0 text-zinc-500 transition-transform ${open ? "rotate-90" : ""}`} />
          <span className="font-semibold text-zinc-200">Comments</span>
          {loaded && <span className="text-xs text-zinc-500">· {count}</span>}
        </button>
      </h3>
      <div id={listId} hidden={!open} className="space-y-3">
        {query.isPending ? (
          <p className="py-2 text-sm text-zinc-500">Loading comments…</p>
        ) : query.isError && !query.data ? (
          <ErrorText error={query.error} />
        ) : (
          <>
            {query.hasNextPage && (
              <Button onClick={() => void query.fetchNextPage()} disabled={query.isFetchingNextPage}>
                {query.isFetchingNextPage ? "Loading…" : "Show older"}
              </Button>
            )}
            {query.isFetchNextPageError && <ErrorText error={query.error} />}
            {comments.length === 0 ? (
              <p className="text-sm text-zinc-500">{canComment ? "No comments yet. Start the conversation below." : "No comments."}</p>
            ) : (
              <ol aria-label="Comments" className="space-y-1">
                {comments.map((c) => (
                  <CommentItem
                    key={c.id}
                    comment={c}
                    now={now}
                    highlighted={highlight === c.id}
                    editing={editingId === c.id}
                    candidates={candidates}
                    refCandidates={refCandidates}
                    pageTaskId={taskId}
                    sourceTitle={c.taskId === taskId ? null : threadTitles.get(c.taskId) ?? null}
                    opener={opener}
                    onEdit={() => setEditingId(c.id)}
                    onEditDone={() => setEditingId(null)}
                    onDelete={() => setDeleting(c)}
                  />
                ))}
              </ol>
            )}
            {canComment && <NewComment taskId={taskId} candidates={candidates} refCandidates={refCandidates} textareaRef={composerRef} />}
          </>
        )}
      </div>
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this comment?"
        message="Its text is removed for everyone and “Comment deleted” stays in its place. This can't be undone."
        confirmLabel="Delete comment"
        danger
        busy={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          remove.mutate(deleting.id, {
            onSuccess: () => setDeleting(null),
            onError: (err) => {
              setDeleting(null);
              useUiStore.getState().toast({ message: err instanceof Error ? err.message : "Couldn't delete the comment", tone: "error" });
            },
          });
        }}
      />
    </section>
  );
}

export function commentDomId(commentId: number): string {
  return `comment-${commentId}`;
}

function CommentItem({
  comment,
  now,
  highlighted,
  editing,
  candidates,
  refCandidates,
  pageTaskId,
  sourceTitle,
  opener,
  onEdit,
  onEditDone,
  onDelete,
}: {
  comment: TaskCommentDTO;
  now: number;
  highlighted: boolean;
  editing: boolean;
  candidates: MentionCandidateDTO[];
  refCandidates: ReferenceCandidateDTO[];
  /** The sheet's task: the merged page these comments came from, so edits land in its cache. */
  pageTaskId: number;
  /** The rolled-up comment's sub-task title, or null when it needs no chip or the title isn't loaded. */
  sourceTitle: string | null;
  opener: CommentTaskOpener;
  onEdit: () => void;
  onEditDone: () => void;
  onDelete: () => void;
}) {
  const deleted = comment.deletedAt !== null;
  const openSource = sourceTitle === null ? null : opener(comment.taskId);
  return (
    <li
      id={commentDomId(comment.id)}
      data-comment-id={comment.id}
      data-highlighted={highlighted ? "" : undefined}
      className={`group/comment flex items-start gap-2.5 rounded-lg px-2 py-2 transition-colors duration-700 ${
        highlighted ? "bg-amber-500/15 ring-2 ring-amber-400/60" : ""
      }`}
    >
      <ActorAvatar actor={comment.author} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
          <span className="font-semibold text-zinc-100">{comment.author.name}</span>
          {/* The chip of a comment rolled up from a sub-task: its current title, which
              opens the sub-task's sheet; plain text when that task isn't in the loaded lists. */}
          {sourceTitle !== null &&
            (openSource ? (
              <button
                type="button"
                onClick={openSource}
                data-comment-source={comment.taskId}
                title={`Open sub-task “${sourceTitle}”`}
                className="max-w-40 truncate rounded-full border border-zinc-700 bg-zinc-800/80 px-1.5 py-px text-[11px] font-medium text-zinc-300 hover:border-zinc-600 hover:text-zinc-100"
              >
                {sourceTitle}
              </button>
            ) : (
              <span
                data-comment-source={comment.taskId}
                title={`Sub-task “${sourceTitle}”`}
                className="max-w-40 truncate rounded-full border border-zinc-700 bg-zinc-800/80 px-1.5 py-px text-[11px] font-medium text-zinc-400"
              >
                {sourceTitle}
              </span>
            ))}
          {comment.viaKey && <McpBadge keyName={comment.viaKey} />}
          <time dateTime={comment.createdAt} title={exactTime(comment.createdAt)} className="whitespace-nowrap text-zinc-500">
            {relativeTime(comment.createdAt, now)}
          </time>
          {comment.editedAt && !deleted && (
            <span className="text-zinc-500" title={`Edited ${exactTime(comment.editedAt)}`}>
              (edited)
            </span>
          )}
          {!deleted && !editing && (comment.canEdit || comment.canDelete) && (
            <span className="ml-auto flex items-center gap-0.5 opacity-0 transition-opacity group-hover/comment:opacity-100 focus-within:opacity-100">
              {comment.canEdit && (
                <button
                  type="button"
                  onClick={onEdit}
                  aria-label="Edit comment"
                  title="Edit"
                  className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                >
                  <Pencil size={12} aria-hidden />
                </button>
              )}
              {comment.canDelete && (
                <button
                  type="button"
                  onClick={onDelete}
                  aria-label="Delete comment"
                  title="Delete"
                  className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-rose-300"
                >
                  <Trash2 size={12} aria-hidden />
                </button>
              )}
            </span>
          )}
        </div>
        {deleted ? (
          <p className="mt-0.5 text-sm text-zinc-500 italic">Comment deleted</p>
        ) : editing ? (
          <EditComment comment={comment} pageTaskId={pageTaskId} candidates={candidates} refCandidates={refCandidates} onDone={onEditDone} />
        ) : (
          <CommentText comment={comment} opener={opener} />
        )}
      </div>
    </li>
  );
}

/**
 * A comment's text, as Markdown like a description (headers, lists, code, quotes, links and the
 * rest), with mentions as chips with the person's current name, and `!` references as chips with
 * the referenced task's current title that open its sheet — struck through when archived, and
 * plain "!Unavailable task" text for a task that is deleted or hidden from the reader ("!In another
 * workspace" on the Personal Board). Tokens inside code stay as written.
 */
export function CommentText({ comment, opener }: { comment: Pick<TaskCommentDTO, "body" | "mentions" | "references">; opener: CommentTaskOpener }) {
  const names = new Map(comment.mentions.map((m) => [m.userId, m.name]));
  const references = new Map(comment.references.map((r) => [r.taskId, r]));
  const renderText = (text: string): ReactNode =>
    commentSegments(text).map((seg, i): ReactNode => {
      // A gap after each typed line, as in descriptions.
      if (seg.type === "text") return <Fragment key={i}>{withLineGaps(seg.text)}</Fragment>;
      if (seg.type === "url")
        return (
          <a
            key={i}
            href={seg.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-indigo-300 underline underline-offset-2 hover:text-indigo-200"
          >
            {seg.text}
          </a>
        );
      if (seg.type === "reference") return <ReferenceChip key={i} seg={seg} entry={references.get(seg.taskId)} opener={opener} />;
      const name = names.get(seg.userId);
      return name === undefined ? (
        <span key={i} data-mention="former" className="rounded bg-zinc-800 px-1 text-zinc-400 italic">
          @{FORMER_MEMBER}
        </span>
      ) : (
        <span key={i} data-mention={seg.userId} className="rounded bg-indigo-500/15 px-1 font-medium text-indigo-300">
          @{name}
        </span>
      );
    });
  return (
    <div data-comment-text className="mt-0.5 min-w-0 text-sm break-words text-zinc-300">
      <RichText text={comment.body} renderText={renderText} />
    </div>
  );
}

/** How a Personal Board task's reference to a task out of the reader's sight reads. */
const IN_ANOTHER_WORKSPACE = "In another workspace";

/**
 * One `!` reference chip. A token missing from the comment's `references` reads like an
 * unavailable one: the server resolved what it could, so anything absent is out of the reader's
 * sight. An available reference is a link whatever its state — archived tasks still have sheets —
 * unless `opener` can't find the task in the loaded lists, which leaves the chip as plain text.
 */
function ReferenceChip({ seg, entry, opener }: { seg: { type: "reference"; taskId: number }; entry: CommentReferenceDTO | undefined; opener: CommentTaskOpener }) {
  const scope = useBoardScope();
  if (!entry?.available) {
    // A Personal Board task came from a workspace; the tasks it points to that the reader can't see are there.
    return (
      <span data-reference="unavailable" className="rounded bg-zinc-800 px-1 text-zinc-400 italic">
        !{scope === "personal" ? IN_ANOTHER_WORKSPACE : UNAVAILABLE_TASK}
      </span>
    );
  }
  const open = opener(seg.taskId);
  // Sky rather than the mention's indigo: a task link, not a person. Archived keeps the chip
  // clickable, with the title struck through to say the task is out of the roadmap.
  const chip = `rounded bg-sky-500/15 px-1 font-medium text-sky-300 ${entry.archived ? "line-through" : ""}`;
  return open ? (
    <button type="button" onClick={open} data-reference={seg.taskId} title={`Open task “${entry.title}”`} className={`${chip} hover:bg-sky-500/25 hover:text-sky-200`}>
      {`!${entry.title}`}
    </button>
  ) : (
    <span data-reference={seg.taskId} className={chip}>
      {`!${entry.title}`}
    </span>
  );
}

function NewComment({
  taskId,
  candidates,
  refCandidates,
  textareaRef,
}: {
  taskId: number;
  candidates: MentionCandidateDTO[];
  refCandidates: ReferenceCandidateDTO[];
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const post = usePostComment(taskId);
  const hints: string[] = [];
  if (candidates.length > 0) hints.push("Type @ to mention someone");
  if (refCandidates.length > 0) hints.push("! to link a task");
  return (
    <CommentComposer
      key={taskId}
      label="Add a comment"
      placeholder={hints.length > 0 ? `Write a comment… ${hints.join(" · ")}` : "Write a comment…"}
      submitLabel="Post"
      busyLabel="Posting…"
      candidates={candidates}
      refCandidates={refCandidates}
      textareaRef={textareaRef}
      busy={post.isPending}
      error={post.error}
      onSubmit={(body, clear) => post.mutate(body, { onSuccess: clear })}
    />
  );
}

function EditComment({
  comment,
  pageTaskId,
  candidates,
  refCandidates,
  onDone,
}: {
  comment: TaskCommentDTO;
  pageTaskId: number;
  candidates: MentionCandidateDTO[];
  refCandidates: ReferenceCandidateDTO[];
  onDone: () => void;
}) {
  const edit = useEditComment(pageTaskId);
  const names = new Map(comment.mentions.map((m) => [m.userId, m.name]));
  // The titles come from the comment's resolved references; an unavailable one maps to null, so it
  // keeps its raw token through the edit (see lib/references).
  const titles = new Map(comment.references.map((r) => [r.taskId, r.available ? r.title : null]));
  const withMentions = toEditableText(comment.body, (id) => names.get(id) ?? null);
  const { text, refs } = toEditableTextRefs(withMentions.text, (id) => titles.get(id) ?? null);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <div className="mt-1">
      <CommentComposer
        label="Edit comment"
        submitLabel="Save"
        busyLabel="Saving…"
        initial={{ text, mentions: withMentions.mentions, refs }}
        candidates={candidates}
        refCandidates={refCandidates}
        textareaRef={ref}
        busy={edit.isPending}
        error={edit.error}
        onCancel={onDone}
        onSubmit={(body) => {
          // An older comment's `!![task:<id>]` comes back in the current form: no edit on its own.
          if (body === currentReferenceTokens(comment.body)) return onDone();
          edit.mutate({ id: comment.id, body }, { onSuccess: onDone });
        }}
      />
    </div>
  );
}

/**
 * A row in one of the composer's pickers. Both use it so the keyboard handling has one shape:
 * `label` is what the row shows and what picking inserts after the trigger, `detail` the quieter
 * second line (a person's email, a sub-task's parent title), and `person` the mention's candidate
 * for its avatar.
 */
interface PickerRow {
  id: number;
  label: string;
  detail: string | null;
  person: MentionCandidateDTO | null;
}

const mentionRow = (p: MentionCandidateDTO): PickerRow => ({ id: p.id, label: p.displayName, detail: p.email, person: p });
const referenceRow = (t: ReferenceCandidateDTO): PickerRow => ({ id: t.id, label: t.title, detail: t.parentTitle, person: null });

/**
 * A comment's text box with the `@` mention and `!` reference pickers: the new-comment composer
 * and the inline editor. `onSubmit` gets the stored text (mentions and references as tokens) and a
 * function that clears the box.
 */
export function CommentComposer({
  label,
  placeholder,
  submitLabel,
  busyLabel,
  initial,
  candidates,
  refCandidates,
  textareaRef,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  label: string;
  placeholder?: string;
  submitLabel: string;
  busyLabel: string;
  initial?: { text: string; mentions: ChosenMention[]; refs?: ChosenReference[] };
  candidates: MentionCandidateDTO[];
  refCandidates: ReferenceCandidateDTO[];
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  busy: boolean;
  error: unknown;
  onSubmit: (body: string, clear: () => void) => void;
  /** Editing: a Cancel button, and Escape cancels. */
  onCancel?: () => void;
}) {
  const id = useId();
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const ref = textareaRef ?? ownRef;
  const [text, setText] = useState(initial?.text ?? "");
  const [mentions, setMentions] = useState<ChosenMention[]>(initial?.mentions ?? []);
  const [refs, setRefs] = useState<ChosenReference[]>(initial?.refs ?? []);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  // Escape closes the picker until the query changes.
  const [dismissed, setDismissed] = useState<string | null>(null);

  // The `!` trigger wins when its query is live: the two triggers exclude each other's re-trigger
  // characters ("@…!" and "!…@" end the query), so only one can be typing here — but checking the
  // reference first keeps that rule in one place and a "@name !query" text on the reference side.
  const refTyping = referenceQuery(text, caret);
  const typing = refTyping ?? mentionQuery(text, caret);
  const rows: PickerRow[] =
    typing === null
      ? []
      : refTyping !== null
        ? filterReferences(refCandidates, typing.query).map(referenceRow)
        : filterCandidates(candidates, typing.query).map(mentionRow);
  const pickerKey = typing ? `${refTyping ? "task" : "user"}:${typing.start}:${typing.query}` : null;
  const pickerOpen = rows.length > 0 && pickerKey !== dismissed;
  const activeIndex = Math.min(active, Math.max(0, rows.length - 1));
  const listId = `${id}-picker`;
  const optionId = (i: number) => `${id}-option-${i}`;

  const stored = toStoredRefs(toStoredBody(normalizeCommentBody(text), mentions), refs);
  const length = commentLength(stored);
  const remaining = COMMENT_MAX_LENGTH - length;
  const empty = stored === "";
  const canSubmit = !empty && remaining >= 0 && !busy;
  const showCount = length > COUNTER_FROM;

  const clear = () => {
    setText("");
    setMentions([]);
    setRefs([]);
    setCaret(0);
  };

  const submit = () => {
    if (canSubmit) onSubmit(stored, clear);
  };

  const choose = (row: PickerRow) => {
    if (!typing) return;
    const next = refTyping
      ? insertReference(text, typing.start, caret, row.label)
      : insertMention(text, typing.start, caret, row.label);
    setText(next.text);
    setCaret(next.caret);
    setActive(0);
    if (refTyping) {
      setRefs((cur) => (cur.some((x) => x.id === row.id && x.title === row.label) ? cur : [...cur, { id: row.id, title: row.label }]));
    } else {
      setMentions((cur) => (cur.some((x) => x.id === row.id && x.name === row.label) ? cur : [...cur, { id: row.id, name: row.label }]));
    }
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (pickerOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setActive((activeIndex + step + rows.length) % rows.length);
        return;
      }
      if ((e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.shiftKey) || e.key === "Tab") {
        e.preventDefault();
        choose(rows[activeIndex]!);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setDismissed(pickerKey);
        return;
      }
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      // Not the sheet's own Cmd/Ctrl+Enter (it saves the task's fields).
      e.preventDefault();
      e.stopPropagation();
      submit();
      return;
    }
    if (e.key === "Escape") {
      if (onCancel) {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if (text !== "") {
        e.preventDefault();
        e.stopPropagation();
        clear();
      }
      // An empty new-comment box lets Escape reach the sheet, which closes.
    }
  };

  return (
    <div data-comment-composer className="space-y-2">
      <div className="relative">
        <ComposerHighlight textareaRef={ref} segments={composerSegments(text, mentions, refs)} />
        <textarea
          ref={ref}
          aria-label={label}
          aria-autocomplete="list"
          aria-controls={pickerOpen ? listId : undefined}
          aria-activedescendant={pickerOpen ? optionId(activeIndex) : undefined}
          aria-describedby={showCount ? `${id}-count` : undefined}
          placeholder={placeholder}
          rows={onCancel ? 3 : 2}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart);
            setActive(0);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          onBlur={() => setDismissed(pickerKey)}
          onFocus={() => setDismissed(null)}
          // Transparent over the highlight layer, which draws the box's own background.
          className="input relative block min-h-[2.75rem] resize-y bg-transparent"
        />
        {pickerOpen && (
          <ul
            id={listId}
            role="listbox"
            aria-label={refTyping ? "Link a task" : "Mention someone"}
            className="absolute bottom-full left-0 z-30 mb-1 max-h-60 w-64 max-w-full overflow-y-auto rounded-lg border border-zinc-700 bg-zinc-900 p-1 shadow-xl shadow-black/40"
          >
            {rows.map((row, i) => (
              <li
                key={row.id}
                id={optionId(i)}
                role="option"
                aria-selected={i === activeIndex}
                // Keeps focus (and the caret) in the textarea.
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(row)}
                className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm ${
                  i === activeIndex ? "bg-indigo-500/20 text-zinc-100" : "text-zinc-300"
                }`}
              >
                {row.person && (
                  <ActorAvatar actor={{ id: row.person.id, name: row.person.displayName, avatarUrl: row.person.avatarUrl, accentColor: row.person.accentColor }} />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{row.label}</span>
                  {/* The second line: who the person is, or which sub-task list a task sits in. */}
                  {row.detail && <span className="block truncate text-xs text-zinc-500">{row.detail}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ErrorText error={error} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        {showCount && (
          <span id={`${id}-count`} aria-live="polite" className={`mr-auto text-xs tabular-nums ${remaining < 0 ? "text-rose-300" : "text-zinc-500"}`}>
            {remaining < 0
              ? `${(-remaining).toLocaleString()} over the ${COMMENT_MAX_LENGTH.toLocaleString()}-character limit`
              : `${remaining.toLocaleString()} characters left`}
          </span>
        )}
        {!onCancel && !showCount && !empty && (
          <span className="mr-auto hidden text-xs text-zinc-500 sm:inline">⌘/Ctrl+Enter to post · Esc to clear</span>
        )}
        {onCancel && (
          <Button onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
        <Button variant="primary" onClick={submit} disabled={!canSubmit}>
          {busy ? busyLabel : submitLabel}
        </Button>
      </div>
    </div>
  );
}

/** The tint under each kind of run, the composer's echo of the chip it becomes. */
const HIGHLIGHT_TINT: Record<ComposerHighlightKind, string> = {
  mention: "bg-indigo-500/25 ring-indigo-500/25",
  reference: "bg-sky-500/25 ring-sky-500/25",
  unavailable: "bg-zinc-700/70 ring-zinc-700/70",
};

/**
 * The layer behind the composer's textarea that tints its mentions and references like the chips
 * they become. It has the textarea's box (the same `input` padding, border width and font) and
 * holds the same text in transparent ink, so each tint lands under its own characters while the
 * textarea, transparent on top, keeps drawing the text, caret and selection and takes IME input
 * as usual. It follows the textarea's scroll, and where a scrollbar takes width it narrows its
 * own text by as much, so both wrap at the same place. Tints use only colour and a ring (no
 * padding or weight), which never moves a character.
 */
function ComposerHighlight({ textareaRef, segments }: { textareaRef: RefObject<HTMLTextAreaElement | null>; segments: ComposerSegment[] }) {
  const layer = useRef<HTMLDivElement>(null);
  const sync = () => {
    const el = textareaRef.current;
    const div = layer.current;
    if (!el || !div) return;
    const style = getComputedStyle(el);
    const px = (v: string) => parseFloat(v) || 0;
    const scrollbar = el.offsetWidth - el.clientWidth - px(style.borderLeftWidth) - px(style.borderRightWidth);
    div.style.paddingRight = `${px(style.paddingRight) + Math.max(0, scrollbar)}px`;
    div.scrollTop = el.scrollTop;
  };
  const syncRef = useRef(sync);
  // After every render: new text can wrap differently or scroll the textarea.
  useLayoutEffect(() => {
    syncRef.current = sync;
    sync();
  });
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const onChange = () => syncRef.current();
    el.addEventListener("scroll", onChange);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(onChange);
    observer?.observe(el);
    return () => {
      el.removeEventListener("scroll", onChange);
      observer?.disconnect();
    };
  }, [textareaRef]);
  // A highlight keeps its key while text elsewhere changes (the nth run of that kind and id), so
  // it fades in once, when it first appears, rather than on every keystroke.
  const seen = new Map<string, number>();
  return (
    <div
      ref={layer}
      aria-hidden
      data-composer-highlight
      className="input pointer-events-none absolute inset-0 overflow-hidden border-transparent break-words whitespace-pre-wrap text-transparent select-none"
    >
      {segments.map((seg, i) => {
        if (seg.kind === "text") return <Fragment key={`t${i}`}>{seg.text}</Fragment>;
        const base = `${seg.kind}:${seg.id}`;
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        return (
          <motion.span
            key={`${base}:${n}`}
            data-highlight={seg.kind}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={crossFade}
            className={`rounded-sm box-decoration-clone ring-2 ${HIGHLIGHT_TINT[seg.kind]}`}
          >
            {seg.text}
          </motion.span>
        );
      })}
      {/* Gives a trailing line break its own line, as the textarea does. */}
      {"​"}
    </div>
  );
}
