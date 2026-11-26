import { TASK_PRIORITIES, TASK_PRIORITY_LABEL, type TaskPriority } from "@powerscape/shared";

export { TASK_PRIORITIES, TASK_PRIORITY_LABEL, type TaskPriority };

/** Each level's colour: Low green, Medium amber, High red. Used by filter chips (hex) and pills (classes). */
export const PRIORITY_COLOR: Record<TaskPriority, string> = {
  low: "#22c55e",
  medium: "#f59e0b",
  high: "#ef4444",
};

/** The filled pill a level shows as, like the status slider's thumb. */
export const PRIORITY_PILL: Record<TaskPriority, string> = {
  low: "bg-green-500 text-zinc-950",
  medium: "bg-amber-500 text-zinc-950",
  high: "bg-red-500 text-white",
};

/** The levels highest first, the order the dropdown and the filter bar list them in. */
export const PRIORITIES_HIGH_FIRST: readonly TaskPriority[] = [...TASK_PRIORITIES].reverse();
