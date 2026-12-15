import { BACKLOG_REMINDER_NOTE, type TaskDTO, type TaskUpdateInput } from "@powerscape/shared";
import { Archive, ArrowLeft, ArrowUpRight, Check, Link2, Lock, Pin, X } from "lucide-react";
import { useSearch } from "@tanstack/react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { uploadTaskImage } from "../../api/endpoints";
import { useWindowShape } from "../../lib/phaseLayout";
import { clampSheetWidth, SHEET_FULLSCREEN_BELOW } from "../../lib/sheetWidth";
import { useWriteToast } from "../../queries/usePhases";
import { useSetTaskTags, useTags } from "../../queries/useTags";
import { resolveTags } from "../../lib/tags";
import { useUiStore } from "../../stores/uiStore";
import { TaskActivity } from "../shared/ActivitySection";
import { ESC_LOCAL } from "../shared/Menu";
import { Button, ErrorText, Field, RAISED_FIELDS } from "../shared/ui";
import { useMe } from "../../queries/useAuth";
import { TagPicker } from "../tags/TagPicker";
import { TagChip } from "../tags/TagChip";
import { formatReminder, fromInputValue, toInputValue } from "../../lib/reminder";
import { RichTextEditor } from "../shared/RichTextEditor";
import { useCanvas, type FlyoutControl } from "./canvasContext";
import { SheetBlockers } from "./SheetBlockers";
import { SheetSubtasks } from "./SheetSubtasks";
import { TaskSubscribers } from "./Subscribers";
import { HIGHLIGHT_MS, TaskComments } from "./TaskComments";
import { DueBadge } from "./TaskBadges";
import { ReminderChip, LinkedBadge } from "./TaskRow";
import { PriorityPicker } from "./PriorityPicker";
import { StatusStepper, SUBTASK_STEPS } from "./StatusStepper";
import { TASK_STATUS_LABEL } from "./TaskForm";
import { confirmBlockedMove } from "../../lib/blockers";
import { taskUrl } from "../../lib/taskLink";
import { crossFade } from "../../lib/animations";
import { UnsavedChangesDialog, useUnsavedChangesGuard } from "./UnsavedChanges";

const KEYS = ["title", "description", "ownerId", "status", "priority", "phaseId", "reminderAt"] as const;
type Values = Pick<TaskDTO, (typeof KEYS)[number]>;

const valuesOf = (t: TaskDTO): Values => Object.fromEntries(KEYS.map((k) => [k, t[k]])) as Values;

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-0.5 text-zinc-200">{children}</dd>
    </div>
  );
}

/**
 * The board and its docked task panel share one grid cell (SHEET_STACK on the container,
 * SHEET_STACK_CELL on the board): the panel lies over the board's right side instead of taking a
 * column of its own, so the board keeps its full width whether the panel is open or not. Nothing is
 * positioned here, so the full-screen panel of a narrow window still covers the same view as before.
 */
export const SHEET_STACK = "grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]";
export const SHEET_STACK_CELL = "col-start-1 row-start-1";

/**
 * The task detail sheet: a panel docked at the right of the phase canvas (and the backlog), lying over
 * it like the Pinned fly-in lies over the page. The canvas keeps its width and layout underneath: a
 * panel that took room from it would re-pack the phases (Horizontal wraps them into lines by the width
 * there is) every time a task was opened, switched or the panel resized. The board keeps what's under
 * the panel reachable instead (useSheetInset). Its left edge can be dragged to resize it. When the window is too narrow to fit the panel and a usable canvas
 * side by side, it covers the whole view instead. Shows and edits every field, its due status, and
 * the task's subscribers. Esc or the close button closes just the sheet. After a task reference in a
 * comment is followed, a Back button returns along the links followed, until another way of opening a
 * task, closing the sheet or leaving the page forgets them.
 *
 * With `flyout` (the sidebar's Pinned list) it fills the Pinned fly-in's frame instead, which slides
 * in from the left over the page (PinnedTaskFlyout).
 */
export function TaskSheet({
  taskId,
  task,
  projectOwnerId,
  width,
  onWidthChange,
  onClose,
  onSave,
  flyout,
}: {
  taskId: number;
  /**
   * The Pinned fly-in: the panel fills the fly-in's frame (which slides it in, dims the page and
   * resizes it) rather than sitting beside the canvas.
   */
  flyout?: FlyoutControl;
  /** The panel's width in px, and how a drag or the arrow keys on its edge change it. */
  width: number;
  onWidthChange: (width: number) => void;
  /** Undefined when the task isn't in this project (deleted, or a stale link). */
  task: TaskDTO | undefined;
  projectOwnerId: number;
  onClose: () => void;
  onSave: (task: TaskDTO, changes: TaskUpdateInput) => Promise<unknown>;
}) {
  const reduced = useReducedMotion() ?? false;
  // Too narrow for the panel and a usable canvas beside it (what 640px was, but a canvas narrower
  // than its own minimum is barely usable): the sheet covers the whole view instead.
  const fullscreen = useWindowShape().width < SHEET_FULLSCREEN_BELOW;
  const ref = useRef<HTMLDivElement>(null);
  const c = useCanvas();
  // The tasks the sheet was moved on from (oldest first) and the task it is on now: links followed in
  // the sheet, and moves within a task's family from anywhere. It lives as long as the panel does,
  // so closing the sheet or leaving the page forgets it.
  const [trail, setTrail] = useState<{ from: number[]; at: number } | null>(null);
  const [shownId, setShownId] = useState(taskId);
  if (taskId !== shownId) {
    setShownId(taskId);
    if (!trail || trail.at !== taskId) {
      // Opened from outside the sheet. Moving within one task's family (to a sub-task, up to the
      // parent, or to a sibling, e.g. from a card's sub-task rows) still leaves a way Back; any other
      // task starts afresh.
      const root = (id: number) => {
        const t = c.findTask(id);
        return t ? (t.parentId ?? t.id) : null;
      };
      const family = root(shownId);
      setTrail(family !== null && family === root(taskId) ? { from: [...(trail?.at === shownId ? trail.from : []), shownId], at: taskId } : null);
    }
  }
  const followLink = (to: TaskDTO) => {
    if (to.id === taskId) return;
    setTrail((t) => ({ from: [...(t?.at === taskId ? t.from : []), taskId], at: to.id }));
    c.openTask(to);
  };
  const lastFrom = trail && trail.at === taskId ? trail.from[trail.from.length - 1] : undefined;
  const backTo = lastFrom === undefined ? undefined : c.findTask(lastFrom);
  const goBack = () => {
    if (!trail || !backTo) return;
    // An empty trail rather than none, so arriving back isn't taken for a new move.
    setTrail({ from: trail.from.slice(0, -1), at: backTo.id });
    c.openTask(backTo);
  };

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);

  return (
    <>
      <motion.div
        ref={ref}
        role="dialog"
        data-task-sheet
        aria-labelledby={`task-sheet-${taskId}-title`}
        tabIndex={-1}
        {...ESC_LOCAL}
        onKeyDown={(e) => {
          // Not defaultPrevented: the panel already prevents Esc inside esc-local elements (this one
          // included). Esc in a nested esc-local element (a menu) is that element's own.
          if (e.key === "Escape" && (e.target as HTMLElement).closest("[data-esc-local]") === e.currentTarget) {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
        style={fullscreen || flyout ? undefined : { width }}
        className={`${RAISED_FIELDS} relative flex flex-col overflow-hidden bg-zinc-900 outline-none ${
          flyout
            ? "h-full"
            : fullscreen
              ? "absolute inset-0 z-20 rounded-none border-l border-zinc-800"
              : /* Floats inset from the board's edges like the Pinned fly-in (the gap is SHEET_GAP). */
                `${SHEET_STACK_CELL} z-20 m-2 justify-self-end rounded-2xl border border-(--island-border) shadow-[-32px_0_48px_-16px_rgb(0_0_0/0.5)]`
        }`}
        // The fly-in's frame does the sliding.
        initial={flyout ? false : reduced ? { opacity: 0 } : { opacity: 0, x: 32, scale: 0.98 }}
        animate={{ opacity: 1, x: 0, scale: 1 }}
        exit={flyout ? undefined : reduced ? { opacity: 0 } : { opacity: 0, x: 32, scale: 0.98 }}
        transition={reduced ? { duration: 0.15 } : { type: "spring", stiffness: 380, damping: 34 }}
      >
        {!fullscreen && !flyout && <ResizeHandle width={width} onChange={onWidthChange} />}
        {/* The panel stays put when another task is picked; only its content changes. */}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={task ? `task-${task.id}` : `missing-${taskId}`}
            className="flex min-h-0 flex-1 flex-col"
            initial={reduced ? { opacity: 0 } : { opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, x: -24 }}
            transition={{ duration: reduced ? 0.1 : 0.16, ease: "easeOut" }}
          >
        {task ? (
          <TaskSheetBody
            task={task}
            projectOwnerId={projectOwnerId}
            onClose={onClose}
            onSave={onSave}
            backTo={backTo}
            onBack={goBack}
            onFollowLink={followLink}
            flyout={flyout}
          />
        ) : (
          <div className="space-y-4 p-6">
            <div className="flex items-start justify-between gap-3">
              <h2 id={`task-sheet-${taskId}-title`} className="text-lg font-semibold">
                Task not found
              </h2>
              <CloseButton onClose={onClose} />
            </div>
            <p className="text-zinc-400">It may have been deleted or moved elsewhere.</p>
          </div>
        )}
          </motion.div>
        </AnimatePresence>
      </motion.div>
    </>
  );
}

/**
 * The panel's inner edge (left for the docked panel, right for the Pinned fly-in): drag it (or use the
 * arrow keys when focused) to resize the panel.
 */
export function ResizeHandle({ width, onChange, edge = "left" }: { width: number; onChange: (width: number) => void; edge?: "left" | "right" }) {
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const panel = e.currentTarget.parentElement;
    const container = panel?.parentElement;
    if (!panel || !container || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = panel.getBoundingClientRect();
    onChange(clampSheetWidth(edge === "left" ? r.right - e.clientX : e.clientX - r.left, container.getBoundingClientRect().width));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // The arrow pointing away from the panel widens it.
    const outward = edge === "left" ? "ArrowLeft" : "ArrowRight";
    const inward = edge === "left" ? "ArrowRight" : "ArrowLeft";
    const step = e.key === outward ? 24 : e.key === inward ? -24 : 0;
    if (step === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const available = e.currentTarget.parentElement?.parentElement?.getBoundingClientRect().width ?? width + 1000;
    onChange(clampSheetWidth(width + step, available));
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the task panel"
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={drag}
      onKeyDown={onKeyDown}
      className={`absolute inset-y-0 ${edge === "left" ? "left-0" : "right-0"} z-30 w-2 cursor-col-resize touch-none bg-indigo-400/40 transition-colors hover:bg-indigo-400 focus-visible:bg-indigo-400 focus-visible:outline-none`}
    />
  );
}

function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      onClick={onClose}
      data-task-sheet-close
      aria-label="Close task"
      className="shrink-0 rounded-md p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
    >
      <X size={18} />
    </button>
  );
}

/**
 * `?section=description` (the card's description): the sheet scrolls its description
 * into view and lights it for as long as a comment opened from the card's comment line stays lit.
 * It runs once per task and jump (`sheetJump`, bumped by every click on the card's description), so
 * clicking the description again while the sheet is already open there jumps and lights it again.
 */
export function useDescriptionHighlight(taskId: number) {
  const { section } = useSearch({ strict: false }) as { section?: string };
  const jump = useUiStore((s) => s.sheetJump);
  const descriptionRef = useRef<HTMLDivElement>(null);
  const [litKey, setLitKey] = useState<string | null>(null);
  const handled = useRef<string | null>(null);
  const key = section === "description" ? `${taskId}:${jump}` : null;
  useEffect(() => {
    if (key === null || handled.current === key) return;
    handled.current = key;
    setLitKey(key);
    requestAnimationFrame(() => descriptionRef.current?.scrollIntoView?.({ block: "center", behavior: "smooth" }));
  }, [key]);
  // Keyed on the jump, so a repeat while it is still lit restarts the fade.
  useEffect(() => {
    if (litKey === null) return;
    const timer = setTimeout(() => setLitKey(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [litKey]);
  return { descriptionRef, descriptionLit: litKey !== null };
}

/**
 * Copies a link to the task to the clipboard: the icon turns into a tick for a moment and a toast
 * confirms it, or says why it couldn't (the browser refused clipboard access).
 */
function ShareButton({ task, url }: { task: TaskDTO; url: () => string }) {
  const toast = useUiStore((s) => s.toast);
  const reduced = useReducedMotion() ?? false;
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const share = () => {
    const link = url();
    const done = navigator.clipboard?.writeText(link) ?? Promise.reject(new Error("no clipboard"));
    done.then(
      () => {
        setCopied(true);
        toast({ message: `Copied a link to "${task.title}"` });
      },
      () => toast({ message: "Couldn't copy the link: the browser blocked the clipboard", tone: "error" }),
    );
  };
  const Icon = copied ? Check : Link2;
  return (
    <button
      type="button"
      data-task-sheet-share
      aria-label={`Copy a link to ${task.title}`}
      title="Share: copy a link to this task"
      onClick={share}
      className={`rounded p-1.5 hover:bg-zinc-800 ${copied ? "text-emerald-400" : "text-zinc-400 hover:text-zinc-100"}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={copied ? "copied" : "share"}
          className="block"
          initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
          transition={crossFade}
        >
          <Icon size={18} aria-hidden />
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

function TaskSheetBody({
  task,
  projectOwnerId,
  onClose,
  onSave,
  backTo,
  onBack,
  onFollowLink,
  flyout,
}: {
  task: TaskDTO;
  /** The Pinned fly-in: its guard holds back closing or another task, and it offers Go to task. */
  flyout?: FlyoutControl;
  projectOwnerId: number;
  onClose: () => void;
  onSave: (task: TaskDTO, changes: TaskUpdateInput) => Promise<unknown>;
  /** The task a comment link was followed from, which Back returns to; undefined hides Back. */
  backTo: TaskDTO | undefined;
  onBack: () => void;
  /** Opens a task named in a comment, remembering this one for Back. */
  onFollowLink: (task: TaskDTO) => void;
}) {
  const c = useCanvas();
  const me = useMe();
  const setTags = useSetTaskTags(task.projectId);
  const { data: allTags = [] } = useTags();
  const keptTags = resolveTags(task.keptTagIds, allTags);
  const writeToast = useWriteToast(task.projectId);
  const current = valuesOf(task);
  const [base, setBase] = useState(current);
  const [form, setForm] = useState(current);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  // The task changed on the server (a save, an undo, a shift by another phase): take the new
  // values for every field the user hasn't touched, keep their edits for the rest.
  if (KEYS.some((k) => current[k] !== base[k])) {
    setBase(current);
    setForm((f) => Object.fromEntries(KEYS.map((k) => [k, f[k] === base[k] ? current[k] : f[k]])) as Values);
  }

  const set = <K extends keyof Values>(key: K, value: Values[K]) => setForm((f) => ({ ...f, [key]: value }));
  const { descriptionRef, descriptionLit } = useDescriptionHighlight(task.id);

  // An image pasted or dropped into the description is uploaded now and referenced by its URL.
  async function uploadImage(file: File) {
    return (await uploadTaskImage(task.id, file)).url;
  }

  const changes = Object.fromEntries(KEYS.filter((k) => form[k] !== current[k]).map((k) => [k, form[k]])) as TaskUpdateInput;
  const dirty = Object.keys(changes).length > 0;
  // Closing the sheet or opening another task with unsaved edits asks first. Tags, sub-tasks and
  // subscribers save as they change, so only the form's own fields count.
  const guard = useUnsavedChangesGuard(c.canEdit && dirty);
  // The fly-in changes task or closes without navigating, so it asks this guard first.
  const flyoutGuard = flyout?.guard;
  const confirm = guard.confirm;
  useEffect(() => {
    if (!flyoutGuard) return;
    flyoutGuard.current = confirm;
    return () => {
      if (flyoutGuard.current === confirm) flyoutGuard.current = (go) => go();
    };
  }, [flyoutGuard, confirm]);
  const formRef = useRef<HTMLFormElement>(null);
  const phase = c.phases.find((p) => p.id === task.phaseId);
  const parent = task.parentId === null ? undefined : c.findTask(task.parentId);
  const owner = c.ownerName(task.ownerId);
  // Pinned for you: flagged and yours (the sidebar's Pinned list).
  const pinnedForMe = task.isPinned && task.ownerId === me.id;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!dirty) return;
    if (changes.status && !confirmBlockedMove(task, changes.status)) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(task, changes);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function saveAndLeave() {
    if (formRef.current && !formRef.current.checkValidity()) {
      // Stay, and show what needs fixing once the prompt has closed.
      guard.stay();
      requestAnimationFrame(() => formRef.current?.reportValidity());
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(task, changes);
      guard.leave();
    } catch (err) {
      setError(err);
      guard.stay();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <form
      ref={formRef}
      onSubmit={submit}
      onKeyDown={(e) => {
        // Ctrl/Cmd+Enter saves from anywhere in the panel, including the description editor.
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && c.canEdit && dirty && !busy) {
          e.preventDefault();
          e.currentTarget.requestSubmit();
        }
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <header className="flex items-start justify-between gap-3 border-b border-zinc-800 px-6 py-4">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
            {parent ? "Sub-task" : "Task"}{phase ? ` · ${phase.name}` : ""}
            <span className="ml-2 font-mono tracking-normal normal-case text-zinc-400 select-all" title="Task ID" data-task-id={task.id}>
              #{task.id}
            </span>
          </div>
          {parent && (
            <button
              type="button"
              onClick={() => onFollowLink(parent)}
              className="mt-0.5 block max-w-full truncate text-left text-xs text-zinc-400 hover:text-indigo-300"
              title={`Open ${parent.title}`}
            >
              Part of {parent.title}
            </button>
          )}
          <h2 id={`task-sheet-${task.id}-title`} className="mt-0.5 text-lg leading-snug font-semibold break-words">
            {task.title}
          </h2>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {/* The status: a big stepped slider (a sub-task has only To do and Done), under the title,
                with a top-level task's priority right beside it on the left. */}
            <StatusStepper
              size="lg"
              steps={task.parentId === null ? undefined : SUBTASK_STEPS}
              status={form.status}
              disabled={!c.canEdit}
              onChange={(status) => set("status", status)}
              lockedReason={phase?.isBlocked && task.status === "todo" ? "This phase is waiting on another phase" : undefined}
              doneBlockedReason={c.tasks.some((t) => t.parentId === task.id && t.status !== "done") ? "Complete all sub-tasks first" : undefined}
              showLabel={false}
            />
            {task.parentId === null && (
              <PriorityPicker size="lg" priority={form.priority} disabled={!c.canEdit} onChange={(p) => set("priority", p)} />
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
            <DueBadge task={task} />
            <LinkedBadge task={task} c={c} each />
            <ReminderChip task={task} />
            <span>
              {TASK_STATUS_LABEL[task.status]} · {owner}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <ShareButton task={task} url={() => taskUrl(task, { personal: c.personal, teamBoard: c.teamBoard, phase })} />
          {backTo && (
            <button
              type="button"
              data-task-sheet-back
              aria-label={`Back to ${backTo.title}`}
              title={`Back to ${backTo.title}`}
              onClick={onBack}
              className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            >
              <ArrowLeft size={18} aria-hidden />
            </button>
          )}
          {c.canEdit && task.status !== "done" && (
            <button
              type="button"
              aria-pressed={pinnedForMe}
              aria-label={pinnedForMe ? `Unpin ${task.title}` : `Pin ${task.title} for you`}
              title={pinnedForMe ? "Pinned for you. Click to unpin" : "Pin for you: takes the task over and pins it"}
              onClick={() => c.setPinned(task, !pinnedForMe)}
              className={`rounded p-1.5 hover:bg-zinc-800 ${pinnedForMe ? "text-red-400 hover:text-red-300" : "text-zinc-400 hover:text-zinc-100"}`}
            >
              <Pin size={18} aria-hidden fill={pinnedForMe ? "currentColor" : "none"} />
            </button>
          )}
          {flyout && (
            <button
              type="button"
              data-pinned-go-to
              aria-label={`Go to ${task.title}`}
              title="Go to the task on its board"
              onClick={flyout.goTo}
              className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            >
              <ArrowUpRight size={18} aria-hidden />
            </button>
          )}
          <CloseButton onClose={onClose} />
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
        {phase?.isBlocked && task.status === "todo" && (
          <p className="flex items-start gap-1.5 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
            <Lock size={12} className="mt-0.5 shrink-0" aria-hidden />
            <span>
              {phase.name} is waiting on {phase.waitingOn.join(", ")}. This task can be edited but can't be started until then.
            </span>
          </p>
        )}

        {(task.parentId === null || task.completedAt) && (
        <section aria-label="Due" className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            {/* Sub-tasks have no reminder. */}
            {task.parentId === null && <Fact label="Reminder">{task.reminderAt ? formatReminder(task.reminderAt) : "None"}</Fact>}
            {task.parentId === null && <Fact label="Status">{task.dueStatus ? <DueBadge task={task} /> : "—"}</Fact>}
            {task.completedAt && <Fact label="Completed">{formatDateTime(task.completedAt)}</Fact>}
          </dl>
        </section>
        )}

        <fieldset disabled={!c.canEdit} className="space-y-4">
          <legend className="sr-only">Task details</legend>
          <Field label="Title">
            <input className="input" required maxLength={300} value={form.title} onChange={(e) => set("title", e.target.value)} />
          </Field>
          {/* Opened from the card's description (?section=description), it is scrolled to and lit
              briefly in the same colours as a comment opened from the card's comment line. */}
          <div
            ref={descriptionRef}
            data-sheet-description
            data-highlighted={descriptionLit ? "" : undefined}
            // Reaches 0.5rem past the field on the top and sides; below, mb-2 plus the padding keeps
            // the form's 1rem gap (a bare -m-2 overrode it, and the lit box ran into the next labels).
            className={`-mx-2 -mt-2 mb-2 rounded-lg p-2 transition-colors duration-700 ${descriptionLit ? "bg-amber-500/15 ring-2 ring-amber-400/60" : ""}`}
          >
            <RichTextEditor
              label="Description"
              maxLength={10_000}
              value={form.description}
              onChange={(v) => set("description", v)}
              disabled={!c.canEdit}
              onUploadImage={c.canEdit ? uploadImage : undefined}
              onUploadError={setError}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Owner">
              <select
                className="input"
                value={form.ownerId ?? ""}
                onChange={(e) => set("ownerId", e.target.value === "" ? null : Number(e.target.value))}
              >
                {task.isBacklog && <option value="">Unassigned</option>}
                {form.ownerId !== null && !c.owners.some((o) => o.id === form.ownerId) && (
                  <option value={form.ownerId}>{c.ownerName(form.ownerId)}</option>
                )}
                {c.owners.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Phase">
              <select
                className="input"
                value={form.phaseId}
                disabled={task.parentId !== null || task.isBacklog}
                title={
                  task.isBacklog
                    ? "Backlog tasks are not in a project phase"
                    : task.parentId !== null
                      ? "A sub-task stays in its parent's phase"
                      : undefined
                }
                onChange={(e) => set("phaseId", Number(e.target.value))}
              >
                {c.phases.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            {task.parentId === null && (
              <div className="col-span-2">
                <Field
                  label="Reminder"
                  hint={
                    task.isBacklog
                      ? BACKLOG_REMINDER_NOTE
                      : "In the workspace's time zone. The owner is notified when it's reached."
                  }
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="datetime-local"
                      className="input"
                      disabled={task.isBacklog}
                      title={task.isBacklog ? BACKLOG_REMINDER_NOTE : undefined}
                      value={toInputValue(form.reminderAt)}
                      onChange={(e) => set("reminderAt", fromInputValue(e.target.value))}
                    />
                    {form.reminderAt !== null && !task.isBacklog && (
                      <Button onClick={() => set("reminderAt", null)}>Clear</Button>
                    )}
                  </div>
                </Field>
              </div>
            )}
          </div>
          {/* Who hears about the task, next to who owns it: below Owner and Phase, above Tags. */}
          {!c.personal && !c.backlog && !c.teamBoard && (
            <TaskSubscribers task={task} canEdit={c.canEdit} people={c.owners} projectOwnerId={projectOwnerId} />
          )}
          {/* Tags are for top-level tasks: a sub-task is matched through its parent's. */}
          {task.parentId === null && (
            <div>
              <span className="label">Tags</span>
              {/* Saved straight away, separately from the form's Save. */}
              <TagPicker value={task.tagIds} onChange={(tagIds) =>
                  setTags.mutate({ taskId: task.id, tagIds }, { onSuccess: (r) => r.batchId && writeToast("Tags updated", { batchId: r.batchId }) })
                }
              />
              <ErrorText error={setTags.error} />
            </div>
          )}
          {task.parentId !== null && keptTags.length > 0 && (
            <div>
              <span className="label">Tags</span>
              <ul aria-label="Kept tags" className="flex flex-wrap gap-1">
                {keptTags.map((t) => (
                  <li key={t.id} className="min-w-0 max-w-full">
                    <TagChip tag={t} muted />
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-zinc-500">Kept from when this was a task. They're inactive until it's a task again.</p>
            </div>
          )}
        </fieldset>

        {task.parentId === null && <SheetSubtasks task={task} blocked={!!phase?.isBlocked} onOpen={onFollowLink} />}

        <SheetBlockers task={task} onOpen={onFollowLink} />

        {/* Comments, just above the history: open by default, with the composer
            at the bottom (none while the task is archived). On a parent this is the merged timeline of
            its own and its non-archived sub-tasks' comments; a chip on a rolled-up comment opens that
            sub-task's sheet, the same path the history uses for named tasks. */}
        <TaskComments
          taskId={task.id}
          opener={(id) => {
            const named = c.findTask(id);
            return named ? () => onFollowLink(named) : null;
          }}
        />

        {/* The task's history, below everything else. A sub-task named in it opens its sheet. */}
        <TaskActivity
          taskId={task.id}
          opener={(id) => {
            const named = c.findTask(id);
            return named ? () => onFollowLink(named) : null;
          }}
        />
      </div>

      <footer className="space-y-3 border-t border-zinc-800 px-6 py-3">
        <ErrorText error={error} />
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2 text-center">
          {c.canEdit && dirty && (
            <Button onClick={() => setForm(current)} disabled={busy}>
              Discard changes
            </Button>
          )}
          {/* Sub-tasks aren't archived on their own, as in the card's menu. */}
          {c.canEdit && task.parentId === null && (
            <Button
              onClick={() =>
                c.archive(task, {
                  onArchived: () => {
                    guard.release();
                    onClose();
                  },
                })
              }
              disabled={busy}
            >
              <Archive size={14} aria-hidden /> Archive
            </Button>
          )}
          {c.canEdit ? (
            <Button type="submit" variant="primary" disabled={!dirty || busy}>
              {busy ? "Saving…" : "Save"}
            </Button>
          ) : (
            <Button onClick={onClose}>Close</Button>
          )}
          </div>
        </div>
      </footer>
    </form>
    <UnsavedChangesDialog open={guard.prompting} busy={busy} onSave={() => void saveAndLeave()} onDiscard={guard.leave} onCancel={guard.stay} />
    </>
  );
}
