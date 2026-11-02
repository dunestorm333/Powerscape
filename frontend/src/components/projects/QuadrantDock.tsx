import { QUADRANT_ACTIONS, QUADRANT_LABELS, QUADRANTS, type Quadrant, type TaskDTO } from "@powerscape/shared";
import { CalendarRange, KanbanSquare, Trash2 } from "lucide-react";
import { useState } from "react";
import { quadrantCounts } from "../../lib/phaseCanvas";
import { useCanvas } from "./canvasContext";
import { QUADRANT_STYLE } from "./TaskBadges";

/** Left to right: Pick Up, Backlog, Delegate, My board (Roadmap on the personal board), a divider, then Delete Task (the destructive one) last. */
const DOCK_ORDER = [...QUADRANTS.filter((q) => q !== "eliminate"), "board", "divider", "delete"] as const;

/**
 * The project's open tasks per Eisenhower quadrant, as a bar floating at the bottom centre of
 * the focus view (it stays put while the canvas scrolls). While a task is dragged the bar lifts
 * and each quadrant becomes a larger drop target showing its action: Pick Up takes the task over and pins it, Backlog
 * files it, Delegate asks who takes it over, Delete Task deletes it (after a confirmation, with an Undo toast). The keyboard route is the
 * task's menu (Reclassify, which applies to that task only; a drop applies to both sections of a linked sub-tasks card). A fifth target, My board, takes the task off the roadmap onto the
 * user's personal board after a confirmation (the menu's "Move to my board…" is the keyboard route); on the personal board the fifth target is Roadmap, which opens the project and phase picker (the menu's "Move to roadmap…"). It sits above the canvas but below the task sheet, menus and dialogs.
 */
export function QuadrantDock({ tasks }: { tasks: TaskDTO[] }) {
  const c = useCanvas();
  const [over, setOver] = useState<Quadrant | "board" | "delete" | null>(null);
  const counts = quadrantCounts(tasks);
  const dragging = c.drag?.kind === "task" && c.canEdit;

  // The fifth target: My board on the roadmap, Roadmap on the personal board (a project and phase picker).
  const move = c.personal
    ? { label: "Roadmap", Icon: CalendarRange, title: "Roadmap: pick a project and phase to move the task into", attr: { "data-roadmap-target": true }, run: c.moveToRoadmap }
    : { label: "My board", Icon: KanbanSquare, title: "My board: move the task to your personal board", attr: { "data-board-target": true }, run: c.moveToBoard };
  const boardTarget = (
    <div
      key="board"
      {...move.attr}
      onDragOver={(e) => {
        if (!dragging) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (over !== "board") setOver("board");
        if (c.drop) c.setDrop(null);
      }}
      onDragLeave={() => setOver((o) => (o === "board" ? null : o))}
      onDrop={(e) => {
        if (c.drag?.kind !== "task") return;
        e.preventDefault();
        const task = c.findTask(c.drag.taskId);
        setOver(null);
        c.endDrag();
        if (task && !(c.personal && task.parentId !== null)) move.run(task);
      }}
      title={move.title}
      className={`flex flex-col items-center justify-center rounded-xl border border-indigo-500/40 bg-indigo-500/10 text-xs font-medium text-indigo-300 transition-all duration-200 motion-reduce:transition-none ${
        dragging ? "min-w-24 border-dashed px-4 py-3 max-sm:min-w-14 max-sm:px-2" : "px-3 py-1.5"
      } ${over === "board" ? "scale-105 ring-2 ring-current" : ""}`}
    >
      <span className="inline-flex items-center gap-1.5">
        <move.Icon size={dragging ? 16 : 13} aria-hidden />
        <span className="max-sm:sr-only">{move.label}</span>
      </span>
      {dragging && <span className="mt-0.5 text-[11px] font-semibold tracking-wide uppercase opacity-90 max-sm:hidden">Move</span>}
    </div>
  );

  const deleteTarget = (
    <div
      key="delete"
      data-delete-target
      onDragOver={(e) => {
        if (!dragging) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (over !== "delete") setOver("delete");
        if (c.drop) c.setDrop(null);
      }}
      onDragLeave={() => setOver((o) => (o === "delete" ? null : o))}
      onDrop={(e) => {
        if (c.drag?.kind !== "task") return;
        e.preventDefault();
        const task = c.findTask(c.drag.taskId);
        setOver(null);
        c.endDrag();
        if (task) c.deleteTask(task);
      }}
      title="Delete Task: drop a task here to delete it"
      className={`flex flex-col items-center justify-center rounded-xl border border-zinc-500/40 bg-zinc-500/10 text-xs font-medium text-zinc-300 transition-all duration-200 motion-reduce:transition-none ${
        dragging ? "min-w-24 border-dashed px-4 py-3 max-sm:min-w-14 max-sm:px-2" : "px-3 py-1.5"
      } ${over === "delete" ? "scale-105 ring-2 ring-current" : ""}`}
    >
      <span className="inline-flex items-center gap-1.5">
        <Trash2 size={dragging ? 16 : 13} aria-hidden />
        <span className="max-sm:sr-only">Delete Task</span>
      </span>
      {dragging && <span className="mt-0.5 text-[11px] font-semibold tracking-wide uppercase opacity-90 max-sm:hidden">Delete</span>}
    </div>
  );

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-[15] flex justify-center px-3">
      <div
        role="group"
        aria-label="Open tasks by quadrant"
        className={`pointer-events-auto flex max-w-full items-stretch gap-1.5 rounded-2xl border border-zinc-700 bg-zinc-900/95 p-1.5 backdrop-blur transition-all duration-200 motion-reduce:transition-none ${
          dragging ? "-translate-y-2 scale-[1.04] shadow-2xl shadow-black/60" : "shadow-lg shadow-black/40"
        }`}
      >
        {DOCK_ORDER.map((entry) => {
          if (entry === "board") return boardTarget;
          if (entry === "delete") return deleteTarget;
          if (entry === "divider") return <div key="divider" role="separator" aria-orientation="vertical" className="mx-0.5 w-px self-stretch bg-zinc-700" />;
          const q = entry;
          const style = QUADRANT_STYLE[q];
          const Icon = style.icon;
          return (
            <div
              key={q}
              data-quadrant-target={q}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (over !== q) setOver(q);
                if (c.drop) c.setDrop(null);
              }}
              onDragLeave={() => setOver((o) => (o === q ? null : o))}
              onDrop={(e) => {
                if (c.drag?.kind !== "task") return;
                e.preventDefault();
                const task = c.findTask(c.drag.taskId);
                setOver(null);
                c.endDrag();
                // A card dropped on a target applies it to both sections of a linked sub-tasks card.
                if (task) c.reclassify(task, q, { linked: true });
              }}
              title={`${QUADRANT_LABELS[q]}: ${counts[q]} open`}
              className={`flex flex-col items-center justify-center rounded-xl border text-xs font-medium transition-all duration-200 motion-reduce:transition-none ${style.target} ${
                dragging ? "min-w-24 border-dashed px-4 py-3 max-sm:min-w-14 max-sm:px-2" : "px-3 py-1.5"
              } ${over === q ? "scale-105 ring-2 ring-current" : ""}`}
            >
              <span className="inline-flex items-center gap-1.5">
                <Icon size={dragging ? 16 : 13} aria-hidden />
                <span className="max-sm:sr-only">{style.short}</span>
                <span className="tabular-nums opacity-80">{counts[q]}</span>
              </span>
              {dragging && <span className="mt-0.5 text-[11px] font-semibold tracking-wide uppercase opacity-90 max-sm:hidden">{QUADRANT_ACTIONS[q]}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
