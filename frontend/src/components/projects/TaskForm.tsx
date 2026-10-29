import { defaultCalendar, todayISO, type PhaseDTO, type TaskStatus } from "@powerscape/shared";
import { Plus } from "lucide-react";
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { errorMessage } from "../../api/client";
import { defaultTaskDates, previousTaskDue } from "../../lib/phaseCanvas";
import { Button, ErrorText } from "../shared/ui";
import { ESC_LOCAL } from "../shared/Menu";
import { useCanvas } from "./canvasContext";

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
    setForm({ title: "", ownerId: c.defaultOwnerId, ...defaultTaskDates(phase, previousTaskDue(c.phases, c.tasks, phase.id), todayISO(), defaultCalendar) });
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
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="label">Start</span>
          <input
            type="date"
            required
            className="input px-2 py-1.5"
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
