import { addDays, weekday, type ISODate } from "@powerscape/shared";

/*
 * Logic for the range calendar (DateRangePicker): the month grid, and how clicks build a range.
 * Weeks start on Monday, like the roadmap's ruler.
 */

export interface DateRange {
  start: ISODate;
  end: ISODate;
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The first day of the month containing `date`. */
export const monthStart = (date: ISODate): ISODate => `${date.slice(0, 7)}-01`;

/** The first day of the month `delta` months from the one containing `date`. */
export function addMonths(date: ISODate, delta: number): ISODate {
  const index = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + delta;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}

/** The same day of the month `delta` months away, or that month's last day when it is shorter. */
export function shiftMonth(date: ISODate, delta: number): ISODate {
  const first = addMonths(date, delta);
  const last = Number(addDays(addMonths(first, 1), -1).slice(8, 10));
  return `${first.slice(0, 8)}${String(Math.min(Number(date.slice(8, 10)), last)).padStart(2, "0")}`;
}

export const monthLabel = (date: ISODate): string => `${MONTH_NAMES[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;

/** Whole weeks (Monday first) covering the month containing `date`; days outside it are included. */
export function monthGrid(date: ISODate): ISODate[][] {
  const first = monthStart(date);
  const nextMonth = addMonths(first, 1);
  const weeks: ISODate[][] = [];
  for (let d = addDays(first, -((weekday(first) + 6) % 7)); d < nextMonth; d = addDays(d, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
  }
  return weeks;
}

/**
 * One click on a day. With no range being built it starts one at that day; with one started, it
 * completes it (clicking before the start restarts from there instead of swapping).
 */
export function pickDay(anchor: ISODate | null, day: ISODate): { anchor: ISODate | null; range: DateRange | null } {
  if (anchor === null || day < anchor) return { anchor: day, range: null };
  return { anchor: null, range: { start: anchor, end: day } };
}

/** The range to highlight: the finished one, or the pending anchor out to the hovered day. */
export function previewRange(range: DateRange, anchor: ISODate | null, hover: ISODate | null): DateRange {
  if (anchor === null) return range;
  return { start: anchor, end: hover !== null && hover > anchor ? hover : anchor };
}

const short = (d: ISODate) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;

/** "4 Nov – 5 Nov 2026", "4 Nov 2026" for one day, years on both ends when they differ. */
export function rangeLabel({ start, end }: DateRange): string {
  if (start === end) return `${short(start)} ${start.slice(0, 4)}`;
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  return `${short(start)}${sameYear ? "" : ` ${start.slice(0, 4)}`} – ${short(end)} ${end.slice(0, 4)}`;
}

/** The number of days a range covers, both ends included. */
export const rangeDays = ({ start, end }: DateRange): number => (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
