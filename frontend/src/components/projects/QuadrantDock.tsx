import { QUADRANT_LABELS, QUADRANTS, type Quadrant, type TaskDTO } from "@powerscape/shared";
import { useCallback, useState } from "react";
import { quadrantCounts } from "../../lib/phaseCanvas";
import { useCanvas } from "./canvasContext";
import { QUADRANT_STYLE } from "./TaskBadges";
import { TaskBurn } from "./TaskBurn";

/**
 * The project's open tasks per Eisenhower quadrant. While a task is being dragged the four
 * become drop targets: dropping reclassifies it (§2.6; Delegate then offers reassignment).
 * The keyboard route is the task's menu (Reclassify).
 */
export function QuadrantDock({ tasks }: { tasks: TaskDTO[] }) {
  const c = useCanvas();
  const [over, setOver] = useState<Quadrant | null>(null);
  const [burn, setBurn] = useState<{ task: TaskDTO; row: HTMLElement; card: DOMRect; chipEl: Element } | null>(null);
  const burned = useCallback(() => {
    if (burn) c.deleteTask(burn.task, { confirmed: true, onFailed: () => (burn.row.style.visibility = "") });
    setBurn(null);
  }, [burn, c]);
  const counts = quadrantCounts(tasks);
  const dragging = c.drag?.kind === "task" && c.canEdit;

  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Open tasks by quadrant">
      {dragging && <span className="mr-1 text-xs font-medium text-zinc-300">Drop to reclassify:</span>}
      {QUADRANTS.map((q) => {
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
              // Eliminating a task sets it alight, from where its card sits.
              const row = document.querySelector<HTMLElement>(`[data-task-row="${c.drag.taskId}"]`);
              if (q === "eliminate" && task && row) {
                // The row stands in the fire's place, hidden until the task is deleted.
                setBurn({ task, row, card: row.getBoundingClientRect(), chipEl: e.currentTarget });
                row.style.visibility = "hidden";
                setOver(null);
                c.endDrag();
                return;
              }
              setOver(null);
              c.endDrag();
              if (task) c.reclassify(task, q);
            }}
            title={`${QUADRANT_LABELS[q]}: ${counts[q]} open`}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-all ${style.target} ${
              dragging ? "border-dashed py-2" : ""
            } ${over === q ? "scale-105 ring-2 ring-current" : ""}`}
          >
            <Icon size={13} aria-hidden />
            {style.short}
            <span className="tabular-nums opacity-80">{counts[q]}</span>
          </div>
        );
      })}
      {burn && <TaskBurn card={burn.card} chipEl={burn.chipEl} onDone={burned} />}
    </div>
  );
}
