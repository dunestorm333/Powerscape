import type { PhaseDTO } from "@powerscape/shared";
import { ArrowLeft, ArrowRight, Ban, CalendarRange, CircleCheck, Ellipsis, GripVertical, Link2, Pencil, Trash2, TriangleAlert } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { insertionIndex, progressLabel, subtasksByParent, type Card } from "../../lib/phaseCanvas";
import { shortDate } from "../../lib/timelineScale";
import { ESC_LOCAL, Menu } from "../shared/Menu";
import { PHASE_DRAG_TYPE, useCanvas } from "./canvasContext";
import { PhaseDependencies } from "./PhaseDependencies";
import { AddTaskRow } from "./TaskForm";
import { TaskRow } from "./TaskRow";
import { ChainHandle } from "./chain/ChainHandle";

/** Thin insertion marker shown where a dragged task or phase would land. */
function DropLine({ vertical = false }: { vertical?: boolean }) {
  return vertical ? (
    <div className="pointer-events-none absolute inset-y-2 w-1 rounded-full bg-indigo-400" aria-hidden />
  ) : (
    <li className="pointer-events-none -my-1 h-0.5 rounded-full bg-indigo-400" aria-hidden />
  );
}

/**
 * One phase column: header (name, dates, progress, blocked/behind/complete state, actions) and
 * its checklist of tasks, which is also the drop zone for dragged tasks.
 */
export function PhaseLane({
  phase,
  cards,
  position,
  phaseDropEdge,
  index,
}: {
  phase: PhaseDTO;
  /** The phase's cards the filters show (a linked sub-tasks card holds two tasks). */
  cards: Card[];
  /** Position in the phase order, for Move left/right. */
  position: { index: number; count: number };
  /** Where a dragged phase would land relative to this column. */
  phaseDropEdge: "before" | "after" | null;
  /** Order on screen, for the entrance stagger. */
  index: number;
}) {
  const c = useCanvas();
  const subtasks = useMemo(() => subtasksByParent(c.tasks), [c.tasks]);
  const reduced = useReducedMotion() ?? false;
  const listRef = useRef<HTMLUListElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(phase.name);
  const { progress } = phase;
  const hidden = c.hiddenCount(phase.id);
  const complete = progress.total > 0 && progress.done === progress.total;

  // A phase that unlocks while on screen gets a brief highlight (§5.2).
  const wasBlocked = useRef(phase.isBlocked);
  const [unlocked, setUnlocked] = useState(false);
  useEffect(() => {
    if (wasBlocked.current && !phase.isBlocked) {
      setUnlocked(true);
      const t = setTimeout(() => setUnlocked(false), 1800);
      wasBlocked.current = phase.isBlocked;
      return () => clearTimeout(t);
    }
    wasBlocked.current = phase.isBlocked;
  }, [phase.isBlocked]);

  // While a chain is dragged (§3.6): phases it can link to light up, the others dim with the reason.
  const chainReason = c.chainTargets?.get(phase.id);
  const chainState =
    c.chain === null || chainReason === undefined
      ? null
      : c.chain.sourceId === phase.id
        ? "source"
        : chainReason !== null
          ? "blocked"
          : c.chain.overId === phase.id
            ? "over"
            : "open";

  const draggingTask = c.drag?.kind === "task" ? c.drag : null;
  // Drop slots count the other tasks only: the dragged row stays (faded) where it was, so the
  // drag keeps its source element, but it isn't a slot of its own.
  const others = draggingTask ? cards.filter((card) => card.id !== draggingTask.taskId) : cards;
  const dropIndex = c.drop?.kind === "task" && c.drop.phaseId === phase.id ? c.drop.index : null;

  function onDragOver(e: DragEvent) {
    const drag = c.drag;
    if (!c.canEdit || !drag || drag.kind === "assign") return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (drag.kind === "task") {
      const rows = [...(listRef.current?.querySelectorAll<HTMLElement>(":scope > [data-task-row]") ?? [])].filter(
        (el) => Number(el.dataset.taskRow) !== drag.taskId,
      );
      const mids = rows.map((el) => {
        const r = el.getBoundingClientRect();
        return r.top + r.height / 2;
      });
      const at = insertionIndex(mids, e.clientY);
      if (c.drop?.kind !== "task" || c.drop.phaseId !== phase.id || c.drop.index !== at) {
        c.setDrop({ kind: "task", phaseId: phase.id, index: at });
      }
    } else if (drag.phaseId === phase.id) {
      // Over its own column: no move.
      if (c.drop) c.setDrop(null);
    } else {
      const r = sectionRef.current!.getBoundingClientRect();
      const others = c.phases.filter((p) => p.id !== drag.phaseId);
      const at = others.findIndex((p) => p.id === phase.id) + (e.clientX > r.left + r.width / 2 ? 1 : 0);
      if (c.drop?.kind !== "phase" || c.drop.index !== at) c.setDrop({ kind: "phase", index: at });
    }
  }

  function onDrop(e: DragEvent) {
    if (!c.drag || c.drag.kind === "assign") return;
    e.preventDefault();
    const drop = c.drop;
    if (c.drag.kind === "task" && drop?.kind === "task") {
      const moving = c.findTask(c.drag.taskId);
      if (moving) c.moveTask(moving, drop.phaseId, drop.index);
    } else if (c.drag.kind === "phase" && drop?.kind === "phase") {
      c.placePhase(c.drag.phaseId, drop.index);
    }
    c.endDrag();
  }

  function saveName() {
    setRenaming(false);
    const next = name.trim();
    if (next && next !== phase.name) c.renamePhase(phase, next);
    else setName(phase.name);
  }

  const dates = phase.startDate && phase.endDate ? `${shortDate(phase.startDate)} – ${shortDate(phase.endDate)}` : null;

  return (
    <motion.section
      ref={sectionRef}
      data-phase-col={phase.id}
      aria-label={`Phase ${phase.name}`}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        // Leaving the column (not just moving between its children) clears its indicator.
        if (sectionRef.current?.contains(e.relatedTarget as Node | null)) return;
        if (dropIndex !== null || c.drop?.kind === "phase") c.setDrop(null);
      }}
      onDrop={onDrop}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0, transition: { delay: reduced ? 0 : 0.32 + index * 0.06, duration: 0.3 } }}
      className={`relative flex max-h-full w-[min(320px,calc(100vw-5rem))] shrink-0 flex-col rounded-xl border bg-zinc-900/70 ${
        complete ? "border-emerald-500/30" : phase.isBlocked ? "border-zinc-700 border-dashed" : "border-zinc-800"
      } ${c.drag?.kind === "phase" && c.drag.phaseId === phase.id ? "opacity-40" : ""} ${
        chainState === "over"
            ? "ring-2 ring-indigo-400 shadow-lg shadow-indigo-500/20"
            : chainState === "open"
              ? "ring-1 ring-indigo-400/40"
              : chainState === "source"
                ? "ring-1 ring-zinc-500"
                : ""
      } ${
        unlocked ? "ring-2 ring-emerald-400/70 transition-shadow duration-500 motion-reduce:transition-none" : ""
      }`}
    >
      {phaseDropEdge && (
        // Centred in the gap between columns (gap-9 on the canvas).
        <div className={`absolute inset-y-0 ${phaseDropEdge === "before" ? "-left-[20px]" : "-right-[20px]"}`}>
          <DropLine vertical />
        </div>
      )}

      {/* Dimmed with a scrim: the entrance animation owns the column's own opacity. */}
      {chainState === "blocked" && chainReason && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-start justify-center rounded-xl bg-zinc-950/60 px-3 pt-24">
          <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300 ring-1 ring-zinc-700">
            <Ban size={11} className="shrink-0" aria-hidden /> <span className="truncate">{chainReason}</span>
          </span>
        </div>
      )}
      {chainState === "over" && (
        <div className="pointer-events-none absolute inset-x-3 top-24 z-20 flex justify-center">
          <span className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-indigo-500 px-2 py-0.5 text-xs font-medium text-white shadow">
            <Link2 size={11} className="shrink-0" aria-hidden /> <span className="truncate">Waits on {c.phases.find((p) => p.id === c.chain?.sourceId)?.name}</span>
          </span>
        </div>
      )}

      <header className="border-b border-zinc-800 p-3">
        <div className="flex items-start gap-1.5">
          {c.canEdit && (
            <span
              draggable
              title="Drag to reorder phases"
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData(PHASE_DRAG_TYPE, String(phase.id));
                e.dataTransfer.setData("text/plain", phase.name);
                if (sectionRef.current) e.dataTransfer.setDragImage(sectionRef.current, 24, 24);
                c.setDrag({ kind: "phase", phaseId: phase.id });
              }}
              onDragEnd={c.endDrag}
              className="mt-0.5 -ml-1 cursor-grab text-zinc-600 hover:text-zinc-300 active:cursor-grabbing"
              aria-hidden
            >
              <GripVertical size={16} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            {renaming ? (
              <input
                autoFocus
                {...ESC_LOCAL}
                aria-label="Phase name"
                className="input -my-1 px-2 py-1 font-semibold"
                maxLength={200}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={saveName}
                onKeyDown={(e) => {
                  if (e.key === "Enter") saveName();
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setName(phase.name);
                    setRenaming(false);
                  }
                }}
              />
            ) : (
              <h3
                className="truncate font-semibold text-zinc-100"
                title={c.canEdit ? `${phase.name} (double-click to rename)` : phase.name}
                onDoubleClick={() => c.canEdit && setRenaming(true)}
              >
                {phase.name}
              </h3>
            )}
          </div>
          {!c.personal && <ChainHandle phaseId={phase.id} />}
          {c.canEdit && (
            <Menu
              label={`Actions for phase ${phase.name}`}
              trigger={<Ellipsis size={16} />}
              className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              items={[
                {
                  label: "Rename",
                  icon: <Pencil size={14} />,
                  onSelect: () => {
                    setName(phase.name);
                    setRenaming(true);
                  },
                },
                ...(c.personal ? [] : [{ label: "Schedule…", icon: <CalendarRange size={14} />, onSelect: c.openSchedule }]),
                {
                  label: "Move left",
                  icon: <ArrowLeft size={14} />,
                  disabled: position.index === 0,
                  onSelect: () => c.placePhase(phase.id, position.index - 1),
                },
                {
                  label: "Move right",
                  icon: <ArrowRight size={14} />,
                  disabled: position.index >= position.count - 1,
                  onSelect: () => c.placePhase(phase.id, position.index + 1),
                },
                "separator",
                { label: "Delete phase…", icon: <Trash2 size={14} />, danger: true, onSelect: () => c.deletePhase(phase) },
              ]}
            />
          )}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {/* Under the title and scrolling with the tasks: dates, progress and dependencies. */}
        <div className="space-y-2 px-1 pt-1 pb-3">
        {!c.personal && dates && (
          c.canEdit ? (
            <button
              type="button"
              onClick={c.openSchedule}
              className="flex items-center gap-1 rounded text-xs text-zinc-400 tabular-nums hover:text-indigo-300"
              title="Open the project's schedule to set phase dates"
            >
              <CalendarRange size={11} aria-hidden /> {dates}
            </button>
          ) : (
            <div className="text-xs text-zinc-400 tabular-nums">{dates}</div>
          )
        )}
      <div>
        <div
          className="h-1.5 overflow-hidden rounded-full bg-zinc-800"
          role="progressbar"
          aria-label={`${phase.name} progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress.percent ?? undefined}
          aria-valuetext={progressLabel(progress)}
        >
          <motion.div
            className={`h-full rounded-full ${complete ? "bg-emerald-500" : "bg-indigo-500"}`}
            initial={false}
            animate={{ width: `${progress.percent ?? 0}%` }}
            transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 200, damping: 30 }}
          />
        </div>
        <div className="mt-1 flex items-center justify-between gap-2 text-xs">
          <span className="text-zinc-400 tabular-nums">
            {progressLabel(progress)}
            {hidden > 0 && <span className="text-zinc-500"> · {hidden} hidden</span>}
          </span>
          <span className="flex items-center gap-1.5">
            {complete && (
              <span className="inline-flex items-center gap-1 font-medium text-emerald-300">
                <CircleCheck size={12} /> Complete
              </span>
            )}
            {phase.isBehind && !complete && (
              <span className="inline-flex items-center gap-1 font-medium text-amber-300">
                <TriangleAlert size={12} /> Behind
              </span>
            )}
          </span>
        </div>
      </div>

      {!c.personal && <PhaseDependencies phase={phase} />}
        </div>
        <ul
          ref={listRef}
          className={`flex min-h-10 flex-col gap-1.5 rounded-lg ${draggingTask && dropIndex !== null ? "bg-indigo-500/5" : ""}`}
          aria-label={`${phase.name} tasks`}
        >
          {cards.map((card, i) => {
            const slot = others.indexOf(card);
            return (
              <Fragment key={card.id}>
                {slot !== -1 && dropIndex === slot && <DropLine />}
                <TaskRow card={card} index={i} count={cards.length} blocked={phase.isBlocked} subtasks={subtasks} />
              </Fragment>
            );
          })}
          {dropIndex !== null && dropIndex >= others.length && <DropLine />}
          {cards.length === 0 && dropIndex === null && (
            <li className="rounded-lg border border-dashed border-zinc-800 px-3 py-4 text-center text-xs text-zinc-500">
              {hidden > 0 ? "All tasks hidden by filters" : "No tasks yet"}
            </li>
          )}
        </ul>
      </div>
      <div className="border-t border-zinc-800 p-2">
        <AddTaskRow phase={phase} />
      </div>
    </motion.section>
  );
}
