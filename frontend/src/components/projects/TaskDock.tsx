import type { TaskDTO } from "@powerscape/shared";
import { CalendarRange, Forward, Inbox, KanbanSquare, Pin, Trash2, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useUiStore } from "../../stores/uiStore";
import { useCanvas, type CanvasApi } from "./canvasContext";

type Target = "pin" | "backlog" | "delegate" | "mine" | "roadmap" | "eliminate";

interface TargetSpec {
  label: string;
  /** Shown under the icon while a task is dragged. */
  dragAction: string;
  icon: LucideIcon;
  title: string;
  className: string;
  /** The data attribute tests and drop zones key on; null for the generic action targets. */
  dataAttr: "board" | "roadmap" | "delete" | null;
  /** What dropping on this target does. */
  run: (c: CanvasApi, task: TaskDTO) => void;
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
    run: (c, task) => c.setPinned(task, true, { linked: true }),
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
    run: (c, task) => c.delegate(task, { linked: true }),
  },
  mine: {
    label: "My board",
    dragAction: "Move",
    icon: KanbanSquare,
    title: "My board: move the task to your personal board",
    className: "border-indigo-500/40 bg-indigo-500/10 text-indigo-300",
    dataAttr: "board",
    run: (c, task) => c.moveToBoard(task),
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
  eliminate: {
    label: "Eliminate",
    dragAction: "Delete",
    icon: Trash2,
    title: "Eliminate: delete the task after a confirmation",
    className: "border-zinc-500/40 bg-zinc-500/10 text-zinc-300",
    dataAttr: "delete",
    run: (c, task) => c.eliminate(task),
  },
};

type Entry = Target | "divider";

/** The target order per surface. The backlog has no Backlog target, and both it and the board offer Roadmap. */
const DOCK_ORDER: Record<"roadmap" | "board" | "backlog", Entry[]> = {
  roadmap: ["pin", "backlog", "delegate", "mine", "divider", "eliminate"],
  board: ["pin", "backlog", "delegate", "roadmap", "divider", "eliminate"],
  backlog: ["pin", "delegate", "mine", "roadmap", "divider", "eliminate"],
};

function orderFor(c: CanvasApi): Entry[] {
  if (c.backlog) return DOCK_ORDER.backlog;
  if (c.personal) return DOCK_ORDER.board;
  return DOCK_ORDER.roadmap;
}

/**
 * The floating dock at the bottom centre of the focus view, the board and the backlog. Its targets
 * are actions, not quadrants. The same component and config drive every surface: the CanvasApi
 * flags `personal` and `backlog` pick the target order, and each target's drop behaviour lives in
 * one place (`TARGETS`). A drop applies to both sections of a linked sub-tasks card; the card menu
 * is the keyboard route. While the `g` chord's go-to hint is up (`uiStore.goMode`) the dock slides
 * off screen to make room for it, and slides back once the hint is gone.
 */
export function TaskDock() {
  const c = useCanvas();
  const goMode = useUiStore((s) => s.goMode);
  const [over, setOver] = useState<Target | null>(null);
  const dragging = c.drag?.kind === "task" && c.canEdit;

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
        className={`pointer-events-auto flex max-w-full items-stretch gap-1.5 rounded-2xl border border-zinc-700 bg-zinc-900/95 p-1.5 backdrop-blur transition-all duration-200 motion-reduce:transition-none ${
          dragging ? "-translate-y-2 scale-[1.04] shadow-2xl shadow-black/60" : "shadow-lg shadow-black/40"
        }`}
      >
        {orderFor(c).map((entry) => {
          if (entry === "divider") {
            return <div key="divider" role="separator" aria-orientation="vertical" className="mx-0.5 w-px self-stretch bg-zinc-700" />;
          }
          const spec = TARGETS[entry];
          const attr =
            spec.dataAttr === "board"
              ? { "data-board-target": true }
              : spec.dataAttr === "roadmap"
                ? { "data-roadmap-target": true }
                : spec.dataAttr === "delete"
                  ? { "data-delete-target": true }
                  : { "data-action-target": entry };
          return (
            <div
              key={entry}
              {...attr}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (over !== entry) setOver(entry);
                if (c.drop) c.setDrop(null);
              }}
              onDragLeave={() => setOver((o) => (o === entry ? null : o))}
              onDrop={(e) => {
                if (c.drag?.kind !== "task") return;
                e.preventDefault();
                const task = c.findTask(c.drag.taskId);
                setOver(null);
                c.endDrag();
                if (task) spec.run(c, task);
              }}
              title={spec.title}
              className={`flex flex-col items-center justify-center rounded-xl border text-xs font-medium transition-all duration-200 motion-reduce:transition-none ${spec.className} ${
                dragging ? "min-w-24 border-dashed px-4 py-3 max-sm:min-w-14 max-sm:px-2" : "px-3 py-1.5"
              } ${over === entry ? "scale-105 ring-2 ring-current" : ""}`}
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
            </div>
          );
        })}
      </div>
    </div>
  );
}
