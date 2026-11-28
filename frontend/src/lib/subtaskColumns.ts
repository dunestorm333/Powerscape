/*
 * A card's sub-tasks in the horizontal (rows) phase layout. Rows give cards plenty of width but
 * little height, so past SUBTASKS_PER_COLUMN sub-tasks the card widens into two columns: the card
 * as usual with its first SUBTASKS_PER_COLUMN sub-tasks, and beside it a second column with the
 * rest, running the card's full height. Only that second column scrolls.
 */
import { insertionIndex } from "./phaseCanvas";
import type { PhaseLayout, Rect } from "./phaseLayout";

/** How many sub-tasks the card's own column shows before the rest move to the second column. */
export const SUBTASKS_PER_COLUMN = 4;

/** Where the second column starts (the index of its first sub-task), or null when there is none (columns layout, or few enough). */
export function subtaskSplit(layout: PhaseLayout, count: number): number | null {
  return layout === "rows" && count > SUBTASKS_PER_COLUMN ? SUBTASKS_PER_COLUMN : null;
}

/**
 * Where a dragged sub-task lands among rows laid out in columns, filled top to bottom then left to
 * right (`rects` in list order). The column nearest the pointer is the one it is over; within it,
 * the row whose midpoint it passes. With one column this is the plain top-to-bottom slot.
 */
export function subtaskSlot(rects: readonly Rect[], pointer: { x: number; y: number }): number {
  if (rects.length === 0) return 0;
  // Columns in order, each the indices of its rows; a new column starts where a row sits further right.
  const columns: number[][] = [];
  let left = Number.NEGATIVE_INFINITY;
  rects.forEach((r, i) => {
    if (columns.length === 0 || r.left > left + 1) {
      columns.push([]);
      left = r.left;
    }
    columns[columns.length - 1]!.push(i);
  });
  if (columns.length === 1) return insertionIndex(rects.map((r) => r.top + r.height / 2), pointer.y);
  const distance = (col: number[]) => {
    const r = rects[col[0]!]!;
    return pointer.x < r.left ? r.left - pointer.x : pointer.x > r.left + r.width ? pointer.x - (r.left + r.width) : 0;
  };
  const column = columns.reduce((best, col) => (distance(col) < distance(best) ? col : best));
  const within = insertionIndex(column.map((i) => rects[i]!.top + rects[i]!.height / 2), pointer.y);
  return column[0]! + within;
}
