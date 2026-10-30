import type { ISODate } from "./calendar.js";

export const QUADRANTS = ["do", "backlog", "delegate", "eliminate"] as const;
export type Quadrant = (typeof QUADRANTS)[number];

export const DEFAULT_QUADRANT: Quadrant = "backlog";

export const QUADRANT_LABELS: Readonly<Record<Quadrant, string>> = {
  do: "Do First",
  backlog: "Backlog",
  delegate: "Delegate",
  eliminate: "Eliminate",
};

/** What dropping a task on each quadrant does, shown on the dock while a task is dragged. */
export const QUADRANT_ACTIONS: Readonly<Record<Quadrant, string>> = {
  do: "Pin",
  backlog: "Backlog",
  delegate: "Reassign",
  eliminate: "Burn",
};

/** A task's due status (Phase 3.7): nothing extra unless it is due today or past due. */
export type DueStatus = "due_today" | "overdue" | null;

export interface DueStatusInput {
  dueDate: ISODate | null;
  done: boolean;
  /** Today's date in the workspace's time zone. */
  today: ISODate;
}

/**
 * Due today on the due date, overdue once it has passed, until the task is done. Dates are
 * calendar dates, so ISO strings compare directly. Done and undated tasks show nothing.
 */
export function dueStatus({ dueDate, done, today }: DueStatusInput): DueStatus {
  if (done || !dueDate) return null;
  if (today > dueDate) return "overdue";
  return today === dueDate ? "due_today" : null;
}
