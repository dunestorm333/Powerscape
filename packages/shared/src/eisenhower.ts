import { datePart, type LocalDateTime } from "./calendar.js";

export const QUADRANTS = ["do", "backlog", "delegate", "eliminate"] as const;
export type Quadrant = (typeof QUADRANTS)[number];

export const DEFAULT_QUADRANT: Quadrant = "backlog";

export const QUADRANT_LABELS: Readonly<Record<Quadrant, string>> = {
  do: "Pick Up",
  backlog: "Backlog",
  delegate: "Delegate",
  eliminate: "Eliminate",
};

/** What dropping a task on each quadrant does, shown on the dock while a task is dragged. */
export const QUADRANT_ACTIONS: Readonly<Record<Quadrant, string>> = {
  do: "Pick up",
  backlog: "Backlog",
  delegate: "Reassign",
  eliminate: "Burn",
};

/** A task's due status (Phase 4.5): nothing extra unless its reminder is today or has passed. */
export type DueStatus = "due_today" | "overdue" | null;

export interface DueStatusInput {
  /** The task's reminder in the workspace's time zone, or null for none. */
  reminderAt: LocalDateTime | null;
  done: boolean;
  /** The current date and minute in the workspace's time zone. */
  now: LocalDateTime;
}

/**
 * Due today on the reminder's day, overdue once the reminder time has been reached, until the
 * task is done. Both values are fixed-format local strings, so they compare directly. Done tasks
 * and tasks without a reminder show nothing.
 */
export function dueStatus({ reminderAt, done, now }: DueStatusInput): DueStatus {
  if (done || !reminderAt) return null;
  if (now >= reminderAt) return "overdue";
  return datePart(now) === datePart(reminderAt) ? "due_today" : null;
}
