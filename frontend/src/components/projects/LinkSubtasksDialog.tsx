import type { LinkCandidateDTO, LinkSubtasksMode, SubtaskPreview, SubtasksConflictDetails, TaskDTO } from "@powerscape/shared";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { errorMessage } from "../../api/client";
import { endpoints, type LinkResultDTO } from "../../api/endpoints";
import { StatusStepper, SUBTASK_STEPS } from "./StatusStepper";
import { candidateMeta, previewResult, subtaskCountLabel, subtasksConflict } from "../../lib/linkSubtasks";
import { Button, ErrorText, Modal } from "../shared/ui";

/**
 * The linking menu behind "Link sub-tasks…": the other top-level tasks on the same board (searchable
 * by title) that can be linked, each with its phase, owner, sub-task count and links. Picking one
 * links the two tasks' sub-task lists. Links form groups around one root, which takes any number of
 * tasks: picking a root joins its group, and a root links one more task to its own. When both already have sub-tasks the server answers 409 SUBTASKS_CONFLICT and the
 * dialog asks Merge, Overwrite or Cancel before retrying with that mode.
 */
export function LinkSubtasksDialog({
  task,
  onClose,
  onLinked,
}: {
  /** The task being linked; null while the dialog is closed. */
  task: TaskDTO | null;
  onClose: () => void;
  /** Called after the server linked the two tasks (the caller refreshes its caches and shows the Undo toast). */
  onLinked: (task: TaskDTO, partner: LinkCandidateDTO, result: LinkResultDTO) => void;
}) {
  return (
    <Modal
      open={task !== null}
      onOpenChange={(o) => !o && onClose()}
      title="Link sub-tasks"
      description={
        task
          ? task.linkRootId === task.id
            ? `Share the sub-tasks of “${task.title}” with one more task on this board. It already shares them with ${task.linkedIds.length === 1 ? "1 task" : `${task.linkedIds.length} tasks`}.`
            : `Share the sub-tasks of “${task.title}” with another task on this board.`
          : undefined
      }
      wide
    >
      {task && <LinkBody key={task.id} task={task} onClose={onClose} onLinked={onLinked} />}
    </Modal>
  );
}

function LinkBody({ task, onClose, onLinked }: { task: TaskDTO; onClose: () => void; onLinked: (task: TaskDTO, partner: LinkCandidateDTO, result: LinkResultDTO) => void }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  // The chosen task when both lists have sub-tasks: waiting for Merge, Overwrite or Cancel.
  const [conflict, setConflict] = useState<({ target: LinkCandidateDTO } & SubtasksConflictDetails) | null>(null);
  const [previewMode, setPreviewMode] = useState<LinkSubtasksMode>("merge");
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const id = window.setTimeout(() => setQ(text.trim()), 200);
    return () => window.clearTimeout(id);
  }, [text]);

  const candidates = useQuery({ queryKey: ["tasks", "link-candidates", task.id, q], queryFn: () => endpoints.linkCandidates(task.id, q), placeholderData: keepPreviousData });

  const link = useMutation({
    mutationFn: ({ target, mode }: { target: LinkCandidateDTO; mode?: LinkSubtasksMode }) =>
      endpoints.linkSubtasks(task.id, { targetId: target.id, ...(mode ? { mode } : {}) }),
    onSuccess: (result, { target }) => {
      onClose();
      onLinked(task, target, result);
    },
    onError: (err, { target, mode }) => {
      const c = mode ? null : subtasksConflict(err);
      if (c) setConflict({ target, ...c });
    },
  });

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
      if (i <= 0) document.getElementById("link-search")?.focus();
      else all[i - 1]?.focus();
    }
  };

  if (conflict) {
    const { target } = conflict;
    const busy = link.isPending;
    // The target's list is shared with other tasks: Merge and Overwrite change theirs too.
    const shared = conflict.targetSharedWith.length > 0 ? ` (and of ${conflict.targetSharedWith.map((t) => `“${t}”`).join(", ")}, which share them)` : "";
    const preview = previewResult(previewMode, conflict.subtasks, conflict.targetSubtasks);
    return (
      <div className="space-y-3 text-sm text-zinc-300" role="group" aria-label="Both tasks have sub-tasks">
        <p>
          “{task.title}” has {subtaskCountLabel(conflict.subtaskCount)} and “{target.title}” has {subtaskCountLabel(conflict.targetSubtaskCount)}. How should they be combined?
        </p>
        <ul className="list-disc space-y-1 pl-5 text-zinc-400">
          <li>
            <strong className="font-medium text-zinc-200">Merge</strong>: combines both lists, this task's sub-tasks first, on every linked task.
          </li>
          <li>
            <strong className="font-medium text-zinc-200">Overwrite</strong>: replaces the sub-tasks of “{target.title}”{shared} with this task's.
          </li>
          <li>
            <strong className="font-medium text-zinc-200">Cancel</strong> changes nothing.
          </li>
        </ul>
        <div className="grid grid-cols-2 gap-2">
          <SubtaskList heading={`“${task.title}” now`} items={conflict.subtasks} />
          <SubtaskList heading={`“${target.title}” now`} items={conflict.targetSubtasks} />
        </div>
        <div className="space-y-1.5" role="group" aria-label="Preview of the shared list">
          <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Preview mode">
            {(["merge", "overwrite"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={previewMode === m}
                onClick={() => setPreviewMode(m)}
                className={`rounded-md border px-2 py-0.5 text-xs capitalize ${previewMode === m ? "border-indigo-400 bg-indigo-500/20 text-zinc-100" : "border-zinc-700 text-zinc-400 hover:bg-zinc-800"}`}
              >
                {m}
              </button>
            ))}
            <span className="text-xs text-zinc-500">result: every sub-task is open on “{target.title}”</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <SubtaskList heading={`“${task.title}” after`} items={preview.task} />
            <SubtaskList heading={`“${target.title}” after`} items={preview.target} removed={previewMode === "overwrite" ? conflict.targetSubtasks : []} />
          </div>
        </div>
        {link.isError && !subtasksConflict(link.error) && <ErrorText error={link.error} />}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => link.mutate({ target, mode: "overwrite" })} disabled={busy}>
            Overwrite
          </Button>
          <Button variant="primary" autoFocus onClick={() => link.mutate({ target, mode: "merge" })} disabled={busy}>
            {busy ? "Linking…" : "Merge"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search size={14} aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-zinc-500" />
        <input
          id="link-search"
          autoFocus
          type="search"
          className="input pl-8"
          placeholder="Search tasks by title…"
          aria-label="Search tasks by title"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onSearchKey}
        />
      </div>
      {candidates.isLoading ? (
        <p className="py-6 text-center text-sm text-zinc-500">Loading…</p>
      ) : candidates.isError ? (
        <ErrorText error={candidates.error} />
      ) : candidates.data && candidates.data.length > 0 ? (
        <ul ref={list} onKeyDown={onListKey} aria-label="Tasks to link with" className="max-h-72 space-y-1 overflow-y-auto">
          {candidates.data.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                disabled={link.isPending}
                onClick={() => link.mutate({ target: c })}
                className="flex w-full flex-col rounded-md border border-transparent px-3 py-2 text-left hover:bg-zinc-800 focus-visible:border-indigo-400 focus-visible:bg-zinc-800 focus-visible:outline-none disabled:opacity-50"
              >
                <span className="truncate text-sm text-zinc-100">{c.title}</span>
                <span className="truncate text-xs text-zinc-400">{candidateMeta(c)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-6 text-center text-sm text-zinc-500">
          {q ? "No tasks match." : "No other tasks on this board can be linked. Tasks already linked to another task can't be picked; pick the task they're linked to instead."}
        </p>
      )}
      {link.isError && !subtasksConflict(link.error) && (
        <p role="alert" className="text-sm text-rose-300">
          {errorMessage(link.error)}
        </p>
      )}
      <div className="flex justify-end">
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );
}

/** A titled, scrollable list of sub-tasks with their (read-only) status toggles; `removed` are shown struck through below (what Overwrite deletes). */
function SubtaskList({ heading, items, removed = [] }: { heading: string; items: SubtaskPreview[]; removed?: SubtaskPreview[] }) {
  return (
    <div className="min-w-0 rounded-md border border-zinc-800 bg-zinc-950/40 p-2">
      <p className="mb-1 truncate text-xs font-medium text-zinc-400">{heading}</p>
      <ul className="max-h-36 space-y-1 overflow-y-auto">
        {items.map((t, i) => (
          <PreviewRow key={i} item={t} />
        ))}
        {items.length === 0 && <li className="text-xs text-zinc-500">No sub-tasks</li>}
      </ul>
      {removed.length > 0 && (
        <ul className="mt-1 max-h-24 space-y-1 overflow-y-auto border-t border-zinc-800 pt-1" title="Deleted by Overwrite">
          {removed.map((t, i) => (
            <PreviewRow key={i} item={t} removed />
          ))}
        </ul>
      )}
    </div>
  );
}

/** One sub-task in a preview: the same status toggle as on a card, greyed out and not editable from here. */
function PreviewRow({ item, removed = false }: { item: SubtaskPreview; removed?: boolean }) {
  const done = item.status === "done";
  return (
    <li className={`flex items-center gap-2 text-xs ${removed ? "opacity-50" : ""}`}>
      <div className="pointer-events-none shrink-0 opacity-50">
        <StatusStepper steps={SUBTASK_STEPS} status={item.status} disabled onChange={() => {}} label={`Status of ${item.title}`} showLabel={false} />
      </div>
      <span className={`min-w-0 flex-1 truncate ${removed ? "text-rose-300 line-through" : done ? "text-zinc-500 line-through" : "text-zinc-200"}`}>{item.title}</span>
    </li>
  );
}
