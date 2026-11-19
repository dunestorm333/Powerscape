import { BACKLOG_REMINDER_NOTE, type TaskDTO, type TaskUpdateInput } from "@powerscape/shared";
import { Archive, ArrowDown, ArrowUp, CornerDownRight, CornerUpRight, Copy, Forward, Inbox, Link2, Link2Off, Lock, Pin, Trash2, X } from "lucide-react";
import { useSearch } from "@tanstack/react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { subtaskPosition } from "../../lib/phaseCanvas";
import { uploadTaskImage } from "../../api/endpoints";
import { useWindowShape } from "../../lib/phaseLayout";
import { clampSheetWidth, SHEET_FULLSCREEN_BELOW } from "../../lib/sheetWidth";
import { useWriteToast } from "../../queries/usePhases";
import { useSetTaskTags, useTags } from "../../queries/useTags";
import { resolveTags } from "../../lib/tags";
import { useUiStore } from "../../stores/uiStore";
import { TaskActivity } from "../shared/ActivitySection";
import { ESC_LOCAL } from "../shared/Menu";
import { Button, ErrorText, Field } from "../shared/ui";
import { MoveToBoardButton } from "../board/MoveToBoardButton";
import { MoveToRoadmapButton } from "../board/MoveToRoadmapDialog";
import { useMe } from "../../queries/useAuth";
import { TagPicker } from "../tags/TagPicker";
import { TagChip } from "../tags/TagChip";
import { formatReminder, fromInputValue, toInputValue } from "../../lib/reminder";
import { RichTextEditor } from "../shared/RichTextEditor";
import { useCanvas } from "./canvasContext";
import { SheetSubtasks } from "./SheetSubtasks";
import { TaskSubscribers } from "./Subscribers";
import { HIGHLIGHT_MS, TaskComments } from "./TaskComments";
import { DueBadge } from "./TaskBadges";
import { ReminderChip, LinkedBadge } from "./TaskRow";
import { StatusStepper, SUBTASK_STEPS } from "./StatusStepper";
import { TASK_STATUS_LABEL } from "./TaskForm";

const KEYS = ["title", "description", "ownerId", "status", "phaseId", "reminderAt"] as const;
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
 * The task detail sheet: a panel beside the phase canvas, which
 * narrows to the space left of it (nothing sits behind the panel) and keeps scrolling. Its left edge
 * can be dragged to resize it. When the window is too narrow to fit the panel and a usable canvas
 * side by side, it covers the whole view instead. Shows and edits every field, its due status, and
 * the task's subscribers. Esc or the close button closes just the sheet.
 */
export function TaskSheet({
  taskId,
  task,
  projectOwnerId,
  width,
  onWidthChange,
  onClose,
  onSave,
}: {
  taskId: number;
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

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);

  return (
    <>
      <motion.div
        ref={ref}
        role="dialog"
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
        style={fullscreen ? undefined : { width }}
        className={`relative flex flex-col overflow-hidden border-l border-zinc-800 bg-zinc-900 outline-none ${
          fullscreen ? "absolute inset-0 z-20 rounded-none" : "shrink-0 rounded-l-2xl"
        }`}
        initial={reduced ? { opacity: 0 } : { opacity: 0, x: 32, scale: 0.98 }}
        animate={{ opacity: 1, x: 0, scale: 1 }}
        exit={reduced ? { opacity: 0 } : { opacity: 0, x: 32, scale: 0.98 }}
        transition={reduced ? { duration: 0.15 } : { type: "spring", stiffness: 380, damping: 34 }}
      >
        {!fullscreen && <ResizeHandle width={width} onChange={onWidthChange} />}
        {/* The panel stays put when another task is picked (so the canvas never resizes); only its content changes. */}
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
          <TaskSheetBody task={task} projectOwnerId={projectOwnerId} onClose={onClose} onSave={onSave} />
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

/** The panel's left edge: drag it (or use the arrow keys when focused) to resize the panel. */
function ResizeHandle({ width, onChange }: { width: number; onChange: (width: number) => void }) {
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const panel = e.currentTarget.parentElement;
    const container = panel?.parentElement;
    if (!panel || !container || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const right = panel.getBoundingClientRect().right;
    onChange(clampSheetWidth(right - e.clientX, container.getBoundingClientRect().width));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowLeft" ? 24 : e.key === "ArrowRight" ? -24 : 0;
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
      className="absolute inset-y-0 left-0 z-30 w-2 cursor-col-resize touch-none bg-indigo-400/40 transition-colors hover:bg-indigo-400 focus-visible:bg-indigo-400 focus-visible:outline-none"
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

function TaskSheetBody({
  task,
  projectOwnerId,
  onClose,
  onSave,
}: {
  task: TaskDTO;
  projectOwnerId: number;
  onClose: () => void;
  onSave: (task: TaskDTO, changes: TaskUpdateInput) => Promise<unknown>;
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
  const phase = c.phases.find((p) => p.id === task.phaseId);
  const parent = task.parentId === null ? undefined : c.findTask(task.parentId);
  const owner = c.ownerName(task.ownerId);
  const position = c.cardPosition(task);
  const subPosition = subtaskPosition(c.tasks, task);
  // Pinned for you: flagged and yours (the sidebar's Pinned list).
  const pinnedForMe = task.isPinned && task.ownerId === me.id;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!dirty) return;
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

  return (
    <form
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
        <div className="min-w-0">
          <div className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
            {parent ? "Sub-task" : "Task"}{phase ? ` · ${phase.name}` : ""}
            <span className="ml-2 font-mono tracking-normal normal-case text-zinc-400 select-all" title="Task ID" data-task-id={task.id}>
              #{task.id}
            </span>
          </div>
          {parent && (
            <button
              type="button"
              onClick={() => c.openTask(parent)}
              className="mt-0.5 block max-w-full truncate text-left text-xs text-zinc-400 hover:text-indigo-300"
              title={`Open ${parent.title}`}
            >
              Part of {parent.title}
            </button>
          )}
          <h2 id={`task-sheet-${task.id}-title`} className="mt-0.5 text-lg leading-snug font-semibold break-words">
            {task.title}
          </h2>
          <div className="mt-3">
            {/* The status: a big stepped slider (a sub-task has only To do and Done), under the title. */}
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
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
            <DueBadge task={task} />
            <LinkedBadge task={task} c={c} />
            <ReminderChip task={task} />
            <span>
              {TASK_STATUS_LABEL[task.status]} · {owner}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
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
                      : "Date and time in the workspace's time zone. The owner is notified once when it is reached."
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
              <p className="mt-1 text-xs text-zinc-500">Kept from when this was a task. They don't count in filters or search, and apply again if it's made a task.</p>
            </div>
          )}
        </fieldset>

        {task.parentId === null && <SheetSubtasks task={task} blocked={!!phase?.isBlocked} />}

        {c.canEdit && (
          <section aria-label="Task actions" className="flex flex-wrap items-center gap-2 border-t border-zinc-800 pt-4">
            {task.parentId === null ? (
              <>
                <Button onClick={() => c.moveTask(task, task.phaseId, position.index - 1)} disabled={position.index <= 0}>
                  <ArrowUp size={14} aria-hidden /> Move up
                </Button>
                <Button onClick={() => c.moveTask(task, task.phaseId, position.index + 1)} disabled={position.index < 0 || position.index >= position.count - 1}>
                  <ArrowDown size={14} aria-hidden /> Move down
                </Button>
              </>
            ) : (
              // A sub-task moves among its parent's sub-tasks, as in its "..." menu on the card.
              <>
                <Button onClick={() => c.moveSubtask(task, subPosition.index - 1)} disabled={subPosition.index <= 0}>
                  <ArrowUp size={14} aria-hidden /> Move up
                </Button>
                <Button
                  onClick={() => c.moveSubtask(task, subPosition.index + 1)}
                  disabled={subPosition.index < 0 || subPosition.index >= subPosition.count - 1}
                >
                  <ArrowDown size={14} aria-hidden /> Move down
                </Button>
              </>
            )}
            {task.parentId === null && (
              <Button className="ml-auto" onClick={() => c.archive(task, { onArchived: onClose })} disabled={busy}>
                <Archive size={14} aria-hidden /> Archive task
              </Button>
            )}
            <Button variant="danger" className={task.parentId === null ? undefined : "ml-auto"} onClick={() => c.eliminate(task, { onDeleted: onClose })} disabled={busy}>
              <Trash2 size={14} aria-hidden /> Eliminate task…
            </Button>
          </section>
        )}

        {/* Comments, just above the history: open by default, with the composer
            at the bottom (none while the task is archived). On a parent this is the merged timeline of
            its own and its non-archived sub-tasks' comments; a chip on a rolled-up comment opens that
            sub-task's sheet, the same path the history uses for named tasks. */}
        <TaskComments
          taskId={task.id}
          opener={(id) => {
            const named = c.findTask(id);
            return named ? () => c.openTask(named) : null;
          }}
        />

        {/* The task's history, below everything else. A sub-task named in it opens its sheet. */}
        <TaskActivity
          taskId={task.id}
          opener={(id) => {
            const named = c.findTask(id);
            return named ? () => c.openTask(named) : null;
          }}
        />
      </div>

      <footer className="space-y-3 border-t border-zinc-800 px-6 py-3">
        <ErrorText error={error} />
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2 text-center">
          {c.canEdit && task.parentId === null && (
            <>
              <Button onClick={() => c.delegate(task)} disabled={busy}>
                <Forward size={14} aria-hidden /> Delegate…
              </Button>
              {!task.isBacklog && (
                <Button onClick={() => c.moveToBacklog(task)} disabled={busy}>
                  <Inbox size={14} aria-hidden /> Move to backlog…
                </Button>
              )}
            </>
          )}
          {c.canEdit && task.parentId !== null && (c.findTask(task.parentId)?.linkedWithId ?? null) === null && (
            <>
              <Button onClick={() => c.promoteTask(task)} disabled={busy}>
                <CornerUpRight size={14} aria-hidden /> Make this a task
              </Button>
              <Button onClick={() => c.pickParent(task)} disabled={busy}>
                <CornerDownRight size={14} aria-hidden /> Move to another task…
              </Button>
            </>
          )}
          {/* A linked task shares its list, so it is unlinked before it can become a sub-task. */}
          {c.canEdit && task.parentId === null && task.linkedWithId === null && (
            <Button onClick={() => c.pickParent(task)} disabled={busy}>
              <CornerDownRight size={14} aria-hidden /> Make sub-task of…
            </Button>
          )}
          {c.canEdit && (
            <Button onClick={() => c.duplicateTask(task)} disabled={busy}>
              <Copy size={14} aria-hidden /> Duplicate
            </Button>
          )}
          {c.canEdit && task.parentId === null && task.linkedWithId === null && (
            <Button onClick={() => c.linkSubtasks(task)} disabled={busy}>
              <Link2 size={14} aria-hidden /> Link sub-tasks…
            </Button>
          )}
          {c.canEdit && task.parentId === null && task.linkedWithId !== null && (
            <Button onClick={() => c.unlinkSubtasks(task)} disabled={busy}>
              <Link2Off size={14} aria-hidden /> Unlink sub-tasks
            </Button>
          )}
          {c.canEdit && (c.personal || c.backlog || c.teamBoard) && task.parentId === null && <MoveToRoadmapButton task={task} onMoved={onClose} />}
          {c.canEdit && !c.teamBoard && task.parentId === null && (
            <Button onClick={() => c.moveToTeamBoard(task)} disabled={busy}>
              Move to Team board
            </Button>
          )}
          {c.canEdit && !c.personal && task.parentId === null && (
            <MoveToBoardButton
              task={task}
              ownerName={owner}
              isOwner={task.ownerId === me.id}
              subtaskCount={c.tasks.filter((t) => t.parentId === task.id).length}
              onMoved={onClose}
            />
          )}
          {c.canEdit && dirty && (
            <Button onClick={() => setForm(current)} disabled={busy}>
              Discard changes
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
  );
}
