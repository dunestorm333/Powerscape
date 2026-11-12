import { addDays, daysBetween, type ISODate } from "@powerscape/shared";

export type Zoom = "week" | "month" | "quarter" | "half";

/** Pixels per day at each zoom level. Half-year sits at 1.8 so its band (~328 px) reads about as
 *  wide as a quarter's does today (3.5 px/day, ~320 px) — Phase 6.11. */
export const PX_PER_DAY: Record<Zoom, number> = { week: 32, month: 10, quarter: 3.5, half: 1.8 };

/** The levels as the Zoom pill lists them: finest first, coarsest (half-year) last. */
export const ZOOM_LEVELS: readonly Zoom[] = ["week", "month", "quarter", "half"];

/** The pill's labels. "Half" alone reads badly, so the coarsest level is named in full. */
export const ZOOM_LABELS: Record<Zoom, string> = { week: "Week", month: "Month", quarter: "Quarter", half: "Half-year" };

export interface Range {
  start: ISODate;
  end: ISODate;
}

function monthStart(date: ISODate): ISODate {
  return `${date.slice(0, 7)}-01`;
}

function addMonths(date: ISODate, n: number): ISODate {
  const [y, m] = date.split("-").map(Number) as [number, number];
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}-01`;
}

/** Visible range: whole months, with a month of padding around the projects and today. */
export function computeRange(dates: ISODate[], today: ISODate): Range {
  const all = [...dates, today].sort();
  return { start: addMonths(monthStart(all[0]!), -1), end: addMonths(monthStart(all[all.length - 1]!), 3) };
}

export class Scale {
  readonly pxPerDay: number;
  constructor(
    readonly range: Range,
    zoom: Zoom,
  ) {
    this.pxPerDay = PX_PER_DAY[zoom];
  }

  get width(): number {
    return daysBetween(this.range.start, this.range.end) * this.pxPerDay;
  }

  /** Left edge of a day. */
  x(date: ISODate): number {
    return daysBetween(this.range.start, date) * this.pxPerDay;
  }

  /** Bar geometry for an inclusive date range. */
  bar(start: ISODate, end: ISODate): { x: number; width: number } {
    return { x: this.x(start), width: (daysBetween(start, end) + 1) * this.pxPerDay };
  }

  /** Whole days for a horizontal pixel offset. */
  days(dx: number): number {
    return Math.round(dx / this.pxPerDay);
  }
}

export interface Tick {
  date: ISODate;
  x: number;
  label: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** ISO-8601 week number (weeks start on Monday; week 1 contains the first Thursday). */
export function isoWeek(date: ISODate): number {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
}

/** "5 Jan" */
export function shortDate(date: ISODate): string {
  return `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
}

/** Alternating background bands, one per major period. */
export function bands(major: Tick[], width: number): { x: number; width: number; shaded: boolean }[] {
  return major.map((t, i) => ({
    x: t.x,
    width: (major[i + 1]?.x ?? width) - t.x,
    shaded: i % 2 === 1,
  }));
}

/** Major ticks (labelled bands in the header) and minor grid lines for a zoom level. */
export function ticks(scale: Scale, zoom: Zoom): { major: Tick[]; minor: Tick[] } {
  const { start, end } = scale.range;
  const months: ISODate[] = [];
  for (let d = start; d < end; d = addMonths(d, 1)) months.push(d);
  const monthLabel = (d: ISODate) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

  if (zoom === "quarter") {
    const quarters = months.filter((d) => (Number(d.slice(5, 7)) - 1) % 3 === 0);
    return {
      major: quarters.map((d) => ({
        date: d,
        x: scale.x(d),
        label: `Q${(Number(d.slice(5, 7)) + 2) / 3} ${d.slice(0, 4)}`,
      })),
      minor: months.map((d) => ({ date: d, x: scale.x(d), label: MONTHS[Number(d.slice(5, 7)) - 1]! })),
    };
  }

  if (zoom === "half") {
    // Major bands are half-years, labelled H1 / H2 on the Jan 1 and Jul 1 boundaries. Months would
    // sit ~54 px apart here, so the minor lines fall to the quarter starts.
    const halfOf = (d: ISODate) => Math.floor((Number(d.slice(5, 7)) - 1) / 6) + 1;
    const halves = months.filter((d) => (Number(d.slice(5, 7)) - 1) % 6 === 0);
    return {
      major: halves.map((d) => ({ date: d, x: scale.x(d), label: `H${halfOf(d)} ${d.slice(0, 4)}` })),
      minor: months
        .filter((d) => (Number(d.slice(5, 7)) - 1) % 3 === 0)
        .map((d) => ({ date: d, x: scale.x(d), label: `Q${(Number(d.slice(5, 7)) + 2) / 3}` })),
    };
  }

  const major = months.map((d) => ({ date: d, x: scale.x(d), label: monthLabel(d) }));
  const minor: Tick[] = [];
  // Mondays for month/week zoom, labelled with the ISO week number (plus the date when there's room).
  let d = start;
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1);
  for (; d < end; d = addDays(d, 7)) {
    const week = `W${isoWeek(d)}`;
    minor.push({ date: d, x: scale.x(d), label: zoom === "week" ? `${week} · ${shortDate(d)}` : week });
  }
  return { major, minor };
}
