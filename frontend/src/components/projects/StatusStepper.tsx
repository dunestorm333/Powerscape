import { TASK_STATUSES, type TaskStatus } from "@powerscape/shared";
import { Circle, CircleCheck, Eye, Play, type LucideIcon } from "lucide-react";
import { motion, useReducedMotion, type Variants } from "motion/react";
import { useRef, type KeyboardEvent } from "react";
import { completionPop } from "../../lib/microInteractions";
import { TASK_STATUS_LABEL } from "./TaskForm";

/** Sub-tasks are only To do or Done. */
export const SUBTASK_STEPS: readonly TaskStatus[] = ["todo", "done"];

/** Each status's icon and the filled colour it shows in, also used as a task's status glyph elsewhere. */
export const STATUS_STEP: Record<TaskStatus, { icon: LucideIcon; active: string }> = {
  todo: { icon: Circle, active: "bg-zinc-600 text-zinc-50" },
  in_progress: { icon: Play, active: "bg-sky-500 text-white" },
  review: { icon: Eye, active: "bg-amber-500 text-zinc-950" },
  done: { icon: CircleCheck, active: "bg-emerald-500 text-zinc-950" },
};

/**
 * A task's status as a stepped slider: four icon buttons in a track, with a thumb that slides to
 * the current step. Each step is a radio (arrow keys move between them) with its name as its
 * label, so the meaning never rests on colour or icon alone. `lockedReason` disables every step
 * after To do, for a task whose phase is still waiting on another.
 */
export function StatusStepper({
  status,
  onChange,
  disabled = false,
  lockedReason,
  doneBlockedReason,
  label = "Status",
  showLabel = true,
  size = "md",
  steps = TASK_STATUSES,
}: {
  status: TaskStatus;
  onChange: (status: TaskStatus) => void;
  disabled?: boolean;
  lockedReason?: string;
  /** Why Done can't be picked yet (open sub-tasks); the tick shows red and is disabled. */
  doneBlockedReason?: string;
  label?: string;
  showLabel?: boolean;
  /** "lg" is the big one in the task sheet's footer; "sm" is a sub-task row's compact toggle. */
  size?: "sm" | "md" | "lg";
  /** The steps to offer, in order; all four by default. */
  steps?: readonly TaskStatus[];
}) {
  const lg = size === "lg";
  const sm = size === "sm";
  const reduced = useReducedMotion() ?? false;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(0, steps.indexOf(status));
  const n = steps.length;
  const doneBlocked = (s: TaskStatus) => doneBlockedReason !== undefined && s === "done" && status !== "done";
  const locked = (s: TaskStatus) => (lockedReason !== undefined && status === "todo" && s !== "todo") || doneBlocked(s);

  function onKeyDown(e: KeyboardEvent) {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (step === 0 || disabled) return;
    e.preventDefault();
    for (let i = index + step; i >= 0 && i < n; i += step) {
      const next = steps[i]!;
      if (locked(next)) continue;
      onChange(next);
      refs.current[i]?.focus();
      return;
    }
  }

  return (
    <div className="flex items-center gap-2">
      <div
        role="radiogroup"
        aria-label={label}
        onKeyDown={onKeyDown}
        onDragStart={(e) => e.preventDefault()}
        style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
        className={`relative grid shrink-0 rounded-full border border-zinc-700 bg-zinc-950/60 ${lg ? "p-1" : "p-0.5"}`}
      >
        {/* The thumb: one step wide, slides to the current step. */}
        <motion.span
          aria-hidden
          initial={false}
          animate={{ left: lg ? `calc(0.25rem + (100% - 0.5rem) * ${index} / ${n})` : `calc(0.125rem + (100% - 0.25rem) * ${index} / ${n})` }}
          transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 36 }}
          style={{ width: lg ? `calc((100% - 0.5rem) / ${n})` : `calc((100% - 0.25rem) / ${n})` }}
          className={`absolute rounded-full ${lg ? "top-1 bottom-1" : "top-0.5 bottom-0.5"}`}
        >
          <motion.span
            aria-hidden
            initial={reduced ? "rest" : status === "done" ? "pop" : "rest"}
            animate={reduced ? "rest" : status === "done" ? "pop" : "rest"}
            variants={completionPop as unknown as Variants}
            className={`block h-full w-full rounded-full ${STATUS_STEP[status].active}`}
          />
        </motion.span>
        {steps.map((s, i) => {
          const { icon: Icon } = STATUS_STEP[s];
          const isLocked = locked(s);
          return (
            <button
              key={s}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={s === status}
              aria-label={TASK_STATUS_LABEL[s]}
              title={doneBlocked(s) ? doneBlockedReason : isLocked ? lockedReason : TASK_STATUS_LABEL[s]}
              tabIndex={s === status ? 0 : -1}
              disabled={disabled || isLocked}
              onClick={() => s !== status && onChange(s)}
              className={`relative z-10 flex items-center justify-center rounded-full transition-colors disabled:cursor-default ${
                lg ? "h-8 w-11" : sm ? "h-5 w-6" : "h-6 w-7"
              } ${
                s === status ? "" : doneBlocked(s) ? "text-rose-500" : isLocked ? "text-zinc-700" : "text-zinc-500 hover:text-zinc-200"
              }`}
            >
              <Icon size={lg ? 16 : sm ? 12 : 14} strokeWidth={s === "done" ? 2.5 : 2} aria-hidden />
            </button>
          );
        })}
      </div>
      {showLabel && <span className="min-w-0 truncate text-xs text-zinc-400">{TASK_STATUS_LABEL[status]}</span>}
    </div>
  );
}
