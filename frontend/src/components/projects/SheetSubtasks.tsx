import type { TaskDTO } from "@powerscape/shared";
import { Plus } from "lucide-react";
import { useMemo, useRef, useState, type ClipboardEvent } from "react";
import { errorMessage } from "../../api/client";
import { checklistItems, type ChecklistItem } from "../../lib/checklist";
import { subtasksByParent } from "../../lib/phaseCanvas";
import { ErrorText } from "../shared/ui";
import { useCanvas } from "./canvasContext";
import { StatusStepper, SUBTASK_STEPS } from "./StatusStepper";
import { SubtaskArrow } from "./SubtaskArrow";
import { Avatar } from "./TaskRow";

/**
 * The task sheet's Sub-tasks section: each sub-task in order with its To do / Done stepper (saved
 * straight away, as on the card), its title opening its own sheet, and its owner; plus an input to
 * add more. The sheet is itself a form, so adding works on Enter here rather than through a nested
 * form. Sub-tasks have none of their own, so a sub-task's sheet doesn't show this.
 */
export function SheetSubtasks({
  task,
  blocked,
  onOpen,
}: {
  task: TaskDTO;
  blocked: boolean;
  /** Opens a sub-task's sheet, leaving a way Back to this one. */
  onOpen: (sub: TaskDTO) => void;
}) {
  const c = useCanvas();
  const subtasks = useMemo(() => subtasksByParent(c.tasks).get(task.id) ?? [], [c.tasks, task.id]);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  if (subtasks.length === 0 && !c.canEdit) return null;
  const done = subtasks.filter((s) => s.status === "done").length;

  // Creates the sub-tasks in order; stops at the first failure, keeping the ones already made.
  async function add(items: ChecklistItem[]) {
    setBusy(true);
    setError(null);
    try {
      for (const item of items) {
        await c.createTask({
          phaseId: task.phaseId,
          parentId: task.id,
          title: item.title,
          status: item.done ? "done" : "todo",
          ownerId: task.ownerId ?? undefined,
        });
      }
      setTitle("");
      inputRef.current?.focus();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  // A pasted Markdown checklist becomes one sub-task per checkbox line, ticked ones Done.
  function paste(e: ClipboardEvent<HTMLInputElement>) {
    const items = checklistItems(e.clipboardData.getData("text/plain"));
    if (items.length === 0) return;
    e.preventDefault();
    if (!busy) void add(items);
  }

  return (
    <section aria-labelledby={`task-sheet-${task.id}-subtasks`} className="space-y-1.5">
      <h3 id={`task-sheet-${task.id}-subtasks`} className="label">
        Sub-tasks{subtasks.length > 0 && <span className="ml-1 font-normal text-zinc-500">{done}/{subtasks.length}</span>}
      </h3>
      {subtasks.length > 0 && (
        <ul aria-label={`Sub-tasks of ${task.title}`} className="divide-y divide-zinc-800/70 rounded-lg border border-zinc-800 bg-zinc-950/40 px-1.5 py-0.5">
          {subtasks.map((sub) => {
            const owner = c.ownerName(sub.ownerId);
            const isDone = sub.status === "done";
            return (
              /* A long title wraps onto as many lines as it needs; the controls stay on its first line. */
              <li key={sub.id} data-sheet-subtask={sub.id} className="flex items-start gap-1 px-0.5 py-1 hover:bg-zinc-800/60">
                <SubtaskArrow compact className="mt-0.5" />
                <StatusStepper
                  steps={SUBTASK_STEPS}
                  status={sub.status}
                  disabled={!c.canEdit}
                  lockedReason={blocked ? "This phase is waiting on another phase" : undefined}
                  label={`Status of ${sub.title}`}
                  showLabel={false}
                  size="sm"
                  onChange={(s) => c.setStatus(sub, s)}
                />
                <button
                  type="button"
                  onClick={() => onOpen(sub)}
                  title={`Open ${sub.title}`}
                  className={`min-w-0 flex-1 py-0.5 text-left text-[13px] leading-5 break-words whitespace-normal hover:text-indigo-300 ${isDone ? "text-zinc-500 line-through" : "text-zinc-200"}`}
                >
                  {sub.title}
                </button>
                <span title={`Owner: ${owner}`} className="mt-0.5 shrink-0">
                  <Avatar name={owner} userId={sub.ownerId} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {c.canEdit && (
        <div className="flex items-center gap-1.5">
          <Plus size={14} className="shrink-0 text-zinc-500" aria-hidden />
          <input
            ref={inputRef}
            className="input py-1 text-[13px]"
            placeholder="Add a sub-task, Enter to add"
            aria-label={`New sub-task of ${task.title}`}
            maxLength={300}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onPaste={paste}
            onKeyDown={(e) => {
              // Plain Enter adds the sub-task instead of submitting the sheet (Ctrl/Cmd+Enter still saves it).
              if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
              e.preventDefault();
              if (title.trim() && !busy) void add([{ title: title.trim(), done: false }]);
            }}
          />
        </div>
      )}
      {error && <ErrorText error={new Error(error)} />}
    </section>
  );
}
