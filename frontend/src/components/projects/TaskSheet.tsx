import {
  QUADRANT_LABELS,
  QUADRANTS,
  TASK_STATUSES,
  type Quadrant,
  type TaskDTO,
  type TaskStatus,
  type TaskUpdateInput,
} from "@powerscape/shared";
import { Lock, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ShiftOutcome } from "../../hooks/usePhaseShift";
import { DateRangePicker } from "../shared/DateRangePicker";
import { ESC_LOCAL } from "../shared/Menu";
import { Button, ErrorText, Field, formatDate } from "../shared/ui";
import { useCanvas } from "./canvasContext";
import { TaskSubscribers } from "./Subscribers";
import { QuadrantBadge, SlaBadge } from "./TaskBadges";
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
 * panel, which defocuses behind it. Shows and edits every field, the SLA clock, and the task's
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
        {task ? (
          <TaskSheetBody key={task.id} task={task} projectOwnerId={projectOwnerId} onClose={onClose} onSave={onSave} />
        ) : (
          <div className="space-y-4 p-6">
            <div className="flex items-start justify-between gap-3">
              <h2 id={`task-sheet-${taskId}-title`} className="text-lg font-semibold">
                Task not found
              </h2>
              <CloseButton onClose={onClose} />
            </div>
            <p className="text-zinc-400">It may have been deleted or moved to another project.</p>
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
  const formPhase = c.phases.find((p) => p.id === form.phaseId);
  const owner = c.ownerName(task.ownerId);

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

  const sla =
    task.slaStartedAt !== null
      ? formatDateTime(task.slaStartedAt)
      : task.status === "done"
        ? "Never started"
        : phase?.isBlocked
          ? "Waiting: the phase is blocked"
          : `Waiting for the phase to start${phase ? ` (${formatDate(phase.startDate)})` : ""}`;

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-start justify-between gap-3 border-b border-zinc-800 px-6 py-4">
        <div className="min-w-0">
          <div className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
            Task{phase ? ` · ${phase.name}` : ""}
          </div>
          <h2 id={`task-sheet-${task.id}-title`} className="mt-0.5 text-lg leading-snug font-semibold break-words">
            {task.title}
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
            <QuadrantBadge quadrant={task.quadrant} />
            <SlaBadge task={task} />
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

        <section aria-label="SLA" className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            <Fact label="SLA status">
              <SlaBadge task={task} />
            </Fact>
            <Fact label={task.slaStartedAt !== null && Date.parse(task.slaStartedAt) > Date.now() ? "SLA clock starts" : "SLA clock"}>
              {sla}
            </Fact>
            <Fact label="SLA due">{task.slaDueDate ? formatDate(task.slaDueDate) : "—"}</Fact>
            <Fact label="Due date">{formatDate(task.dueDate)}</Fact>
            <Fact label="Effective deadline">
              <span title="The earlier of the SLA due date and the task's own due date">{formatDate(task.effectiveDeadline)}</span>
            </Fact>
            {task.completedAt && <Fact label="Completed">{formatDateTime(task.completedAt)}</Fact>}
          </dl>
        </section>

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
            <Field label="Status">
              <select className="input" value={form.status} onChange={(e) => set("status", e.target.value as TaskStatus)}>
                {TASK_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {TASK_STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Quadrant" hint="Changing it restarts the SLA clock">
              <select className="input" value={form.quadrant} onChange={(e) => set("quadrant", e.target.value as Quadrant)}>
                {QUADRANTS.map((q) => (
                  <option key={q} value={q}>
                    {QUADRANT_LABELS[q]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Phase">
              <select className="input" value={form.phaseId} onChange={(e) => set("phaseId", Number(e.target.value))}>
                {c.phases.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <div className="col-span-2">
              <DateRangePicker
                label="Dates"
                startLabel="start"
                endLabel="due date"
                value={{ start: form.startDate, end: form.dueDate }}
                onChange={(r) => setForm((f) => ({ ...f, startDate: r.start, dueDate: r.end }))}
                min={formPhase?.startDate}
                hint={[formPhase && `The phase starts ${formatDate(formPhase.startDate)}.`, "Moving the last task moves the phase end."]
                  .filter(Boolean)
                  .join(" ")}
              />
            </div>
          </div>
        </fieldset>

        <TaskSubscribers task={task} canEdit={c.canEdit} people={c.owners} projectOwnerId={projectOwnerId} />
      </div>

      <footer className="space-y-3 border-t border-zinc-800 px-6 py-3">
        <ErrorText error={error} />
        <div className="flex justify-end gap-2">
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
      </footer>
    </form>
  );
}
