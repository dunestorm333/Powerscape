import type { SearchTaskHit, TaskBlockerRefDTO, TaskDTO } from "@powerscape/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Ban, Search, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useState } from "react";
import { errorMessage } from "../../api/client";
import { endpoints } from "../../api/endpoints";
import { crossFade, pageIn } from "../../lib/animations";
import { blockerName, blockerTarget } from "../../lib/blockers";
import { useUiStore } from "../../stores/uiStore";
import { ErrorText } from "../shared/ui";
import { useCanvas } from "./canvasContext";

/** Every query that holds tasks refetches after a link changes: the two ends may be on different boards. */
const refreshTasks = (qc: ReturnType<typeof useQueryClient>) => qc.invalidateQueries();

/** Adds or removes a blocker link, with an Undo on the toast. */
export function useBlockerLinks() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  const fail = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  const add = async (blocked: { id: number; title: string }, blocker: { id: number; title: string }) => {
    try {
      await endpoints.addBlocker(blocked.id, blocker.id);
    } catch (err) {
      fail(err);
      return false;
    }
    void refreshTasks(qc);
    toast({
      message: `“${blocked.title}” now waits on “${blocker.title}”`,
      action: { label: "Undo", onClick: () => void endpoints.removeBlocker(blocked.id, blocker.id).then(() => refreshTasks(qc), fail) },
    });
    return true;
  };
  const remove = async (blocked: { id: number; title: string }, blocker: TaskBlockerRefDTO) => {
    try {
      await endpoints.removeBlocker(blocked.id, blocker.taskId);
    } catch (err) {
      fail(err);
      return;
    }
    void refreshTasks(qc);
    toast({
      message: `“${blocked.title}” no longer waits on ${blocker.available ? `“${blocker.title}”` : "that task"}`,
      ...(blocker.available
        ? { action: { label: "Undo", onClick: () => void endpoints.addBlocker(blocked.id, blocker.taskId).then(() => refreshTasks(qc), fail) } }
        : {}),
    });
  };
  return { add, remove };
}

/**
 * The task sheet's Blockers section: the tasks this one waits on (with a picker to add more) and
 * the tasks waiting on it. Each opens its task; editors can remove a link. On the boards, dragging
 * a card's chain handle onto another card does the same as the picker.
 */
export function SheetBlockers({ task, onOpen }: { task: TaskDTO; onOpen: (task: TaskDTO) => void }) {
  const c = useCanvas();
  const links = useBlockerLinks();
  if (!c.canEdit && task.blockedBy.length === 0 && task.blocking.length === 0) return null;
  return (
    <section aria-labelledby={`task-sheet-${task.id}-blockers`} className="space-y-2">
      <h3 id={`task-sheet-${task.id}-blockers`} className="label">
        Blockers
      </h3>
      <RefList
        label="Waiting on"
        empty="Not waiting on any task."
        refs={task.blockedBy}
        onOpen={onOpen}
        onRemove={c.canEdit ? (ref) => void links.remove(task, ref) : undefined}
      />
      {c.canEdit && <BlockerPicker task={task} onPick={(hit) => links.add(task, hit)} />}
      {task.blocking.length > 0 && (
        <RefList
          label="Blocks"
          empty=""
          refs={task.blocking}
          onOpen={onOpen}
          onRemove={c.canEdit ? (ref) => void links.remove({ id: ref.taskId, title: ref.title }, { ...ref, taskId: task.id, title: task.title, available: true }) : undefined}
        />
      )}
    </section>
  );
}

function RefList({
  label,
  empty,
  refs,
  onOpen,
  onRemove,
}: {
  label: string;
  empty: string;
  refs: readonly TaskBlockerRefDTO[];
  onOpen: (task: TaskDTO) => void;
  onRemove?: (ref: TaskBlockerRefDTO) => void;
}) {
  const c = useCanvas();
  const navigate = useNavigate();
  const reduced = useReducedMotion() ?? false;
  const open = (ref: TaskBlockerRefDTO) => {
    const here = c.findTask(ref.taskId);
    if (here) return () => onOpen(here);
    const target = blockerTarget(ref);
    if (!target) return null;
    return () => void ("search" in target ? navigate({ to: target.to, search: target.search }) : navigate({ to: target.to, params: target.params }));
  };
  return (
    <div>
      <p className="mb-1 text-xs text-zinc-500">{label}</p>
      {refs.length === 0 ? (
        empty && <p className="text-xs text-zinc-500 italic">{empty}</p>
      ) : (
        <ul aria-label={label} className="divide-y divide-zinc-800/70 rounded-lg border border-zinc-800 bg-zinc-950/40 px-1.5 py-0.5">
          <AnimatePresence initial={false}>
            {refs.map((ref) => {
              const go = open(ref);
              const name = blockerName(ref);
              return (
                <motion.li
                  key={ref.taskId}
                  data-blocker-ref={ref.taskId}
                  layout={!reduced}
                  initial={{ opacity: 0, y: reduced ? 0 : -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={reduced ? crossFade : pageIn}
                  className="flex items-center gap-1.5 px-0.5 py-1"
                >
                  <Ban size={12} aria-hidden className={`shrink-0 ${ref.done ? "text-zinc-600" : "text-amber-400"}`} />
                  {go ? (
                    <button
                      type="button"
                      onClick={go}
                      title={`Open ${name}`}
                      className={`min-w-0 flex-1 truncate text-left text-[13px] hover:text-indigo-300 ${ref.done ? "text-zinc-500 line-through" : "text-zinc-200"}`}
                    >
                      {name}
                    </button>
                  ) : (
                    <span title={name} className={`min-w-0 flex-1 truncate text-[13px] italic ${ref.done ? "text-zinc-600 line-through" : "text-zinc-400"}`}>
                      {name}
                    </span>
                  )}
                  {ref.done && <span className="shrink-0 text-[11px] text-zinc-500">Done</span>}
                  {onRemove && (
                    <button
                      type="button"
                      onClick={() => onRemove(ref)}
                      aria-label={`Remove the link with ${name}`}
                      title="Remove link"
                      className="shrink-0 rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                    >
                      <X size={12} aria-hidden />
                    </button>
                  )}
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}
    </div>
  );
}

/** A search box for the task to wait on: any task the user can see, on any board. */
function BlockerPicker({ task, onPick }: { task: TaskDTO; onPick: (hit: SearchTaskHit) => Promise<boolean> }) {
  const [input, setInput] = useState("");
  const [term, setTerm] = useState("");
  const [busy, setBusy] = useState(false);
  const listId = useId();
  const reduced = useReducedMotion() ?? false;
  // Searching waits for a pause in typing.
  useEffect(() => {
    const t = setTimeout(() => setTerm(input.trim()), 200);
    return () => clearTimeout(t);
  }, [input]);
  const { data, error } = useQuery({
    queryKey: ["blocker-search", term],
    queryFn: () => endpoints.search({ q: term, scope: "all", kinds: ["tasks"] }),
    enabled: term.length > 0,
    staleTime: 10_000,
  });
  const taken = new Set([task.id, ...task.blockedBy.map((b) => b.taskId)]);
  const hits = term ? (data?.tasks ?? []).filter((h) => !taken.has(h.id)).slice(0, 8) : [];
  const place = (h: SearchTaskHit) => (h.isBacklog ? "Backlog" : h.isPersonal ? "My board" : h.isTeamBoard ? "Team board" : `${h.projectName} / ${h.phaseName}`);

  async function pick(hit: SearchTaskHit) {
    setBusy(true);
    const ok = await onPick(hit);
    setBusy(false);
    if (ok) setInput("");
  }

  return (
    <div>
      <div className="flex items-center gap-1.5">
        <Search size={14} className="shrink-0 text-zinc-500" aria-hidden />
        <input
          className="input py-1 text-[13px]"
          placeholder="Wait on a task… search by title"
          aria-label={`Find a task for ${task.title} to wait on`}
          aria-controls={listId}
          value={input}
          disabled={busy}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            // Enter picks the first match rather than submitting the sheet.
            if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
            e.preventDefault();
            if (hits[0] && !busy) void pick(hits[0]);
          }}
        />
      </div>
      {error && <ErrorText error={error} />}
      <AnimatePresence initial={false}>
        {hits.length > 0 && (
          <motion.ul
            id={listId}
            aria-label="Matching tasks"
            initial={{ opacity: 0, y: reduced ? 0 : -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={reduced ? crossFade : pageIn}
            className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-950/60 p-1"
          >
            {hits.map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void pick(h)}
                  className="flex w-full min-w-0 flex-col items-start rounded px-2 py-1 text-left hover:bg-zinc-800"
                >
                  <span title={h.title} className={`w-full truncate text-[13px] ${h.status === "done" ? "text-zinc-500 line-through" : "text-zinc-200"}`}>
                    {h.title}
                  </span>
                  <span title={place(h)} className="w-full truncate text-[11px] text-zinc-500">
                    {place(h)}
                  </span>
                </button>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
