import {
  COMMENT_MAX_LENGTH,
  commentLength,
  commentSegments,
  FORMER_MEMBER,
  normalizeCommentBody,
  type MentionCandidateDTO,
  type TaskCommentDTO,
} from "@powerscape/shared";
import { useSearch } from "@tanstack/react-router";
import { ChevronRight, Pencil, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { exactTime, relativeTime } from "../../lib/activity";
import { filterCandidates, insertMention, mentionQuery, toEditableText, toStoredBody, type ChosenMention } from "../../lib/mentions";
import {
  commentsOf,
  useDeleteComment,
  useEditComment,
  useMarkCommentsRead,
  useMentionCandidates,
  usePostComment,
  useTaskComments,
} from "../../queries/useComments";
import { useUiStore } from "../../stores/uiStore";
import { ActorAvatar, McpBadge } from "../shared/ActivitySection";
import { Button, ConfirmDialog, ErrorText } from "../shared/ui";

/*
 * The task sheet's Comments section (Phase 6.17), just above Activity and open by default. Lists
 * the comments oldest first (the latest 30, with Show older above them), each with its author,
 * text (links and mention chips), time, "(edited)" and the MCP badge; the author can edit theirs
 * inline and an author or admin can delete one after a confirm, leaving "Comment deleted". The
 * composer sits at the bottom, absent while the task is archived.
 *
 * Opening the section (once per sheet open) marks the task's comments read. `?comment=<id>` in the
 * URL (a mention notification) loads older pages until that comment is present, then scrolls to it
 * and highlights it briefly. The card menu's Comment… asks for the composer to be focused through
 * uiStore's `composeTaskId`.
 *
 * Keys in a composer: Cmd/Ctrl+Enter posts (or saves an edit) without saving the sheet's form;
 * while the mention picker is open the arrows move through it, Enter or Tab picks and Escape
 * closes it. Otherwise Escape clears the composer's text; an empty composer lets Escape through,
 * so it closes the sheet as anywhere else in it. Escape while editing cancels the edit.
 */

const HIGHLIGHT_MS = 2500;
/** From here on the composer shows how many characters are left. */
const COUNTER_FROM = COMMENT_MAX_LENGTH - 500;

export function TaskComments({ taskId }: { taskId: number }) {
  const id = useId();
  const [open, setOpen] = useState(true);
  const query = useTaskComments(taskId);
  const first = query.data?.pages[0];
  const comments = commentsOf(query.data);
  const count = first?.commentCount ?? 0;
  const canComment = first?.canComment ?? false;
  const composerRef = useRef<HTMLTextAreaElement>(null);

  // Opening the sheet marks its comments read (once per open, StrictMode's second run included).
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

  // ?comment=<id>: load older pages until it is present, then scroll to it and highlight it.
  const { comment: target } = useSearch({ strict: false }) as { comment?: number };
  const [highlight, setHighlight] = useState<number | null>(null);
  const handled = useRef<string | null>(null);
  const targetKey = target === undefined ? null : `${taskId}:${target}`;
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
    setHighlight(target!);
    requestAnimationFrame(() => document.getElementById(commentDomId(target!))?.scrollIntoView?.({ block: "center", behavior: "smooth" }));
  }, [targetKey, target, present, loaded, hasNextPage, isFetchingNextPage, fetchNextPage]);
  useEffect(() => {
    if (highlight === null) return;
    const timer = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlight]);

  const [deleting, setDeleting] = useState<TaskCommentDTO | null>(null);
  const remove = useDeleteComment();
  const [editingId, setEditingId] = useState<number | null>(null);
  const candidates = useMentionCandidates(taskId, canComment).data?.users ?? [];
  const now = Date.now();
  const listId = `${id}-list`;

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
                    onEdit={() => setEditingId(c.id)}
                    onEditDone={() => setEditingId(null)}
                    onDelete={() => setDeleting(c)}
                  />
                ))}
              </ol>
            )}
            {canComment && <NewComment taskId={taskId} candidates={candidates} textareaRef={composerRef} />}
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
  onEdit,
  onEditDone,
  onDelete,
}: {
  comment: TaskCommentDTO;
  now: number;
  highlighted: boolean;
  editing: boolean;
  candidates: MentionCandidateDTO[];
  onEdit: () => void;
  onEditDone: () => void;
  onDelete: () => void;
}) {
  const deleted = comment.deletedAt !== null;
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
          <EditComment comment={comment} candidates={candidates} onDone={onEditDone} />
        ) : (
          <CommentText comment={comment} />
        )}
      </div>
    </li>
  );
}

/** A comment's text: line breaks kept, URLs as links opening in a new tab, mentions as chips with the person's current name. */
export function CommentText({ comment }: { comment: Pick<TaskCommentDTO, "body" | "mentions"> }) {
  const names = new Map(comment.mentions.map((m) => [m.userId, m.name]));
  return (
    <p data-comment-text className="mt-0.5 text-sm break-words whitespace-pre-wrap text-zinc-300">
      {commentSegments(comment.body).map((seg, i): ReactNode => {
        if (seg.type === "text") return seg.text;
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
      })}
    </p>
  );
}

function NewComment({
  taskId,
  candidates,
  textareaRef,
}: {
  taskId: number;
  candidates: MentionCandidateDTO[];
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const post = usePostComment(taskId);
  return (
    <CommentComposer
      key={taskId}
      label="Add a comment"
      placeholder={candidates.length > 0 ? "Write a comment… Type @ to mention someone" : "Write a comment…"}
      submitLabel="Post"
      busyLabel="Posting…"
      candidates={candidates}
      textareaRef={textareaRef}
      busy={post.isPending}
      error={post.error}
      onSubmit={(body, clear) => post.mutate(body, { onSuccess: clear })}
    />
  );
}

function EditComment({ comment, candidates, onDone }: { comment: TaskCommentDTO; candidates: MentionCandidateDTO[]; onDone: () => void }) {
  const edit = useEditComment();
  const names = new Map(comment.mentions.map((m) => [m.userId, m.name]));
  const initial = toEditableText(comment.body, (id) => names.get(id) ?? null);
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
        initial={initial}
        candidates={candidates}
        textareaRef={ref}
        busy={edit.isPending}
        error={edit.error}
        onCancel={onDone}
        onSubmit={(body) => {
          if (body === comment.body) return onDone();
          edit.mutate({ id: comment.id, body }, { onSuccess: onDone });
        }}
      />
    </div>
  );
}

/**
 * A comment's text box with the mention picker: the new-comment composer and the inline editor.
 * `onSubmit` gets the stored text (mentions as tokens) and a function that clears the box.
 */
export function CommentComposer({
  label,
  placeholder,
  submitLabel,
  busyLabel,
  initial,
  candidates,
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
  initial?: { text: string; mentions: ChosenMention[] };
  candidates: MentionCandidateDTO[];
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
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  // Escape closes the picker until the query changes.
  const [dismissed, setDismissed] = useState<string | null>(null);

  const typing = mentionQuery(text, caret);
  const matches = typing && candidates.length > 0 ? filterCandidates(candidates, typing.query) : [];
  const pickerKey = typing ? `${typing.start}:${typing.query}` : null;
  const pickerOpen = matches.length > 0 && pickerKey !== dismissed;
  const activeIndex = Math.min(active, Math.max(0, matches.length - 1));
  const listId = `${id}-mentions`;
  const optionId = (i: number) => `${id}-mention-${i}`;

  const stored = toStoredBody(normalizeCommentBody(text), mentions);
  const length = commentLength(stored);
  const remaining = COMMENT_MAX_LENGTH - length;
  const empty = stored === "";
  const canSubmit = !empty && remaining >= 0 && !busy;
  const showCount = length > COUNTER_FROM;

  const clear = () => {
    setText("");
    setMentions([]);
    setCaret(0);
  };

  const submit = () => {
    if (canSubmit) onSubmit(stored, clear);
  };

  const choose = (person: MentionCandidateDTO) => {
    if (!typing) return;
    const next = insertMention(text, typing.start, caret, person.displayName);
    setText(next.text);
    setCaret(next.caret);
    setActive(0);
    setMentions((m) => (m.some((x) => x.id === person.id && x.name === person.displayName) ? m : [...m, { id: person.id, name: person.displayName }]));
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
        setActive((activeIndex + step + matches.length) % matches.length);
        return;
      }
      if ((e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.shiftKey) || e.key === "Tab") {
        e.preventDefault();
        choose(matches[activeIndex]!);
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
          className="input min-h-[2.75rem] resize-y"
        />
        {pickerOpen && (
          <ul
            id={listId}
            role="listbox"
            aria-label="Mention someone"
            className="absolute bottom-full left-0 z-30 mb-1 max-h-60 w-64 max-w-full overflow-y-auto rounded-lg border border-zinc-700 bg-zinc-900 p-1 shadow-xl shadow-black/40"
          >
            {matches.map((person, i) => (
              <li
                key={person.id}
                id={optionId(i)}
                role="option"
                aria-selected={i === activeIndex}
                // Keeps focus (and the caret) in the textarea.
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(person)}
                className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm ${
                  i === activeIndex ? "bg-indigo-500/20 text-zinc-100" : "text-zinc-300"
                }`}
              >
                <ActorAvatar actor={{ id: person.id, name: person.displayName, avatarUrl: person.avatarUrl, accentColor: person.accentColor }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{person.displayName}</span>
                  <span className="block truncate text-xs text-zinc-500">{person.email}</span>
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
