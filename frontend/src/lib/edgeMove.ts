import { addDays, nextWorkingDay, previousWorkingDay, type ISODate, type WorkingCalendar } from "@powerscape/shared";

/** The bar edge a drag takes: the start date or the end date. */
export type BarEdge = "start" | "end";

/**
 * The dates after dragging one edge of a project bar by `deltaDays`. The other edge holds, and the
 * dragged edge stops at the other one, so a project never ends before it starts.
 */
export function edgeRange(start: ISODate, end: ISODate, edge: BarEdge, deltaDays: number, cal: WorkingCalendar): { start: ISODate; end: ISODate } {
  const landed = addDays(edge === "start" ? start : end, deltaDays);
  const moved = deltaDays < 0 ? previousWorkingDay(landed, cal) : nextWorkingDay(landed, cal);
  if (edge === "start") return { start: moved > end ? end : moved, end };
  return { start, end: moved < start ? start : moved };
}
