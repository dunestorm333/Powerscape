import type { PhaseDTO, TaskDTO } from "@powerscape/shared";
import { Archive, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Ban, CalendarRange, CircleCheck, Ellipsis, FolderInput, FolderOutput, GripVertical, Link2, Pencil, SquareArrowOutUpRight, Trash2 } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { phaseHeight } from "./canvas/useUniformPhaseHeight";
import { progressLabel, subtasksByParent } from "../../lib/phaseCanvas";
import { PHASE_MOVE_LABELS, phaseSlot, taskSlot } from "../../lib/phaseLayout";
import { shortDate } from "../../lib/timelineScale";
import { InlineRename } from "../shared/InlineRename";
import { Menu } from "../shared/Menu";
import { PHASE_DRAG_TYPE, useCanvas } from "./canvasContext";
import { useUiStore } from "../../stores/uiStore";
import { isMirrored } from "../../lib/nestTask";
import { PhaseDependencies } from "./PhaseDependencies";
import { PhaseEscalationBadge } from "./PhaseEscalationBadge";
import { AddTaskButton, AddTaskCollapse, AddTaskForm, AddTaskSideways } from "./TaskForm";
import { TaskRow } from "./TaskRow";
import { ChainHandle } from "./chain/ChainHandle";
import { UNSCHEDULED_LABEL } from "../../lib/phaseCanvas";

/**
 * Thin insertion marker shown where a dragged task or phase would land. `phase` markers sit in the
 * gap beside a phase (a vertical bar: phases run left to right in both layouts); task markers sit in
 * the card list: a line between stacked cards, or a bar between cards running left to right.
 */
function DropLine({ kind, layout }: { kind: "task" | "phase"; layout: "columns" | "rows" }) {
  if (kind === "phase") {
    return <div className="pointer-events-none absolute inset-y-2 w-1 rounded-full bg-indigo-400" aria-hidden />;
  }
  return layout === "rows" ? (
    <li className="pointer-events-none -mx-2 w-0.5 shrink-0 self-stretch rounded-full bg-indigo-400" aria-hidden />
  ) : (
    <li className="pointer-events-none -my-2 h-0.5 rounded-full bg-indigo-400" aria-hidden />
  );
}

/**
 * One phase column (or, in the rows layout, a row whose cards run left to right, as wide as they need up to the whole line): header (name, dates, progress, blocked/escalation/complete state, actions) and
 * its checklist of tasks, which is also the drop zone for dragged tasks.
 */
export function PhaseLane({
  phase,
  tasks,
  position,
  number,
  phaseDropEdge,
}: {
  phase: PhaseDTO;
  /** The phase's top-level tasks the filters show, one card each. */
  tasks: TaskDTO[];
  /**
   * Position in the phase order, for Move left/right (up/down in rows). On Team Board it counts
   * within the phase's group, which starts `offset` phases into the board.
   */
  position: { index: number; count: number; offset?: number };
  /** Its place among the scheduled phases, shown as "2/3"; null for an unscheduled phase, which isn't numbered. */
  number: { index: number; count: number } | null;
  /** Where a dragged phase would land relative to this column (or row). */
  phaseDropEdge: "before" | "after" | null;
}) {
  const c = useCanvas();
  // On Team Board a project's phases sit in their project's group.
  const source = c.teamBoard ? (phase.board?.project ?? null) : null;
  const reorderable = c.canEdit;
  const offset = position.offset ?? 0;
  const asRows = c.layout === "rows";
  // In rows a phase with no cards stretches to the tallest phase on its line, its placeholder filling
  // the card strip, so the line keeps an even height; alone it is at least a card's height.
  // An empty phase keeps its note and list compact; it is still as tall as the others (phaseHeight).
  const empty = tasks.length === 0;
  const moveLabels = PHASE_MOVE_LABELS;
  const subtasks = useMemo(() => subtasksByParent(c.tasks), [c.tasks]);
  const reduced = useReducedMotion() ?? false;
  const listRef = useRef<HTMLUListElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const [renaming, setRenaming] = useState(false);
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const addFormId = `add-task-${phase.id}`;
  function closeAdding() {
    setAdding(false);
    requestAnimationFrame(() => addButton.current?.focus());
  }
  // The `n` shortcut opens this column's new-task dialog.
  const newTaskRequest = useUiStore((s) => s.newTaskRequest);
  const requestNewTask = useUiStore((s) => s.requestNewTask);
  const [addAtStart, setAddAtStart] = useState(false);
  useEffect(() => {
    if (!c.canEdit || newTaskRequest?.target !== String(phase.id)) return;
    requestNewTask(null);
    setAddAtStart(newTaskRequest.atStart);
    setAdding(true);
  }, [newTaskRequest, phase.id, c.canEdit, requestNewTask]);
  const { progress } = phase;
  const hidden = c.hiddenCount(phase.id);
  const complete = progress.total > 0 && progress.done === progress.total;

  // A phase that unlocks while on screen gets a brief highlight.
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

  // While a chain is dragged: phases it can link to light up, the others dim with the reason.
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

  // A card being moved, or a sub-task being dragged out of its card to become a task here. A
  // sub-task mirrored in a linked partner's list can't leave it, so it isn't one.
  const draggingTask =
    c.drag?.kind === "task" || (c.drag?.kind === "subtask" && !isMirrored({ parentId: c.drag.parentId }, c.tasks)) ? c.drag : null;
  // Drop slots count the other tasks only: the dragged row stays (faded) where it was, so the
  // drag keeps its source element, but it isn't a slot of its own.
  const others = draggingTask ? tasks.filter((t) => t.id !== draggingTask.taskId) : tasks;
  const dropIndex = c.drop?.kind === "task" && c.drop.phaseId === phase.id ? c.drop.index : null;

  function onDragOver(e: DragEvent) {
    const drag = c.drag;
    if (!c.canEdit || !drag || drag.kind === "assign") return;
    if (drag.kind === "subtask" && draggingTask === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (drag.kind === "task" || drag.kind === "subtask") {
      const rows = [...(listRef.current?.querySelectorAll<HTMLElement>(":scope > [data-task-row]") ?? [])].filter(
        (el) => Number(el.dataset.taskRow) !== drag.taskId,
      );
      const at = taskSlot(c.layout, rows.map((el) => el.getBoundingClientRect()), { x: e.clientX, y: e.clientY });
      if (c.drop?.kind !== "task" || c.drop.phaseId !== phase.id || c.drop.index !== at) {
        c.setDrop({ kind: "task", phaseId: phase.id, index: at });
      }
    } else if (drag.phaseId === phase.id || (c.teamBoard && !acceptsPhase(drag.phaseId))) {
      // Over its own column, or (on Team Board) a group it can't join: no move.
      if (c.drop) c.setDrop(null);
    } else {
      const r = sectionRef.current!.getBoundingClientRect();
      const others = c.phases.filter((p) => p.id !== drag.phaseId);
      const at = phaseSlot(r, others.findIndex((p) => p.id === phase.id), { x: e.clientX, y: e.clientY });
      if (c.drop?.kind !== "phase" || c.drop.index !== at) c.setDrop({ kind: "phase", index: at });
    }
  }

  /**
   * On Team Board a phase moves within its group, or between a project's group and the phases
   * with no project: into a group links it to that project, out of one takes it off its project.
   * It never goes straight from one project's group to another's.
   */
  function acceptsPhase(draggedId: number): boolean {
    const from = c.phases.find((p) => p.id === draggedId)?.board?.project?.id ?? null;
    return from === null || source === null || from === source.id;
  }

  function onDrop(e: DragEvent) {
    if (!c.drag || c.drag.kind === "assign") return;
    e.preventDefault();
    const drop = c.drop;
    if (c.drag.kind === "task" && drop?.kind === "task") {
      const moving = c.findTask(c.drag.taskId);
      if (moving) c.moveTask(moving, drop.phaseId, drop.index);
    } else if (c.drag.kind === "subtask" && drop?.kind === "task") {
      // A sub-task dropped between cards becomes a task there.
      const moving = c.findTask(c.drag.taskId);
      if (moving && draggingTask) c.promoteTask(moving, { phaseId: drop.phaseId, index: drop.index });
    } else if (c.drag.kind === "phase" && drop?.kind === "phase") {
      c.placePhase(c.drag.phaseId, drop.index, c.teamBoard ? (source?.id ?? null) : undefined);
    }
    c.endDrag();
  }

  // A roadmap phase is unscheduled until an owner or admin gives it dates.
  // Personal Board's columns have no dates either, but they aren't "unscheduled": only a roadmap phase is.
  const unscheduled = phase.startDate === null && !c.personal;
  const dates = phase.startDate && phase.endDate ? `${shortDate(phase.startDate)} – ${shortDate(phase.endDate)}` : UNSCHEDULED_LABEL;

  return (
    <section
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
      // Styled like the sidebar: an island with a crisp outline, frosted over a background. Its fill (index.css)
      // wears the project's colour in a project, and is more see-through while unscheduled.
      data-unscheduled={unscheduled ? "" : undefined}
      style={{ minHeight: phaseHeight(asRows) }}
      className={`relative flex shrink-0 flex-col rounded-xl border ${
        /* Rows: as wide as its cards (at least one card and its header), up to the whole line, past which the cards scroll.
           Columns: as tall as their cards, up to the canvas's height, past which the cards scroll.
           Either way every phase is as tall as the tallest on the canvas (phaseHeight). */
        asRows ? "min-w-[min(20rem,100%)] max-w-full" : "max-h-full w-[min(352px,calc(100vw-5rem))]"
      } ${
        /* Only a project's unscheduled phase is dashed: a waiting phase says so in its header, and Team
           Board's own phases are dateless by nature, never unscheduled. */
        complete
          ? "border-emerald-500/30"
          : unscheduled && (!c.teamBoard || phase.board?.project)
            ? "border-dashed border-(--island-border)"
            : "border-(--island-border)"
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
        // Centred in the gap beside the phase (gap-5 on the canvas).
        <div className={`absolute inset-y-0 ${phaseDropEdge === "before" ? "-left-[8px]" : "-right-[8px]"}`}>
          <DropLine kind="phase" layout={c.layout} />
        </div>
      )}

      {chainState === "over" && (
        <div className="pointer-events-none absolute inset-x-3 top-24 z-20 flex justify-center">
          <span className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-indigo-500 px-2 py-0.5 text-xs font-medium text-white shadow">
            <Link2 size={11} className="shrink-0" aria-hidden /> <span className="truncate">Waits on {c.phases.find((p) => p.id === c.chain?.sourceId)?.name}</span>
          </span>
        </div>
      )}

      <header className="relative border-b border-zinc-800 p-3">
        {/* A phase the chain can't link to has its header dimmed with a scrim (the entrance animation
            owns the column's own opacity); its cards stay clear, since a task can wait on the phase. */}
        {chainState === "blocked" && chainReason && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-t-xl bg-zinc-950/70 px-3">
            <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300 ring-1 ring-zinc-700">
              <Ban size={11} className="shrink-0" aria-hidden /> <span className="truncate">{chainReason}</span>
            </span>
          </div>
        )}
        <div className="flex items-start gap-1.5">
          {reorderable && (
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
          {/* In rows a header can span the whole line, so the title only takes its own width and the
              add button follows it, within reach, rather than sitting at the far right. */}
          <div className={`min-w-0 ${asRows && !renaming ? "" : "flex-1"}`}>
            {renaming ? (
              <InlineRename
                value={phase.name}
                label="Phase name"
                className="input -my-1 px-2 py-1 font-semibold"
                maxLength={200}
                onSave={(next) => c.renamePhase(phase, next)}
                onDone={() => setRenaming(false)}
              />
            ) : (
              <h3
                className="truncate font-semibold text-zinc-100"
                title={c.canEdit ? `${phase.name} (double-click to rename)` : phase.name}
                onDoubleClick={() => c.canEdit && setRenaming(true)}
              >
                {/* Its place among the scheduled phases, e.g. "2/3". */}
                {number && (
                  <span className="mr-1.5 font-medium text-zinc-500 tabular-nums" aria-label={`Phase ${number.index + 1} of ${number.count}:`}>
                    {number.index + 1}/{number.count}
                  </span>
                )}
                {phase.name}
              </h3>
            )}
          </div>
          {c.canEdit && (
            <span className="mt-px flex shrink-0">
              <AddTaskButton
                open={adding}
                onToggle={() => (adding ? closeAdding() : setAdding(true))}
                label={`Add task to ${phase.name}`}
                controls={addFormId}
                buttonRef={addButton}
              />
            </span>
          )}
          {asRows && !renaming && <span aria-hidden className="flex-1" />}
          {/* No phase can wait on an unscheduled one until it has dates, so it has no handle (it can still take a chain). */}
          {!c.personal && !c.teamBoard && phase.startDate !== null && <ChainHandle phaseId={phase.id} />}
          {(c.canEdit || source !== null) && (
            <Menu
              label={`Actions for phase ${phase.name}`}
              trigger={<Ellipsis size={16} />}
              className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              items={
                source !== null
                  ? [
                      // A project's phase is scheduled, reordered and deleted in its project.
                      { label: `Open in ${source.name}`, icon: <SquareArrowOutUpRight size={14} />, onSelect: () => c.openInProject(phase) },
                      ...(c.canEdit
                        ? [
                            {
                              label: "Rename",
                              icon: <Pencil size={14} />,
                              onSelect: () => setRenaming(true),
                            },
                            {
                              label: moveLabels.back,
                              icon: asRows ? <ArrowUp size={14} /> : <ArrowLeft size={14} />,
                              disabled: position.index === 0,
                              onSelect: () => c.placePhase(phase.id, offset + position.index - 1),
                            },
                            {
                              label: moveLabels.forward,
                              icon: asRows ? <ArrowDown size={14} /> : <ArrowRight size={14} />,
                              disabled: position.index >= position.count - 1,
                              onSelect: () => c.placePhase(phase.id, offset + position.index + 1),
                            },
                            "separator" as const,
                            { label: `Remove from ${source.name}`, icon: <FolderOutput size={14} />, onSelect: () => c.unlinkPhase(phase) },
                            { label: "Archive phase…", icon: <Archive size={14} />, onSelect: () => c.archivePhase(phase) },
                            { label: "Delete phase…", icon: <Trash2 size={14} />, danger: true, onSelect: () => c.deletePhase(phase) },
                          ]
                        : []),
                    ]
                  : [
                      {
                        label: "Rename",
                        icon: <Pencil size={14} />,
                        onSelect: () => setRenaming(true),
                      },
                      ...(c.personal || c.teamBoard ? [] : [{ label: "Schedule…", icon: <CalendarRange size={14} />, onSelect: () => c.openSchedule(phase.id) }]),
                      ...(c.teamBoard ? [{ label: "Link to project…", icon: <FolderInput size={14} />, onSelect: () => c.linkPhase(phase) }] : []),
                      {
                        label: moveLabels.back,
                        icon: asRows ? <ArrowUp size={14} /> : <ArrowLeft size={14} />,
                        disabled: position.index === 0,
                        onSelect: () => c.placePhase(phase.id, offset + position.index - 1),
                      },
                      {
                        label: moveLabels.forward,
                        icon: asRows ? <ArrowDown size={14} /> : <ArrowRight size={14} />,
                        disabled: position.index >= position.count - 1,
                        onSelect: () => c.placePhase(phase.id, offset + position.index + 1),
                      },
                      "separator",
                      { label: "Archive phase…", icon: <Archive size={14} />, onSelect: () => c.archivePhase(phase) },
                      { label: "Delete phase…", icon: <Trash2 size={14} />, danger: true, onSelect: () => c.deletePhase(phase) },
                    ]
              }
            />
          )}
        </div>
      </header>

      {/* In columns: under the header, outside the scrolling list, so the form opens where its button
          is. In rows it opens at the left of the card strip instead (below), so it doesn't push the
          whole row down. */}
      {c.canEdit && !asRows && (
        <AddTaskCollapse open={adding}>
          <div className="border-b border-zinc-800 p-2">
            <AddTaskForm phase={phase} id={addFormId} atStart={addAtStart} onClose={closeAdding} />
          </div>
        </AddTaskCollapse>
      )}

      {/* Positioned so absolute children (screen-reader text) are clipped here, not left to stretch the canvas.
          In columns the bottom padding keeps the last card clear of the floating task dock. */}
      <div data-phase-body className={`relative flex-1 p-2 ${asRows ? "" : `min-h-0 overflow-y-auto ${empty ? "" : "pb-14"}`}`}>
        {/* The body's content at its natural height: what useUniformPhaseHeight measures. */}
        <div data-phase-content>
        {/* Under the title and scrolling with the tasks: dates, progress and dependencies. */}
        <div className={asRows ? "flex flex-wrap items-center gap-x-6 gap-y-2 px-1 pt-1 pb-1" : "space-y-2 px-1 pt-1 pb-4"}>
        {!c.personal && !c.teamBoard && dates && (
          c.canEdit ? (
            <button
              type="button"
              onClick={() => c.openSchedule(phase.id)}
              className="flex items-center gap-1 rounded text-xs text-zinc-400 tabular-nums hover:text-indigo-300"
              title={phase.startDate === null ? "Not scheduled yet" : "Open the project's schedule to set phase dates"}
            >
              <CalendarRange size={11} aria-hidden /> {dates}
            </button>
          ) : (
            <div className="text-xs text-zinc-400 tabular-nums">{dates}</div>
          )
        )}
      <div className={asRows ? "w-56 shrink-0" : undefined}>
        {/* An unscheduled phase has no bar: its tasks don't count towards the project's progress. */}
        {!unscheduled && (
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
        )}
        <div className={`${unscheduled ? "" : "mt-1 "}flex items-center justify-between gap-2 text-xs`}>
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
            <PhaseEscalationBadge level={phase.escalation} />
          </span>
        </div>
      </div>

      {!c.personal && !c.teamBoard && <PhaseDependencies phase={phase} />}
        </div>
        {/* The list's padding and the gap between cards leave room for the selected card's glow
            (up to ~14px), so the scrolling edge and the neighbouring card never clip it: 16px. In
            rows it also carries the always-visible sideways bar (`.h-scroll`) in that
            bottom padding, and takes the arrow keys as scroll while the strip itself — not a card
            inside it — has focus. The step (a card's 280 px plus the gap) is instant, so there is
            nothing for prefers-reduced-motion to damp. */}
        <ul
          ref={listRef}
          className={`flex min-h-10 rounded-lg ${
            asRows ? `h-scroll -mx-2 flex-row items-start gap-4 overflow-x-auto px-4 ${empty ? "pt-1 pb-2" : "pt-4 pb-4"}` : "flex-col gap-4 px-2 pb-2"
          } ${draggingTask && dropIndex !== null ? "bg-indigo-500/5" : ""}`}
          aria-label={`${phase.name} tasks`}
          tabIndex={asRows ? 0 : undefined}
          onKeyDown={
            asRows
              ? (e: KeyboardEvent<HTMLUListElement>) => {
                  if (e.target !== e.currentTarget) return;
                  const step = Math.min(296, e.currentTarget.clientWidth);
                  if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    e.currentTarget.scrollBy({ left: -step });
                  } else if (e.key === "ArrowRight") {
                    e.preventDefault();
                    e.currentTarget.scrollBy({ left: step });
                  }
                }
              : undefined
          }
        >
          {c.canEdit && asRows && (
            <AddTaskSideways open={adding}>
              <AddTaskForm phase={phase} id={addFormId} atStart={addAtStart} onClose={closeAdding} />
            </AddTaskSideways>
          )}
          {tasks.map((task, i) => {
            const slot = others.indexOf(task);
            return (
              <Fragment key={task.id}>
                {slot !== -1 && dropIndex === slot && <DropLine kind="task" layout={c.layout} />}
                <TaskRow task={task} index={i} count={tasks.length} blocked={phase.isBlocked} subtasks={subtasks} />
              </Fragment>
            );
          })}
          {dropIndex !== null && dropIndex >= others.length && <DropLine kind="task" layout={c.layout} />}
          {tasks.length === 0 && dropIndex === null && !(asRows && adding) && (
            <li className={`px-1 py-2 text-xs text-zinc-500 ${asRows ? "flex w-72 shrink-0 items-center" : ""}`}>
              {hidden > 0 ? "All tasks hidden by filters" : "No tasks yet"}
            </li>
          )}
        </ul>
        </div>
      </div>
    </section>
  );
}
