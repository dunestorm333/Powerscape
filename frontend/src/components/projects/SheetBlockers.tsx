import type { PhaseBlockerRefDTO, SearchPhaseHit, SearchTaskHit, TaskBlockerRefDTO, TaskDTO } from "@powerscape/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Ban, Columns3, Search, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useState } from "react";
import { errorMessage } from "../../api/client";
import { endpoints } from "../../api/endpoints";
import { crossFade, pageIn } from "../../lib/animations";
import { blockerName, blockerTarget, isPhaseRef, type BlockerRef } from "../../lib/blockers";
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
  const addPhase = async (blocked: { id: number; title: string }, phase: { id: number; name: string }) => {
    try {
      await endpoints.addPhaseBlocker(blocked.id, phase.id);
    } catch (err) {
      fail(err);
      return false;
    }
    void refreshTasks(qc);
    toast({
      message: `“${blocked.title}” now waits on the “${phase.name}” phase`,
      action: { label: "Undo", onClick: () => void endpoints.removePhaseBlocker(blocked.id, phase.id).then(() => refreshTasks(qc), fail) },
    });
    return true;
  };
  const removePhase = async (blocked: { id: number; title: string }, phase: PhaseBlockerRefDTO) => {
    try {
      await endpoints.removePhaseBlocker(blocked.id, phase.phaseId);
    } catch (err) {
      fail(err);
      return;
    }
    void refreshTasks(qc);
    toast({
      message: `“${blocked.title}” no longer waits on ${phase.available ? `the “${phase.title}” phase` : "that phase"}`,
      ...(phase.available
        ? { action: { label: "Undo", onClick: () => void endpoints.addPhaseBlocker(blocked.id, phase.phaseId).then(() => refreshTasks(qc), fail) } }
        : {}),
    });
  };
  return { add, remove, addPhase, removePhase };
}

/**
 * The task sheet's Blockers section: the tasks and phases this one waits on (with a picker to add
 * more) and the tasks waiting on it. Each opens its task or phase; editors can remove a link. On the
 * boards, dragging a card's chain handle onto another card does the same as the picker.
 */
export function SheetBlockers({ task, onOpen }: { task: TaskDTO; onOpen: (task: TaskDTO) => void }) {
  const c = useCanvas();
  const links = useBlockerLinks();
  const waitingOn: BlockerRef[] = [...task.blockedBy, ...task.blockedByPhases];
  if (!c.canEdit && waitingOn.length === 0 && task.blocking.length === 0) return null;
  return (
    <section aria-labelledby={`task-sheet-${task.id}-blockers`} className="space-y-2">
      <h3 id={`task-sheet-${task.id}-blockers`} className="label">
        Blockers
      </h3>
      <RefList
        label="Waiting on"
        empty="Not waiting on any task or phase."
        refs={waitingOn}
        onOpen={onOpen}
        onRemove={c.canEdit ? (ref) => void (isPhaseRef(ref) ? links.removePhase(task, ref) : links.remove(task, ref)) : undefined}
      />
      {c.canEdit && (
        <BlockerPicker
          task={task}
          onPick={(hit) => ("kind" in hit ? links.addPhase(task, hit) : links.add(task, hit))}
        />
      )}
      {task.blocking.length > 0 && (
        <RefList
          label="Blocks"
          empty=""
          refs={task.blocking}
          onOpen={onOpen}
          onRemove={
            c.canEdit
              ? (ref) => !isPhaseRef(ref) && void links.remove({ id: ref.taskId, title: ref.title }, { ...ref, taskId: task.id, title: task.title, available: true })
              : undefined
          }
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
  refs: readonly BlockerRef[];
  onOpen: (task: TaskDTO) => void;
  onRemove?: (ref: BlockerRef) => void;
}) {
  const c = useCanvas();
  const navigate = useNavigate();
  const reduced = useReducedMotion() ?? false;
  const openPhase = (ref: PhaseBlockerRefDTO) => {
    if (c.phases.some((p) => p.id === ref.phaseId)) return () => c.focusPhase(ref.phaseId);
    if (!ref.available || ref.projectId === null) return null;
    const projectId = String(ref.projectId);
    if (ref.place === "board" || ref.place === "backlog" || ref.place === "team-board") return () => void navigate({ to: `/${ref.place}` as "/board" });
    return () => void navigate({ to: "/projects/$projectId", params: { projectId } });
  };
  const open = (ref: BlockerRef) => {
    if (isPhaseRef(ref)) return openPhase(ref);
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
              const phase = isPhaseRef(ref);
              const name = phase && ref.available ? ref.title : blockerName(ref);
              const key = phase ? `phase-${ref.phaseId}` : `task-${ref.taskId}`;
              return (
                <motion.li
                  key={key}
                  {...(phase ? { "data-blocker-phase-ref": ref.phaseId } : { "data-blocker-ref": ref.taskId })}
                  layout={!reduced}
                  initial={{ opacity: 0, y: reduced ? 0 : -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={reduced ? crossFade : pageIn}
                  className="flex items-center gap-1.5 px-0.5 py-1"
                >
                  {phase ? (
                    <Columns3 size={12} aria-label="Phase" className={`shrink-0 ${ref.done ? "text-zinc-600" : "text-amber-400"}`} />
                  ) : (
                    <Ban size={12} aria-hidden className={`shrink-0 ${ref.done ? "text-zinc-600" : "text-amber-400"}`} />
                  )}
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
                  {phase && ref.available && (
                    <span title={`Phase in ${phasePlace(ref)}`} className="max-w-[40%] shrink truncate text-[11px] text-zinc-500">
                      Phase · {phasePlace(ref)}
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

/** Where a phase blocker lives, in words: its project, or the board it is a column of. */
function phasePlace(ref: { place: PhaseBlockerRefDTO["place"]; projectName: string }): string {
  return ref.place === "backlog" ? "Backlog" : ref.place === "board" ? "Personal Board" : ref.place === "team-board" ? "Team Board" : ref.projectName;
}

type PickedPhase = SearchPhaseHit & { kind: "phase" };
type Pick = SearchTaskHit | PickedPhase;

/**
 * A search box for what to wait on: any task the user can see, on any board, or any phase (it holds
 * the task up until every task in it is done). Phases are listed after the tasks.
 */
function BlockerPicker({ task, onPick }: { task: TaskDTO; onPick: (hit: Pick) => Promise<boolean> }) {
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
    queryFn: () => endpoints.search({ q: term, scope: "all", kinds: ["tasks", "phases"] }),
    enabled: term.length > 0,
    staleTime: 10_000,
  });
  const taken = new Set([task.id, ...task.blockedBy.map((b) => b.taskId)]);
  // A task can't wait on its own phase.
  const takenPhases = new Set([task.phaseId, ...task.blockedByPhases.map((b) => b.phaseId)]);
  const taskHits: Pick[] = (data?.tasks ?? []).filter((h) => !taken.has(h.id));
  const phaseHits: Pick[] = (data?.phases ?? []).filter((h) => !takenPhases.has(h.id)).map((h) => ({ ...h, kind: "phase" as const }));
  const hits = term ? [...taskHits.slice(0, 8), ...phaseHits.slice(0, 4)] : [];
  const place = (h: Pick) =>
    "kind" in h
      ? `Phase · ${h.projectName}`
      : h.isBacklog
        ? "Backlog"
        : h.isPersonal
          ? "Personal Board"
          : h.isTeamBoard
            ? "Team Board"
            : `${h.projectName} / ${h.phaseName}`;

  async function pick(hit: Pick) {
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
          placeholder="Wait on a task or phase… search by name"
          aria-label={`Find a task or phase for ${task.title} to wait on`}
          // Only while the list is there: an id that points at nothing is invalid ARIA.
          aria-controls={hits.length > 0 ? listId : undefined}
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
            aria-label="Matching tasks and phases"
            initial={{ opacity: 0, y: reduced ? 0 : -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={reduced ? crossFade : pageIn}
            className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-950/60 p-1"
          >
            {hits.map((h) => (
              <li key={"kind" in h ? `phase-${h.id}` : `task-${h.id}`}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void pick(h)}
                  className="flex w-full min-w-0 flex-col items-start rounded px-2 py-1 text-left hover:bg-zinc-800"
                >
                  {"kind" in h ? (
                    <span title={h.name} className="flex w-full min-w-0 items-center gap-1.5 text-[13px] text-zinc-200">
                      <Columns3 size={12} aria-hidden className="shrink-0 text-zinc-500" />
                      <span className="truncate">{h.name}</span>
                    </span>
                  ) : (
                    <span title={h.title} className={`w-full truncate text-[13px] ${h.status === "done" ? "text-zinc-500 line-through" : "text-zinc-200"}`}>
                      {h.title}
                    </span>
                  )}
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
