import {
  defaultCalendar,
  QUADRANT_LABELS,
  QUADRANTS,
  TASK_STATUSES,
  todayISO,
  type PhaseDTO,
  type Quadrant,
  type TaskDTO,
  type TaskStatus,
  type TaskUpdateInput,
} from "@powerscape/shared";
import { Plus } from "lucide-react";
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { errorMessage } from "../../api/client";
import { defaultTaskDates } from "../../lib/phaseCanvas";
import { Button, ErrorText, Field, Modal } from "../shared/ui";
import { ESC_LOCAL } from "../shared/Menu";
import { useCanvas } from "./canvasContext";

const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  review: "Review",
  done: "Done",
};

/** Inline "Add task" at the bottom of a phase: title, owner (defaults to me) and dates within the phase. */
export function AddTaskRow({ phase }: { phase: PhaseDTO }) {
  const c = useCanvas();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: "", ownerId: c.defaultOwnerId, startDate: "", dueDate: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);

  if (!c.canEdit) return null;

  function start() {
    setForm({ title: "", ownerId: c.defaultOwnerId, ...defaultTaskDates(phase, todayISO(), defaultCalendar) });
    setError(null);
    setOpen(true);
  }

  function cancel() {
    setOpen(false);
    requestAnimationFrame(() => openButton.current?.focus());
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await c.createTask({ ...form, phaseId: phase.id, title: form.title.trim() });
      // Stay open for the next one, keeping owner and dates.
      setForm((f) => ({ ...f, title: "" }));
      titleRef.current?.focus();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    }
  };

  if (!open) {
    return (
      <button
        ref={openButton}
        data-add-task
        type="button"
        onClick={start}
        className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-zinc-400 transition-colors hover:bg-zinc-800/70 hover:text-zinc-100"
      >
        <Plus size={14} /> Add task
      </button>
    );
  }

  return (
    <form onSubmit={submit} onKeyDown={onKeyDown} {...ESC_LOCAL} className="space-y-2 rounded-lg border border-zinc-700 bg-zinc-900 p-2">
      <input
        ref={titleRef}
        autoFocus
        className="input py-1.5"
        placeholder="Task title"
        aria-label="Task title"
        maxLength={300}
        value={form.title}
        onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
      />
      <select
        className="input py-1.5"
        aria-label="Owner"
        value={form.ownerId}
        onChange={(e) => setForm((f) => ({ ...f, ownerId: Number(e.target.value) }))}
      >
        {c.owners.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="label">Start</span>
          <input
            type="date"
            required
            className="input px-2 py-1.5"
            min={phase.startDate}
            value={form.startDate}
            onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))}
          />
        </label>
        <label className="block">
          <span className="label">Due</span>
          <input
            type="date"
            required
            className="input px-2 py-1.5"
            min={form.startDate}
            value={form.dueDate}
            onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))}
          />
        </label>
      </div>
      {error && <ErrorText error={new Error(error)} />}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={cancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!form.title.trim() || busy}>
          {busy ? "Adding…" : "Add"}
        </Button>
      </div>
    </form>
  );
}

/** Full task editor (opened from a row's title or its menu). Saves only the fields that changed. */
export function EditTaskDialog({
  task,
  onClose,
  onSave,
}: {
  task: TaskDTO | null;
  onClose: () => void;
  onSave: (task: TaskDTO, input: TaskUpdateInput) => Promise<unknown>;
}) {
  return (
    <Modal open={task !== null} onOpenChange={(open) => !open && onClose()} title="Edit task" wide>
      {task && <EditTaskForm key={task.id} task={task} onClose={onClose} onSave={onSave} />}
    </Modal>
  );
}

function EditTaskForm({
  task,
  onClose,
  onSave,
}: {
  task: TaskDTO;
  onClose: () => void;
  onSave: (task: TaskDTO, input: TaskUpdateInput) => Promise<unknown>;
}) {
  const c = useCanvas();
  const [form, setForm] = useState({
    title: task.title,
    description: task.description,
    ownerId: task.ownerId,
    status: task.status,
    quadrant: task.quadrant,
    phaseId: task.phaseId,
    startDate: task.startDate,
    dueDate: task.dueDate,
  });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const phase = c.phases.find((p) => p.id === form.phaseId);
  const changes = Object.fromEntries(
    (Object.keys(form) as (keyof typeof form)[]).filter((k) => form[k] !== task[k]).map((k) => [k, form[k]]),
  ) as TaskUpdateInput;
  const dirty = Object.keys(changes).length > 0;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSave(task, changes);
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={!c.canEdit} className="space-y-4">
        <Field label="Title">
          <input className="input" required maxLength={300} value={form.title} onChange={(e) => set("title", e.target.value)} />
        </Field>
        <Field label="Description">
          <textarea className="input min-h-20" value={form.description} onChange={(e) => set("description", e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Owner">
            <select className="input" value={form.ownerId} onChange={(e) => set("ownerId", Number(e.target.value))}>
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
                  {STATUS_LABEL[s]}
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
          <Field label="Start" hint={phase ? `The phase starts ${phase.startDate}` : undefined}>
            <input
              type="date"
              className="input"
              required
              min={phase?.startDate}
              value={form.startDate}
              onChange={(e) => set("startDate", e.target.value)}
            />
          </Field>
          <Field label="Due">
            <input
              type="date"
              className="input"
              required
              min={form.startDate}
              value={form.dueDate}
              onChange={(e) => set("dueDate", e.target.value)}
            />
          </Field>
        </div>
      </fieldset>
      <ErrorText error={error} />
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        {c.canEdit && (
          <Button type="submit" variant="primary" disabled={!dirty || busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        )}
      </div>
    </form>
  );
}
