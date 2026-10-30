import { QUADRANT_LABELS, QUADRANTS, type TaskDTO } from "@powerscape/shared";
import { ArrowDown, ArrowRight, ArrowUp, Check, Ellipsis, GripVertical, Pencil, Trash2 } from "lucide-react";
import { shortDate } from "../../lib/timelineScale";
import { Menu, type MenuEntry } from "../shared/Menu";
import { TASK_DRAG_TYPE, useCanvas } from "./canvasContext";
import { StatusStepper, SUBTASK_STEPS } from "./StatusStepper";
import { SubtaskArrow } from "./SubtaskArrow";
import { AddSubtaskRow } from "./TaskForm";
import { QUADRANT_STYLE, DueBadge, QuadrantBadge } from "./TaskBadges";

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
export function TaskRow({
  task,
  index,
  count,
  blocked,
  subtasks = [],
}: {
  task: TaskDTO;
  index: number;
  count: number;
  blocked: boolean;
  subtasks?: TaskDTO[];
}) {
  const c = useCanvas();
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
      className={`group overflow-hidden rounded-lg border-2 border-zinc-600 bg-zinc-900 transition-[opacity,box-shadow] hover:border-zinc-500 ${
        dragging ? "opacity-40" : ""
      } ${c.canEdit ? "cursor-grab active:cursor-grabbing" : ""}`}
    >
      {/* The header: title and status on a tinted band, set off from the details below. */}
      <div className="flex items-start gap-2 border-b-2 border-zinc-600 bg-zinc-800 px-2 py-2">
      {c.canEdit && <GripVertical size={14} className="mt-0.5 -ml-1 shrink-0 text-zinc-600 group-hover:text-zinc-400" aria-hidden />}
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
        {task.description.trim() && (
          // A few lines of the description; the full text is in the task sheet.
          <p className="mt-1 line-clamp-3 text-xs leading-snug break-words whitespace-pre-line text-zinc-400" title={task.description}>
            {task.description}
          </p>
        )}
        <div className="mt-2">
          <StatusStepper
            status={task.status}
            disabled={!c.canEdit}
            lockedReason={blocked ? "This phase is waiting on another phase" : undefined}
            label={`Status of ${task.title}`}
            onChange={(s) => c.setStatus(task, s)}
          />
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
      </div>
      <div className={`py-2 pr-2 ${c.canEdit ? "pl-[26px]" : "pl-2"}`}>
        <div className="flex flex-wrap items-center gap-1.5">
          <QuadrantBadge quadrant={task.quadrant} />
          <DueBadge task={task} />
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
      {(subtasks.length > 0 || c.canEdit) && (
        <div className={`border-t border-zinc-700 py-1.5 pr-2 ${c.canEdit ? "pl-[26px]" : "pl-2"}`}>
          {subtasks.length > 0 && (
            <ul aria-label={`Sub-tasks of ${task.title}`} className="space-y-0.5">
              {subtasks.map((sub) => (
                <SubtaskRow key={sub.id} task={sub} blocked={blocked} />
              ))}
            </ul>
          )}
          <AddSubtaskRow parent={task} />
        </div>
      )}
    </li>
  );
}

/** A sub-task under its parent: the To do / Done stepper, title, owner and a short menu. Not draggable. */
function SubtaskRow({ task, blocked }: { task: TaskDTO; blocked: boolean }) {
  const c = useCanvas();
  const done = task.status === "done";
  const owner = c.ownerName(task.ownerId);
  const items: MenuEntry[] = [
    { label: "Open…", icon: <Pencil size={14} />, onSelect: () => c.openTask(task) },
    "separator",
    { label: "Delete sub-task", icon: <Trash2 size={14} />, danger: true, onSelect: () => c.deleteTask(task) },
  ];
  return (
    <li data-task-row={task.id} className="group/sub flex items-center gap-1.5 rounded-md py-0.5 pr-0.5 hover:bg-zinc-800/60">
      <SubtaskArrow />
            <StatusStepper
        steps={SUBTASK_STEPS}
        status={task.status}
        disabled={!c.canEdit}
        lockedReason={blocked ? "This phase is waiting on another phase" : undefined}
        label={`Status of ${task.title}`}
        showLabel={false}
        onChange={(s) => c.setStatus(task, s)}
      />
      <button
        type="button"
        data-task-open
        aria-haspopup="dialog"
        onClick={() => c.openTask(task)}
        className={`min-w-0 flex-1 truncate text-left text-[13px] hover:text-indigo-300 ${done ? "text-zinc-500 line-through" : "text-zinc-200"}`}
        title={task.title}
      >
        {task.title}
      </button>
      <span title={`Owner: ${owner}`}>
        <Avatar name={owner} />
      </span>
      {c.canEdit && (
        <Menu
          label={`Actions for ${task.title}`}
          trigger={<Ellipsis size={14} />}
          items={items}
          className="shrink-0 rounded p-0.5 text-zinc-500 opacity-70 hover:bg-zinc-800 hover:text-zinc-200 group-hover/sub:opacity-100 focus-visible:opacity-100"
        />
      )}
    </li>
  );
}
