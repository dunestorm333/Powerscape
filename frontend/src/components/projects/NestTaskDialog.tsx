import type { TaskDTO } from "@powerscape/shared";
import { Search } from "lucide-react";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { canNestInto, nestLosses } from "../../lib/nestTask";
import { subtaskCountLabel } from "../../lib/linkSubtasks";
import { Button, Modal } from "../shared/ui";

/**
 * The picker behind "Make sub-task of…" (and "Move to another task…" for a sub-task): the other
 * top-level tasks on the same board, searchable by title. Picking one hands it to `onPick`, which
 * confirms any loss and nests the task. The keyboard-accessible counterpart of dropping a card (or
 * a sub-task row) into another card's sub-task list.
 */
export function NestTaskDialog({
  task,
  tasks,
  phaseName,
  onClose,
  onPick,
}: {
  /** The task being nested; null while the dialog is closed. */
  task: TaskDTO | null;
  /** Every task on the board. */
  tasks: readonly TaskDTO[];
  /** The phase's name shown under each candidate; omitted where phases mean nothing (the backlog). */
  phaseName?: (phaseId: number) => string;
  onClose: () => void;
  onPick: (task: TaskDTO, parent: TaskDTO) => void;
}) {
  const sub = task?.parentId != null;
  return (
    <Modal
      open={task !== null}
      onOpenChange={(o) => !o && onClose()}
      title={sub ? "Move to another task" : "Make sub-task of"}
      description={
        task ? (sub ? `Pick the task “${task.title}” should be a sub-task of.` : `Pick the task “${task.title}” should become a sub-task of.`) : undefined
      }
      wide
    >
      {task && (
        <NestBody
          key={task.id}
          task={task}
          tasks={tasks}
          phaseName={phaseName}
          onPick={(parent) => {
            onClose();
            onPick(task, parent);
          }}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}

function NestBody({
  task,
  tasks,
  phaseName,
  onPick,
  onClose,
}: {
  task: TaskDTO;
  tasks: readonly TaskDTO[];
  phaseName?: (phaseId: number) => string;
  onPick: (parent: TaskDTO) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const armed = useRef<number | null>(null);
  const candidates = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return tasks.filter((t) => t.parentId === null && canNestInto(task, t, tasks) && (!needle || t.title.toLowerCase().includes(needle)));
  }, [tasks, task, q]);
  const counts = useMemo(() => {
    const m = new Map<number, number>();
    for (const t of tasks) if (t.parentId !== null) m.set(t.parentId, (m.get(t.parentId) ?? 0) + 1);
    return m;
  }, [tasks]);
  const losses = nestLosses(task, counts.get(task.id) ?? 0);

  const rows = () => Array.from(list.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
  const onSearchKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      rows()[0]?.focus();
    }
  };
  const onListKey = (e: KeyboardEvent) => {
    const all = rows();
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      all[Math.min(all.length - 1, i + 1)]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (i <= 0) document.getElementById("nest-search")?.focus();
      else all[i - 1]?.focus();
    }
  };

  return (
    <div className="space-y-3">
      {losses.length > 0 && (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          As a sub-task, {losses.join("; ")}. You'll be asked to confirm.
        </p>
      )}
      <div className="relative">
        <Search size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-zinc-500" />
        <input
          id="nest-search"
          autoFocus
          type="search"
          className="input pl-8"
          placeholder="Search tasks by title…"
          aria-label="Search tasks by title"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onSearchKey}
        />
      </div>
      {candidates.length > 0 ? (
        <ul ref={list} onKeyDown={onListKey} aria-label="Tasks to nest under" className="max-h-72 space-y-1 overflow-y-auto">
          {candidates.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onPointerDown={() => (armed.current = c.id)}
                onClick={(e) => {
                  // The click that chose "Make sub-task of…" can land on the row that just opened
                  // under the pointer: a pointer click counts only if it was pressed on this row.
                  // Keyboard activation (detail 0) always counts.
                  if (e.detail !== 0 && armed.current !== c.id) return;
                  onPick(c);
                }}
                className="flex w-full flex-col rounded-md border border-transparent px-3 py-2 text-left hover:bg-zinc-800 focus-visible:border-indigo-400 focus-visible:bg-zinc-800 focus-visible:outline-none"
              >
                <span className="truncate text-sm text-zinc-100">{c.title}</span>
                <span className="truncate text-xs text-zinc-400">
                  {[phaseName?.(c.phaseId), subtaskCountLabel(counts.get(c.id) ?? 0)].filter(Boolean).join(" · ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-6 text-center text-sm text-zinc-500">{q.trim() ? "No tasks match." : "No other task on this board can take it."}</p>
      )}
      <div className="flex justify-end">
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );
}
