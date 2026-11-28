import type { PhaseDTO, TaskDTO } from "@powerscape/shared";
import { Plus } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { errorMessage } from "../../api/client";
import { barSpring, crossFade, pageIn } from "../../lib/animations";
import { checklistItems, type ChecklistItem } from "../../lib/checklist";
import { fromInputValue } from "../../lib/reminder";
import { Button, ErrorText } from "../shared/ui";
import { ESC_LOCAL } from "../shared/Menu";
import { useCanvas } from "./canvasContext";
import { SubtaskArrow } from "./SubtaskArrow";

// The labels live in shared, so the activity log's sentences use the same words.
export { TASK_STATUS_LABEL } from "@powerscape/shared";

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

/**
 * The round "+" that opens a new-task form, at the top right of a phase column or Kanban view.
 * It turns into a "×" while its form is open, and closes it again.
 */
export function AddTaskButton({
  open,
  onToggle,
  label = "Add task",
  controls,
  buttonRef,
}: {
  open: boolean;
  onToggle: () => void;
  label?: string;
  /** The id of the form it opens. */
  controls?: string;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  const reduced = useReducedMotion() ?? false;
  return (
    <button
      ref={buttonRef}
      data-add-task
      type="button"
      onClick={onToggle}
      aria-label={label}
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      title={open ? "Close the new task form" : label}
      className={`inline-flex size-[22px] shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-400 ${
        open ? "bg-zinc-700 text-zinc-100 hover:bg-zinc-600" : "bg-indigo-500 text-[color:var(--on-accent,#fff)] hover:bg-indigo-400"
      }`}
    >
      <motion.span
        className="inline-flex"
        initial={false}
        animate={{ rotate: open ? 45 : 0 }}
        transition={reduced ? crossFade : barSpring}
        aria-hidden
      >
        <Plus size={14} strokeWidth={2.5} />
      </motion.span>
    </button>
  );
}

/** Unfolds its content (a new-task form) and folds it away again. Reduced motion gets a plain fade. */
export function AddTaskCollapse({ open, children }: { open: boolean; children: ReactNode }) {
  const reduced = useReducedMotion() ?? false;
  const hidden = reduced ? { opacity: 0 } : { opacity: 0, height: 0 };
  const shown = reduced ? { opacity: 1 } : { opacity: 1, height: "auto" };
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          key="add-task-form"
          className="overflow-hidden"
          initial={hidden}
          animate={shown}
          exit={hidden}
          transition={reduced ? crossFade : pageIn}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * The rows layout's version of AddTaskCollapse: a card-wide cell at the left of a phase's card
 * strip that slides open sideways, so the form sits beside the cards instead of above them.
 * Reduced motion gets a plain fade.
 */
export function AddTaskSideways({ open, children }: { open: boolean; children: ReactNode }) {
  const reduced = useReducedMotion() ?? false;
  const hidden = reduced ? { opacity: 0 } : { opacity: 0, width: 0 };
  // w-72, the width of a card in rows.
  const shown = reduced ? { opacity: 1 } : { opacity: 1, width: 288 };
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.li
          key="add-task-form"
          data-add-task-cell
          className={`shrink-0 overflow-hidden ${reduced ? "w-72" : ""}`}
          initial={hidden}
          animate={shown}
          exit={hidden}
          transition={reduced ? crossFade : pageIn}
        >
          <div className="w-72">{children}</div>
        </motion.li>
      )}
    </AnimatePresence>
  );
}

/** A phase's new-task form: title, owner (defaults to me) and an optional reminder. */
export function AddTaskForm({ phase, id, atStart = false, onClose }: { phase: PhaseDTO; id?: string; atStart?: boolean; onClose: () => void }) {
  const c = useCanvas();
  const [form, setForm] = useState({ title: "", ownerId: c.defaultOwnerId, reminderAt: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const reminderAt = fromInputValue(form.reminderAt);
      await c.createTask(
        {
          phaseId: phase.id,
          title: form.title.trim(),
          ownerId: form.ownerId,
          ...(reminderAt ? { reminderAt } : {}),
        },
        atStart,
      );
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
      onClose();
    }
  };

  return (
    <form
      id={id}
      aria-label={`New task in ${phase.name}`}
      onSubmit={submit}
      onKeyDown={onKeyDown}
      {...ESC_LOCAL}
      className="space-y-2 rounded-lg border border-zinc-700 bg-zinc-900 p-2"
    >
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
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!form.title.trim() || busy}>
          {busy ? "Adding…" : "Add"}
        </Button>
      </div>
    </form>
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

  // A pasted list or checklist becomes one sub-task per line (ticked checkboxes Done).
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
          className="mt-1 flex items-start gap-1"
        >
          <SubtaskArrow compact className="opacity-60" />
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
          className="mt-0.5 flex w-full items-center gap-1 rounded-md py-0.5 pr-1 text-left text-xs text-zinc-500 transition-colors hover:bg-zinc-800/70 hover:text-zinc-200 focus-visible:-outline-offset-2"
        >
          <SubtaskArrow compact className="opacity-60" />
          <Plus size={12} /> Add sub-task
        </button>
      }
    />
  );
}
