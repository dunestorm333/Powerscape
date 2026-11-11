import type { PhaseDTO, TaskDTO, TaskStatus } from "@powerscape/shared";
import { Plus } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { errorMessage } from "../../api/client";
import { crossFade, pageIn } from "../../lib/animations";
import { checklistItems, type ChecklistItem } from "../../lib/checklist";
import { fromInputValue } from "../../lib/reminder";
import { Button, ErrorText } from "../shared/ui";
import { ESC_LOCAL } from "../shared/Menu";
import { useCanvas } from "./canvasContext";
import { SubtaskArrow } from "./SubtaskArrow";

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  review: "Review",
  done: "Done",
};

/**
 * An "Add…" button and its form in one place: the button folds away as the form unfolds, and
 * back. Reduced motion gets a plain fade.
 */
function AddRowSwap({ open, form, button }: { open: boolean; form: ReactNode; button: ReactNode }) {
  const reduced = useReducedMotion() ?? false;
  const hidden = reduced ? { opacity: 0 } : { opacity: 0, height: 0 };
  const shown = reduced ? { opacity: 1 } : { opacity: 1, height: "auto" };
  const reveal = { className: "overflow-hidden", initial: hidden, animate: shown, exit: hidden, transition: reduced ? crossFade : pageIn };
  return (
    <AnimatePresence initial={false} mode={reduced ? "wait" : "sync"}>
      <motion.div key={open ? "form" : "button"} {...reveal}>
        {open ? form : button}
      </motion.div>
    </AnimatePresence>
  );
}

/** Inline "Add task" at the bottom of a phase: title, owner (defaults to me) and an optional reminder. */
export function AddTaskRow({ phase }: { phase: PhaseDTO }) {
  const c = useCanvas();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: "", ownerId: c.defaultOwnerId, reminderAt: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);

  if (!c.canEdit) return null;

  function start() {
    setForm({ title: "", ownerId: c.defaultOwnerId, reminderAt: "" });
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
      const reminderAt = fromInputValue(form.reminderAt);
      await c.createTask({
        phaseId: phase.id,
        title: form.title.trim(),
        ownerId: form.ownerId,
        ...(reminderAt ? { reminderAt } : {}),
      });
      // Stay open for the next one, keeping the owner.
      setForm((f) => ({ ...f, title: "", reminderAt: "" }));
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

  return (
    <AddRowSwap
      open={open}
      form={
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
          <label className="block text-xs text-zinc-400">
            Reminder (optional)
            <input
              type="datetime-local"
              className="input mt-1 py-1.5"
              value={form.reminderAt}
              onChange={(e) => setForm((f) => ({ ...f, reminderAt: e.target.value }))}
            />
          </label>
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
      }
      button={
        <button
          ref={openButton}
          data-add-task
          type="button"
          onClick={start}
          className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-zinc-400 transition-colors hover:bg-zinc-800/70 hover:text-zinc-100 focus-visible:-outline-offset-2"
        >
          <Plus size={14} /> Add task
        </button>
      }
    />
  );
}

/**
 * Inline "Add sub-task" under a task: just a title. The sub-task starts with its parent's owner and
 * phase (sub-tasks have no dates or reminder); everything else is edited in its own sheet. On a
 * linked task the partner gets the same sub-task (the list is shared). One level deep, so sub-tasks don't get
 * this row.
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

  // Creates the sub-tasks in order; stops at the first failure, keeping the ones already made.
  async function addSubtasks(items: ChecklistItem[]) {
    setBusy(true);
    setError(null);
    try {
      for (const item of items) {
        await c.createTask({
          phaseId: parent.phaseId,
          parentId: parent.id,
          title: item.title,
          status: item.done ? "done" : "todo",
          ownerId: parent.ownerId ?? undefined,
        });
      }
      // Stay open for the next one.
      setTitle("");
      inputRef.current?.focus();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || busy) return;
    await addSubtasks([{ title: title.trim(), done: false }]);
  }

  // A pasted Markdown checklist becomes one sub-task per checkbox line, ticked ones Done.
  function paste(e: ClipboardEvent<HTMLInputElement>) {
    const items = checklistItems(e.clipboardData.getData("text/plain"));
    if (items.length === 0) return;
    e.preventDefault();
    if (!busy) void addSubtasks(items);
  }

  return (
    <AddRowSwap
      open={open}
      form={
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
              onPaste={paste}
              onBlur={() => !title.trim() && !busy && close()}
            />
            {error && <ErrorText error={new Error(error)} />}
          </div>
        </form>
      }
      button={
        <button
          ref={openButton}
          type="button"
          onClick={() => setOpen(true)}
          className="mt-0.5 flex w-full items-center gap-1.5 rounded-md py-0.5 pr-1 text-left text-xs text-zinc-500 transition-colors hover:bg-zinc-800/70 hover:text-zinc-200 focus-visible:-outline-offset-2"
        >
          <SubtaskArrow className="opacity-60" />
          <Plus size={12} /> Add sub-task
        </button>
      }
    />
  );
}
