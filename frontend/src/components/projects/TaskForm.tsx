import { defaultCalendar, todayISO, type PhaseDTO, type TaskDTO, type TaskStatus } from "@powerscape/shared";
import { Plus } from "lucide-react";
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { errorMessage } from "../../api/client";
import { defaultTaskDates, previousTaskDue } from "../../lib/phaseCanvas";
import { Button, ErrorText } from "../shared/ui";
import { DateRangePicker } from "../shared/DateRangePicker";
import { ESC_LOCAL } from "../shared/Menu";
import { useCanvas } from "./canvasContext";
import { SubtaskArrow } from "./SubtaskArrow";

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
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
    // The personal project's phases start in 2000 and its tasks needn't chain: start from today.
    const dates = c.personal
      ? defaultTaskDates({ startDate: todayISO(), endDate: null }, null, todayISO(), defaultCalendar)
      : defaultTaskDates(phase, previousTaskDue(c.phases, c.tasks, phase.id), todayISO(), defaultCalendar);
    setForm({ title: "", ownerId: c.defaultOwnerId, ...dates });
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
      // Cancelled at the shift confirmation: keep the form as it is.
      if ((await c.createTask({ ...form, phaseId: phase.id, title: form.title.trim() })) !== "applied") return;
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
      <DateRangePicker
        label="Dates"
        endLabel="due date"
        value={{ start: form.startDate, end: form.dueDate }}
        onChange={(r) => setForm((f) => ({ ...f, startDate: r.start, dueDate: r.end }))}
      />
      {error && <ErrorText error={new Error(error)} />}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={cancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!form.title.trim() || !form.startDate || !form.dueDate || busy}>
          {busy ? "Adding…" : "Add"}
        </Button>
      </div>
    </form>
  );
}

/**
 * Inline "Add sub-task" under a task: just a title. The sub-task starts with its parent's owner and
 * phase, and shares its dates (sub-tasks have none of their own); everything else is edited in its own sheet. One level deep, so sub-tasks
 * don't get this row.
 */
export function AddSubtaskRow({ parent }: { parent: TaskDTO }) {
  const c = useCanvas();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);

  if (!c.canEdit) return null;

  function close() {
    setOpen(false);
    setTitle("");
    setError(null);
    requestAnimationFrame(() => openButton.current?.focus());
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await c.createTask({
        // Shared sub-tasks live under the holder, in its phase.
        phaseId: c.findTask(parent.subtaskHolderId)?.phaseId ?? parent.phaseId,
        parentId: parent.subtaskHolderId,
        title: title.trim(),
        ownerId: parent.ownerId,
      });
      if (outcome === "applied") {
        // Stay open for the next one.
        setTitle("");
        inputRef.current?.focus();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        ref={openButton}
        type="button"
        onClick={() => setOpen(true)}
        className="mt-0.5 flex w-full items-center gap-1.5 rounded-md py-0.5 pr-1 text-left text-xs text-zinc-500 transition-colors hover:bg-zinc-800/70 hover:text-zinc-200"
      >
        <SubtaskArrow className="opacity-60" />
        <Plus size={12} /> Add sub-task
      </button>
    );
  }

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
      {...ESC_LOCAL}
      className="mt-1 flex items-start gap-1.5"
    >
      <SubtaskArrow className="opacity-60" />
      <div className="min-w-0 flex-1 space-y-1">
      <input
        ref={inputRef}
        autoFocus
        className="input py-1 text-[13px]"
        placeholder="Sub-task title, Enter to add"
        aria-label={`New sub-task of ${parent.title}`}
        maxLength={300}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => !title.trim() && !busy && close()}
      />
      {error && <ErrorText error={new Error(error)} />}
      </div>
    </form>
  );
}
