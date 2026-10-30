import {
  defaultCalendar,
  earliestPhaseStart,
  QUADRANT_LABELS,
  QUADRANTS,
  type Quadrant,
  type TaskDTO,
  type TaskStatus,
  type TaskUpdateInput,
} from "@powerscape/shared";
import { Copy, Link2, Link2Off, Lock, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ShiftOutcome } from "../../hooks/usePhaseShift";
import { DateRangePicker } from "../shared/DateRangePicker";
import { useWriteToast } from "../../queries/usePhases";
import { useSetTaskTags } from "../../queries/useTags";
import { ESC_LOCAL } from "../shared/Menu";
import { Button, ErrorText, Field, formatDate } from "../shared/ui";
import { MoveToBoardButton } from "../board/MoveToBoardButton";
import { MoveToRoadmapButton } from "../board/MoveToRoadmapDialog";
import { useMe } from "../../queries/useAuth";
import { TagPicker } from "../tags/TagPicker";
import { forCard, isCardScoped } from "../../lib/phaseCanvas";
import { useCanvas } from "./canvasContext";
import { TaskSubscribers } from "./Subscribers";
import { DueBadge, QuadrantBadge } from "./TaskBadges";
import { LinkBadge } from "./TaskRow";
import { StatusStepper, SUBTASK_STEPS } from "./StatusStepper";
import { TASK_STATUS_LABEL } from "./TaskForm";

const KEYS = ["title", "description", "ownerId", "status", "quadrant", "phaseId", "startDate", "dueDate"] as const;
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
 * The task detail sheet (§5.5 "Drilling further: tasks"): opens over the phase canvas inside the
 * panel, which defocuses behind it. Shows and edits every field, its due status, and the task's
 * subscribers. Esc (or the close button, or a click on the canvas) closes just the sheet.
 */
export function TaskSheet({
  taskId,
  task,
  projectOwnerId,
  onClose,
  onSave,
}: {
  taskId: number;
  /** Undefined when the task isn't in this project (deleted, or a stale link). */
  task: TaskDTO | undefined;
  projectOwnerId: number;
  onClose: () => void;
  onSave: (task: TaskDTO, changes: TaskUpdateInput) => Promise<ShiftOutcome>;
}) {
  const reduced = useReducedMotion() ?? false;
  const ref = useRef<HTMLDivElement>(null);
  const c = useCanvas();
  // A shared sub-task's status is per linked card: show the card it was opened from (else the holder's).
  const cardId = task && task.parentId !== null ? (c.sheetCardId ?? task.parentId) : null;
  const shown = task && cardId !== null ? forCard(task, cardId) : task;

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);

  return (
    <>
      {/* The defocused canvas: a click on it closes the sheet. */}
      <motion.div
        aria-hidden
        className="absolute inset-0 z-10"
        onClick={onClose}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
      />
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
        className="absolute inset-y-0 right-0 z-20 flex w-full flex-col border-l border-zinc-800 bg-zinc-900 shadow-2xl outline-none sm:w-[min(36rem,100%)]"
        initial={reduced ? { opacity: 0 } : { opacity: 0, x: 32, scale: 0.98 }}
        animate={{ opacity: 1, x: 0, scale: 1 }}
        exit={reduced ? { opacity: 0 } : { opacity: 0, x: 32, scale: 0.98 }}
        transition={reduced ? { duration: 0.15 } : { type: "spring", stiffness: 380, damping: 34 }}
      >
        {shown ? (
          <TaskSheetBody
            key={shown.id}
            task={shown}
            projectOwnerId={projectOwnerId}
            onClose={onClose}
            onSave={(t, changes) =>
              onSave(t, cardId !== null && changes.status !== undefined && isCardScoped(t) ? { ...changes, forCardId: cardId } : changes)
            }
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
    </>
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

function TaskSheetBody({
  task,
  projectOwnerId,
  onClose,
  onSave,
}: {
  task: TaskDTO;
  projectOwnerId: number;
  onClose: () => void;
  onSave: (task: TaskDTO, changes: TaskUpdateInput) => Promise<ShiftOutcome>;
}) {
  const c = useCanvas();
  const me = useMe();
  const setTags = useSetTaskTags(task.projectId);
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
  const changes = Object.fromEntries(KEYS.filter((k) => form[k] !== current[k]).map((k) => [k, form[k]])) as TaskUpdateInput;
  const dirty = Object.keys(changes).length > 0;
  const phase = c.phases.find((p) => p.id === task.phaseId);
  const parent = task.parentId === null ? undefined : c.findTask(task.parentId);
  const formPhase = c.phases.find((p) => p.id === form.phaseId);
  // A phase starts with its earliest task, so a task may start as early as it likes; only the
  // phases it waits on limit it (it can't start before they finish).
  const earliestStart = formPhase ? earliestPhaseStart(formPhase.id, c.phases, c.dependencies, defaultCalendar) : null;
  const owner = c.ownerName(task.ownerId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!dirty) return;
    if (changes.quadrant === "delegate" && (changes.ownerId === undefined || changes.ownerId === task.ownerId)) {
      setError(new Error("Delegate hands the task to someone else: choose another owner too."));
      return;
    }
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
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-start justify-between gap-3 border-b border-zinc-800 px-6 py-4">
        <div className="min-w-0">
          <div className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
            {parent ? "Sub-task" : "Task"}{phase ? ` · ${phase.name}` : ""}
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
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
            <QuadrantBadge quadrant={task.quadrant} />
            <DueBadge task={task} />
            <LinkBadge task={task} c={c} />
            <span>
              {TASK_STATUS_LABEL[task.status]} · {owner}
            </span>
          </div>
        </div>
        <CloseButton onClose={onClose} />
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
            {/* Sub-tasks have no dates of their own. */}
            {task.parentId === null && <Fact label="Due date">{formatDate(task.dueDate)}</Fact>}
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
          <Field label="Description">
            <textarea className="input min-h-24" maxLength={10_000} value={form.description} onChange={(e) => set("description", e.target.value)} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Owner">
              <select className="input" value={form.ownerId} onChange={(e) => set("ownerId", Number(e.target.value))}>
                {!c.owners.some((o) => o.id === form.ownerId) && <option value={form.ownerId}>{c.ownerName(form.ownerId)}</option>}
                {c.owners.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Quadrant" hint="Delegate hands the task to another owner">
              <select className="input" value={form.quadrant} onChange={(e) => set("quadrant", e.target.value as Quadrant)}>
                {QUADRANTS.map((q) => (
                  <option key={q} value={q}>
                    {QUADRANT_LABELS[q]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Phase">
              <select
                className="input"
                value={form.phaseId}
                disabled={task.parentId !== null}
                title={task.parentId !== null ? "A sub-task stays in its parent's phase" : undefined}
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
              <DateRangePicker
                label="Dates"
                startLabel="start"
                endLabel="due date"
                value={{ start: form.startDate, end: form.dueDate }}
                onChange={(r) => setForm((f) => ({ ...f, startDate: r.start, dueDate: r.end }))}
                min={earliestStart ?? undefined}
                hint={[earliestStart && `Can't start before ${formatDate(earliestStart)}, when the phases it waits on finish.`, "The phase start and end follow its tasks."]
                  .filter(Boolean)
                  .join(" ")}
              />
            </div>
            )}
          </div>
          <div>
            <span className="label">Tags</span>
            {/* Saved straight away, separately from the form's Save. */}
            <TagPicker value={task.tagIds} onChange={(tagIds) =>
                setTags.mutate({ taskId: task.id, tagIds }, { onSuccess: (r) => r.batchId && writeToast("Tags updated", { batchId: r.batchId }) })
              }
            />
            <ErrorText error={setTags.error} />
          </div>
        </fieldset>

        {!c.personal && <TaskSubscribers task={task} canEdit={c.canEdit} people={c.owners} projectOwnerId={projectOwnerId} />}
      </div>

      <footer className="space-y-3 border-t border-zinc-800 px-6 py-3">
        <ErrorText error={error} />
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {/* The status: a big stepped slider (a sub-task has only To do and Done), on the same row as Save. */}
          <StatusStepper
            size="lg"
            steps={task.parentId === null ? undefined : SUBTASK_STEPS}
            status={form.status}
            disabled={!c.canEdit}
            onChange={(status) => set("status", status)}
            lockedReason={phase?.isBlocked && task.status === "todo" ? "This phase is waiting on another phase" : undefined}
            showLabel={false}
          />
          <div className="ml-auto flex items-center gap-2">
          {c.canEdit && (
            <Button onClick={() => c.duplicateTask(task)} disabled={busy}>
              <Copy size={14} aria-hidden /> Duplicate
            </Button>
          )}
          {c.canEdit && task.parentId === null && (
            <Button onClick={() => c.linkedDuplicateTask(task)} disabled={busy}>
              <Link2 size={14} aria-hidden /> Linked duplicate…
            </Button>
          )}
          {c.canEdit && task.linkGroupId !== null && (
            <Button onClick={() => c.unlinkTask(task)} disabled={busy}>
              <Link2Off size={14} aria-hidden /> Unlink
            </Button>
          )}
          {c.canEdit && c.personal && task.parentId === null && <MoveToRoadmapButton task={task} onMoved={onClose} />}
          {c.canEdit && !c.personal && (
            <MoveToBoardButton
              task={task}
              ownerName={owner}
              isOwner={task.ownerId === me.id}
              subtaskCount={c.tasks.filter((t) => t.parentId === task.subtaskHolderId).length}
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
