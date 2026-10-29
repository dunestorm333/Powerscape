import { QUADRANT_LABELS, QUADRANTS, type TaskDTO } from "@powerscape/shared";
import { ArrowDown, ArrowRight, ArrowUp, Check, Ellipsis, GripVertical, Pencil, Trash2 } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { shortDate } from "../../lib/timelineScale";
import { Menu, type MenuEntry } from "../shared/Menu";
import { TASK_DRAG_TYPE, useCanvas } from "./canvasContext";
import { QUADRANT_STYLE, QuadrantBadge, SlaBadge } from "./TaskBadges";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")).toUpperCase() || "?";
}

export function Avatar({ name }: { name: string }) {
  return (
    <span
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-zinc-700 text-[9px] font-semibold text-zinc-100"
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}

/** One checklist item in a phase: tick, title, badges, owner, dates and an actions menu. */
export function TaskRow({ task, index, count, blocked }: { task: TaskDTO; index: number; count: number; blocked: boolean }) {
  const c = useCanvas();
  const reduced = useReducedMotion() ?? false;
  const done = task.status === "done";
  const owner = c.ownerName(task.ownerId);
  const dragging = c.drag?.kind === "task" && c.drag.taskId === task.id;
  const otherPhases = c.phases.filter((p) => p.id !== task.phaseId);

  const items: MenuEntry[] = [
    { label: "Open…", icon: <Pencil size={14} />, onSelect: () => c.openTask(task) },
    { heading: "Reclassify" },
    ...QUADRANTS.map((q) => {
      const Icon = QUADRANT_STYLE[q].icon;
      return {
        label: q === task.quadrant ? `${QUADRANT_LABELS[q]} (current)` : QUADRANT_LABELS[q],
        icon: <Icon size={14} />,
        disabled: q === task.quadrant,
        onSelect: () => c.reclassify(task, q),
      };
    }),
    { heading: "Move" },
    { label: "Move up", icon: <ArrowUp size={14} />, disabled: index === 0, onSelect: () => c.moveTask(task, task.phaseId, index - 1) },
    {
      label: "Move down",
      icon: <ArrowDown size={14} />,
      disabled: index >= count - 1,
      onSelect: () => c.moveTask(task, task.phaseId, index + 1),
    },
    ...otherPhases.map((p) => ({
      label: `To ${p.name}`,
      icon: <ArrowRight size={14} />,
      onSelect: () => c.moveTask(task, p.id, Number.MAX_SAFE_INTEGER),
    })),
    "separator",
    { label: "Delete task", icon: <Trash2 size={14} />, danger: true, onSelect: () => c.deleteTask(task) },
  ];

  return (
    <li
      data-task-row={task.id}
      draggable={c.canEdit}
      onDragStart={(e) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData(TASK_DRAG_TYPE, String(task.id));
        e.dataTransfer.setData("text/plain", task.title);
        c.setDrag({ kind: "task", taskId: task.id, phaseId: task.phaseId });
      }}
      onDragEnd={c.endDrag}
      className={`group flex items-start gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-2 transition-[opacity,box-shadow] hover:border-zinc-700 ${
        dragging ? "opacity-40" : ""
      } ${c.canEdit ? "cursor-grab active:cursor-grabbing" : ""}`}
    >
      {c.canEdit && <GripVertical size={14} className="mt-0.5 -ml-1 shrink-0 text-zinc-600 group-hover:text-zinc-400" aria-hidden />}
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={`${done ? "Reopen" : "Complete"} ${task.title}`}
        title={blocked && !done && task.status === "todo" ? "This phase is waiting on another phase" : undefined}
        disabled={!c.canEdit}
        onClick={() => c.tick(task)}
        className={`mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-[5px] border transition-colors disabled:cursor-default ${
          done ? "border-indigo-500 bg-indigo-500 text-[color:var(--on-accent,#fff)]" : "border-zinc-600 hover:border-indigo-400"
        }`}
      >
        {done && (
          <motion.span
            initial={reduced ? false : { scale: 0.4, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 600, damping: 22 }}
          >
            <Check size={12} strokeWidth={3} />
          </motion.span>
        )}
      </button>

      <div className="min-w-0 flex-1">
        <button
          type="button"
          data-task-open
          aria-haspopup="dialog"
          onClick={() => c.openTask(task)}
          className={`block w-full text-left leading-snug break-words hover:text-indigo-300 ${done ? "text-zinc-500 line-through" : "text-zinc-100"}`}
        >
          {task.title}
        </button>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <QuadrantBadge quadrant={task.quadrant} />
          <SlaBadge task={task} />
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-zinc-500">
          <span className="flex min-w-0 items-center gap-1.5" title={`Owner: ${owner}`}>
            <Avatar name={owner} />
            <span className="truncate text-zinc-400">{owner}</span>
          </span>
          <span className="shrink-0 tabular-nums" title="Start – due">
            {task.startDate === task.dueDate ? shortDate(task.dueDate) : `${shortDate(task.startDate)} – ${shortDate(task.dueDate)}`}
          </span>
        </div>
      </div>

      {c.canEdit && (
        <Menu
          label={`Actions for ${task.title}`}
          trigger={<Ellipsis size={16} />}
          items={items}
          className="-mr-1 shrink-0 rounded p-0.5 text-zinc-500 opacity-70 hover:bg-zinc-800 hover:text-zinc-200 group-hover:opacity-100 focus-visible:opacity-100"
        />
      )}
    </li>
  );
}
