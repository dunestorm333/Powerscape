import type { TaskDTO } from "@powerscape/shared";
import { Archive, CalendarRange, Forward, Inbox, KanbanSquare, LayoutDashboard, Pin, Trash2, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { barSpring, crossFade } from "../../lib/animations";
import { useUiStore } from "../../stores/uiStore";
import { useCanvas, type CanvasApi } from "./canvasContext";

type Target = "pin" | "backlog" | "delegate" | "mine" | "team" | "roadmap" | "archive" | "eliminate";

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

/** Every possible dock target, defined once. The per-view order is `DOCK_ORDER` below. */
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

type Entry = Target | "divider";

/** The target order per surface. The backlog has no Backlog target, and both it and the board offer Roadmap. */
const DOCK_ORDER: Record<"roadmap" | "board" | "backlog" | "team", Entry[]> = {
  roadmap: ["pin", "backlog", "delegate", "mine", "team", "divider", "archive"],
  board: ["pin", "backlog", "delegate", "team", "roadmap", "divider", "archive"],
  backlog: ["pin", "delegate", "mine", "team", "roadmap", "divider", "archive"],
  team: ["pin", "backlog", "delegate", "mine", "roadmap", "divider", "archive"],
};

/** The last target is Archive; holding Alt/Option swaps it for Eliminate. */
function orderFor(c: CanvasApi, alt: boolean): Entry[] {
  const order = c.backlog ? DOCK_ORDER.backlog : c.personal ? DOCK_ORDER.board : c.teamBoard ? DOCK_ORDER.team : DOCK_ORDER.roadmap;
  return alt ? order.map((e) => (e === "archive" ? "eliminate" : e)) : order;
}

/** Whether Alt/Option is currently held down. */
function useAltKey(): [boolean, (v: boolean) => void] {
  const [alt, setAlt] = useState(false);
  useEffect(() => {
    // Browsers send no key events during a native drag, but every dragover carries the modifier state.
    const sync = (e: KeyboardEvent | DragEvent) => setAlt(e.altKey);
    const off = () => setAlt(false);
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
  }, []);
  return [alt, setAlt];
}

/**
 * The floating dock at the bottom centre of the focus view, the board and the backlog. Its targets
 * are actions, not quadrants. The same component and config drive every surface: the CanvasApi
 * flags `personal` and `backlog` pick the target order, and each target's drop behaviour lives in
 * one place (`TARGETS`). The card menu is the keyboard route. While the `g` chord's go-to hint is up (`uiStore.goMode`) the dock slides
 * off screen to make room for it, and slides back once the hint is gone.
 */
export function TaskDock() {
  const c = useCanvas();
  const goMode = useUiStore((s) => s.goMode);
  const [over, setOver] = useState<Target | null>(null);
  const [alt, setAlt] = useAltKey();
  const reduce = useReducedMotion();
  const subtask = c.drag?.kind === "subtask";
  const dragging = (c.drag?.kind === "task" || subtask) && c.canEdit;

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
        className={`dock-palette pointer-events-auto flex max-w-full items-stretch gap-1.5 rounded-2xl border border-zinc-700 bg-zinc-900/95 p-1.5 backdrop-blur transition-all duration-200 motion-reduce:transition-none ${
          dragging ? "-translate-y-2 scale-[1.04] shadow-2xl shadow-black/60" : "shadow-lg shadow-black/40"
        }`}
      >
        {orderFor(c, alt).map((entry) => {
          if (entry === "divider") {
            return <div key="divider" role="separator" aria-orientation="vertical" className="mx-0.5 w-px self-stretch bg-zinc-700" />;
          }
          const spec = TARGETS[entry];
          // A sub-task drag dims the targets that don't apply to a sub-task, and they refuse the drop.
          const refuses = subtask && !(spec.takesSubtask?.(c) ?? false);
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
              layout={!reduce}
              transition={barSpring}
              {...attr}
              aria-disabled={refuses || undefined}
              onDragOver={(e) => {
                if (!dragging) return;
                // Alt/Option still has to be tracked here, so the Archive slot can turn into Eliminate.
                if (e.altKey !== alt) setAlt(e.altKey);
                if (refuses) return;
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
              title={refuses ? `${spec.label}: not for sub-tasks` : spec.title}
              className={`flex flex-col items-center justify-center rounded-xl border text-xs font-medium transition-all duration-200 motion-reduce:transition-none ${spec.className} ${
                dragging ? "min-w-24 border-dashed px-4 py-3 max-sm:min-w-14 max-sm:px-2" : "px-3 py-1.5"
              } ${over === entry ? "scale-105 ring-2 ring-current" : ""} ${refuses ? "opacity-35" : ""}`}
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
        })}
      </div>
    </div>
  );
}
