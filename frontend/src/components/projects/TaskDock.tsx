import type { TaskDTO } from "@powerscape/shared";
import { useQuery } from "@tanstack/react-query";
import { Archive, ArrowRight, CalendarRange, Forward, Inbox, KanbanSquare, LayoutDashboard, Pin, Trash2, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { endpoints } from "../../api/endpoints";
import { barSpring, crossFade } from "../../lib/animations";
import { moveLosses, type DockDestination, type DockSource, type DockTarget } from "../../lib/dockLosses";
import { meQuery } from "../../queries/useAuth";
import { tagListKey, useTags } from "../../queries/useTags";
import { useUiStore } from "../../stores/uiStore";
import { useCanvas, type CanvasApi } from "./canvasContext";
import { DockPicker, LossPopup, usePickerMoves, type PickerTarget } from "./DockPopovers";

type Target = DockTarget;

interface TargetSpec {
  label: string;
  /** Shown under the icon while a task is dragged. */
  dragAction: string;
  icon: LucideIcon;
  title: string;
  className: string;
  /** The data attribute tests and drop zones key on; null for the generic action targets. */
  dataAttr: "board" | "roadmap" | "archive" | "delete" | null;
  /** What dropping on this target does. */
  run: (c: CanvasApi, task: TaskDTO) => void;
  /** Whether a dragged sub-task can be dropped here: only the actions its own menu offers. */
  takesSubtask?: (c: CanvasApi) => boolean;
}

/** Every dock target, defined once, in the order the dock shows them on every view. */
const TARGETS: Record<Target, TargetSpec> = {
  pin: {
    label: "Pin",
    dragAction: "Pin",
    icon: Pin,
    title: "Pin: take the task over and pin it for you",
    className: "border-rose-500/40 bg-rose-500/10 text-rose-300",
    dataAttr: null,
    // A completed task can't be pinned.
    run: (c, task) => {
      if (task.status !== "done") c.setPinned(task, true);
    },
    takesSubtask: () => true,
  },
  backlog: {
    label: "Backlog",
    dragAction: "Backlog",
    icon: Inbox,
    title: "Backlog: move the task to the workspace's shared backlog",
    className: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    dataAttr: null,
    run: (c, task) => {
      // A task already in the shared backlog has nowhere to go.
      if (!task.isBacklog) c.moveToBacklog(task);
    },
  },
  delegate: {
    label: "Delegate",
    dragAction: "Reassign",
    icon: Forward,
    title: "Delegate: hand the task to someone else",
    className: "border-sky-500/40 bg-sky-500/10 text-sky-300",
    dataAttr: null,
    run: (c, task) => c.delegate(task),
  },
  mine: {
    label: "My board",
    dragAction: "Move",
    icon: KanbanSquare,
    title: "My board: move the task to your personal board",
    className: "border-indigo-500/40 bg-indigo-500/10 text-indigo-300",
    dataAttr: "board",
    run: (c, task) => c.moveToBoard(task),
    // A sub-task's menu offers My board on the roadmap and the Team board.
    takesSubtask: (c) => !c.personal && !c.backlog,
  },
  team: {
    label: "Team board",
    dragAction: "Move",
    icon: LayoutDashboard,
    title: "Team board: move the task to the workspace's shared Team board",
    className: "border-violet-500/40 bg-violet-500/10 text-violet-300",
    dataAttr: null,
    run: (c, task) => c.moveToTeamBoard(task),
  },
  roadmap: {
    label: "Roadmap",
    dragAction: "Move",
    icon: CalendarRange,
    title: "Roadmap: pick a project and phase to move the task into",
    className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    dataAttr: "roadmap",
    run: (c, task) => c.moveToRoadmap(task),
  },
  archive: {
    label: "Archive",
    dragAction: "Archive",
    icon: Archive,
    title: "Archive: move the task off the board (hold Alt/Option to eliminate instead)",
    className: "border-zinc-500/40 bg-zinc-500/10 text-zinc-300",
    dataAttr: "archive",
    // Only top-level tasks can be archived.
    run: (c, task) => {
      if (task.parentId === null) c.archive(task);
    },
  },
  eliminate: {
    label: "Eliminate",
    dragAction: "Delete",
    icon: Trash2,
    title: "Eliminate: delete the task right away (with an Undo)",
    className: "border-transparent bg-rose-600/90 text-white",
    dataAttr: "delete",
    // Reaching this target takes Alt/Option, so it skips the confirmation (the Undo toast remains).
    run: (c, task) => c.eliminate(task, { confirm: false }),
    takesSubtask: () => true,
  },
};

/**
 * The same targets on every view, so each one keeps its place whichever view is open: the task
 * actions, then the boards a task can move to (always shown as one group, never folded away), then
 * Archive, which holding Alt/Option swaps for Eliminate.
 */
const ACTIONS: readonly Target[] = ["pin", "delegate"];
const MOVE_TARGETS: readonly Target[] = ["backlog", "mine", "team", "roadmap"];

/** The target for the view that is open: it is shown greyed out, since a task is already there. */
function currentView(c: CanvasApi): Target {
  return c.backlog ? "backlog" : c.personal ? "mine" : c.teamBoard ? "team" : "roadmap";
}

/** Whether a modifier (Alt/Option or Shift) is currently held down. */
function useHeldKey(key: "altKey" | "shiftKey"): [boolean, (v: boolean) => void] {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    // Browsers send no key events during a native drag, but every dragover carries the modifier state.
    const sync = (e: KeyboardEvent | DragEvent) => setHeld(e[key]);
    const off = () => setHeld(false);
    window.addEventListener("keydown", sync);
    window.addEventListener("keyup", sync);
    window.addEventListener("blur", off);
    window.addEventListener("dragover", sync, true);
    return () => {
      window.removeEventListener("dragover", sync, true);
      window.removeEventListener("keydown", sync);
      window.removeEventListener("keyup", sync);
      window.removeEventListener("blur", off);
    };
  }, [key]);
  return [held, setHeld];
}

/** The targets that pop out a picker of destinations (Shift, or holding the card over them on touch screens). */
const PICKERS: readonly Target[] = ["mine", "team", "roadmap"];
const isPicker = (t: Target | null): t is PickerTarget => t !== null && PICKERS.includes(t);
/** How long a card is held over a picker target before its picker opens without Shift (touch screens). */
export const PICKER_HOLD_MS = 600;

/** Whether this is a touch screen with no mouse: there is no Shift there, so holding opens a picker instead. */
function touchOnly(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(hover: none) and (pointer: coarse)").matches;
}
/** How far from a dock button (in px) a dragged card shows what dropping there would change. */
const NEAR_PX = 56;

/** The view the dock is on, as the loss rules name it. */
function sourceOf(c: CanvasApi): DockSource {
  return c.backlog ? "backlog" : c.personal ? "mine" : c.teamBoard ? "team" : "roadmap";
}

/** Everything the loss rules need about the view and the signed-in user, for the card being dragged. */
function useLossesFor(c: CanvasApi, task: TaskDTO | undefined, dragging: boolean) {
  const me = useQuery(meQuery).data;
  const sourceTags = useTags().data;
  // Moves between My board and a workspace swap tags into the other list, so that one is loaded too.
  const other = c.personal ? "workspace" : "personal";
  const otherTags = useQuery({
    queryKey: tagListKey(other),
    queryFn: other === "personal" ? endpoints.personalTags : endpoints.tags,
    staleTime: 60_000,
    enabled: dragging,
  }).data;
  return useCallback(
    (to: DockDestination): string[] => {
      if (!task) return [];
      const names = new Map((sourceTags ?? []).map((t) => [t.id, t.name]));
      const crossing = typeof to === "string" && (to === "mine") !== c.personal;
      const targetList = typeof to === "object" || crossing ? otherTags : sourceTags;
      return moveLosses(to, task, {
        source: sourceOf(c),
        meId: me?.id ?? null,
        ownerName: c.ownerName,
        tasks: c.tasks,
        phaseName: (id) => c.phases.find((p) => p.id === id)?.name,
        tagName: (id) => names.get(id),
        targetTagNames: targetList ? new Set(targetList.map((t) => t.name.toLowerCase())) : undefined,
      });
    },
    [c, task, me, sourceTags, otherTags],
  );
}

/**
 * The floating dock at the bottom centre of the focus view, the board and the backlog. Its targets
 * are actions, not quadrants. Every surface shows the same targets in the same order, with the
 * boards a task can move to in one group; the one for the view that is open (picked from the
 * CanvasApi flags) is greyed out and takes no drop. Each target's drop behaviour lives in one place
 * (`TARGETS`). The card menu is the keyboard route.
 * A card dragged close to a target shows a note listing everything that drop would change on it.
 * Holding Shift over My board, Team board or Roadmap (or holding the card there a moment, for
 * touch screens) pops out a picker of destinations: a board's columns, or the roadmap's projects,
 * phases and tasks, where dropping on a task nests the card as its sub-task.
 * While the `g` chord's go-to hint is up (`uiStore.goMode`) the dock slides off screen
 * to make room for it, and slides back once the hint is gone.
 */
export function TaskDock() {
  const c = useCanvas();
  const goMode = useUiStore((s) => s.goMode);
  const [over, setOver] = useState<Target | null>(null);
  const [alt, setAlt] = useHeldKey("altKey");
  const [shift, setShift] = useHeldKey("shiftKey");
  const reduce = useReducedMotion();
  const subtask = c.drag?.kind === "subtask";
  const dragging = (c.drag?.kind === "task" || subtask) && c.canEdit;
  const here = currentView(c);
  const moveLabelId = useId();
  const draggedId = c.drag?.kind === "task" || c.drag?.kind === "subtask" ? c.drag.taskId : null;
  const task = dragging && draggedId !== null ? c.findTask(draggedId) : undefined;
  const lossesFor = useLossesFor(c, task, dragging);
  const moves = usePickerMoves();

  // The open view's own target is greyed out (the task is already there), and a sub-task drag
  // dims the targets that don't apply to a sub-task; both refuse the drop.
  const refusesFor = (entry: Target) => entry === here || (subtask && !(TARGETS[entry].takesSubtask?.(c) ?? false));
  const refusesRef = useRef(refusesFor);
  refusesRef.current = refusesFor;

  // Each target's element, for the loss note's proximity and to anchor the popovers.
  const els = useRef(new Map<Target, HTMLElement>());
  // The target the dragged card is close to (or over): its loss note shows.
  const [near, setNear] = useState<Target | null>(null);
  // The target whose picker of destinations is open.
  const [picker, setPicker] = useState<PickerTarget | null>(null);
  const pickerEl = useRef<HTMLDivElement | null>(null);
  const pickerRef = useRef(picker);
  pickerRef.current = picker;
  const openPicker = useCallback((t: Target | null) => {
    if (isPicker(t) && !refusesRef.current(t) && pickerRef.current !== t) setPicker(t);
  }, []);

  // A drag ending (dropped anywhere, or cancelled) closes everything it opened.
  useEffect(() => {
    if (dragging) return;
    setOver(null);
    setNear(null);
    setPicker(null);
  }, [dragging]);

  // While dragging, follow the pointer: the nearest target within reach shows its loss note,
  // Shift over or next to a board target opens its picker, and leaving an open picker closes it.
  useEffect(() => {
    if (!dragging) return;
    let closing: number | undefined;
    const onMove = (e: DragEvent) => {
      let best: Target | null = null;
      let bestDistance = NEAR_PX;
      for (const [t, el] of els.current) {
        const r = el.isConnected ? el.getBoundingClientRect() : null;
        if (!r || (r.width === 0 && r.height === 0)) continue;
        const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
        const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
        const d = Math.hypot(dx, dy);
        if (d <= bestDistance) {
          best = t;
          bestDistance = d;
        }
      }
      setNear(best);
      if (e.shiftKey) openPicker(best);
      const open = pickerRef.current;
      if (open) {
        const node = e.target instanceof Node ? e.target : null;
        // Next to its button counts as inside, so Shift held there doesn't close and reopen it.
        const inside = best === open || (node !== null && (pickerEl.current?.contains(node) || els.current.get(open)?.contains(node)));
        if (inside) {
          window.clearTimeout(closing);
          closing = undefined;
        } else if (closing === undefined) {
          closing = window.setTimeout(() => {
            closing = undefined;
            setPicker(null);
          }, 400);
        }
      }
    };
    window.addEventListener("dragover", onMove, true);
    return () => {
      window.removeEventListener("dragover", onMove, true);
      window.clearTimeout(closing);
    };
  }, [dragging, openPicker]);

  // On a touch screen, which has no Shift, holding the card over a board target opens its picker.
  // On desktop only Shift does, so a slow drop onto the button never pops one open.
  useEffect(() => {
    if (!dragging || !isPicker(over) || !touchOnly()) return;
    const hold = window.setTimeout(() => openPicker(over), PICKER_HOLD_MS);
    return () => window.clearTimeout(hold);
  }, [dragging, over, openPicker]);

  // Shift pressed while already over a board target (key events arrive outside a native drag).
  useEffect(() => {
    if (dragging && shift) openPicker(over);
  }, [dragging, shift, over, openPicker]);

  const noted = picker ? null : (over ?? near);
  const showNote = dragging && task !== undefined && noted !== null && !refusesFor(noted);

  // One drop target; `grouped` ones sit inside the board group, so their corners step in to match it.
  const renderTarget = (entry: Target, grouped = false) => {
    const spec = TARGETS[entry];
    const current = entry === here;
    const refuses = refusesFor(entry);
    const attr =
      spec.dataAttr === "board"
        ? { "data-board-target": true }
        : spec.dataAttr === "roadmap"
          ? { "data-roadmap-target": true }
          : spec.dataAttr === "delete"
            ? { "data-delete-target": true }
            : spec.dataAttr === "archive"
              ? { "data-archive-target": true }
              : { "data-action-target": entry };
    return (
      <motion.div
        // Archive and Eliminate share one slot, so it keeps its element and the colours transition.
        key={entry === "eliminate" ? "archive" : entry}
        ref={(el: HTMLDivElement | null) => {
          if (el) {
            // Archive and Eliminate share one element: it answers to whichever is shown.
            for (const [t, other] of els.current) if (other === el && t !== entry) els.current.delete(t);
            els.current.set(entry, el);
          } else if (!els.current.get(entry)?.isConnected) {
            els.current.delete(entry);
          }
        }}
        layout={!reduce}
        transition={barSpring}
        {...attr}
        aria-disabled={refuses || undefined}
        onDragOver={(e) => {
          if (!dragging) return;
          // Alt/Option still has to be tracked here, so the Archive slot can turn into Eliminate.
          if (e.altKey !== alt) setAlt(e.altKey);
          if (e.shiftKey !== shift) setShift(e.shiftKey);
          if (refuses) return;
          if (e.shiftKey) openPicker(entry);
          e.preventDefault();
          // macOS narrows a drag to "copy" while Option is held, so a "move" drop would be refused.
          e.dataTransfer.dropEffect = e.altKey ? "copy" : "move";
          if (over !== entry) setOver(entry);
          if (c.drop) c.setDrop(null);
        }}
        onDragLeave={() => setOver((o) => (o === entry ? null : o))}
        onDrop={(e) => {
          if ((c.drag?.kind !== "task" && c.drag?.kind !== "subtask") || refuses) return;
          e.preventDefault();
          const task = c.findTask(c.drag.taskId);
          setOver(null);
          c.endDrag();
          if (task) spec.run(c, task);
        }}
        aria-current={current ? "page" : undefined}
        title={current ? `${spec.label}: you are here` : refuses ? `${spec.label}: not for sub-tasks` : spec.title}
        className={`flex flex-col items-center justify-center ${grouped ? "rounded-lg" : "rounded-xl"} border text-xs font-medium transition-all duration-200 motion-reduce:transition-none ${
          current ? "border-zinc-700 bg-zinc-800/40 text-zinc-500" : spec.className
        } ${
          dragging ? "min-w-24 border-dashed px-4 py-3 max-sm:min-w-14 max-sm:px-2" : "px-3 py-1.5"
        } ${over === entry ? "scale-105 ring-2 ring-current" : ""} ${refuses && !current ? "opacity-35" : ""}`}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={entry}
            className="flex flex-col items-center"
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
            transition={crossFade}
          >
            <span className="inline-flex items-center gap-1.5">
              <spec.icon size={dragging ? 16 : 13} aria-hidden />
              <span className="max-sm:sr-only">{spec.label}</span>
            </span>
            {dragging && (
              <span className="mt-0.5 text-[11px] font-semibold tracking-wide uppercase opacity-90 max-sm:hidden">
                {spec.dragAction}
              </span>
            )}
          </motion.span>
        </AnimatePresence>
      </motion.div>
    );
  };

  return (
    <div
      aria-hidden={goMode || undefined}
      className={`pointer-events-none absolute inset-x-0 bottom-4 z-[15] flex justify-center px-3 transition-transform duration-300 ease-out motion-reduce:transition-none ${
        goMode ? "translate-y-[calc(100%+1.5rem)] delay-0" : "delay-150"
      }`}
    >
      <div
        role="group"
        aria-label="Task actions"
        data-drag-shrink=""
        className={`dock-palette pointer-events-auto flex max-w-full items-stretch gap-1.5 rounded-2xl border border-zinc-700 bg-zinc-900/95 p-1.5 backdrop-blur transition-all duration-200 motion-reduce:transition-none ${
          dragging ? "-translate-y-2 scale-[1.04] shadow-2xl shadow-black/60" : "shadow-lg shadow-black/40"
        }`}
      >
        {ACTIONS.map((t) => renderTarget(t))}
        <div
          role="group"
          aria-labelledby={moveLabelId}
          className="flex items-stretch gap-1 rounded-xl border border-zinc-700/80 bg-zinc-950/50 p-1"
        >
          {/* The label stands to the left: MOVE in stacked letters with an arrow pointing at the
              targets, so it is narrow and no taller than they are. */}
          <span
            id={moveLabelId}
            aria-label="Move to"
            className="flex items-center gap-0.5 pr-0.5 pl-1 text-[8px] leading-[8px] font-semibold text-zinc-500"
          >
            <span aria-hidden className="flex flex-col items-center">
              {[..."MOVE"].map((letter, i) => (
                <span key={i}>{letter}</span>
              ))}
            </span>
            <ArrowRight size={10} aria-hidden />
          </span>
          {MOVE_TARGETS.map((t) => renderTarget(t, true))}
        </div>
        <div role="separator" aria-orientation="vertical" className="mx-0.5 w-px self-stretch bg-zinc-700" />
        {renderTarget(alt ? "eliminate" : "archive")}
      </div>
      <AnimatePresence>
        {showNote && (
          <LossPopup
            key={`note-${noted}`}
            anchor={els.current.get(noted) ?? null}
            label={`${TARGETS[noted].label}: what changes`}
            lines={lossesFor(noted)}
          />
        )}
        {dragging && task && picker && (
          <DockPicker
            key={`picker-${picker}`}
            ref={pickerEl}
            target={picker}
            anchor={els.current.get(picker) ?? null}
            task={task}
            tasks={c.tasks}
            lossesFor={lossesFor}
            moves={moves}
            onPicked={() => {
              setPicker(null);
              c.endDrag();
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
