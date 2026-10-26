import { addDays, daysBetween, type ISODate } from "@powerscape/shared";

export type Zoom = "week" | "month" | "quarter";

/** Pixels per day at each zoom level. */
export const PX_PER_DAY: Record<Zoom, number> = { week: 32, month: 10, quarter: 3.5 };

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

  const major = months.map((d) => ({ date: d, x: scale.x(d), label: monthLabel(d) }));
  const minor: Tick[] = [];
  // Mondays for month/week zoom.
  let d = start;
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1);
  for (; d < end; d = addDays(d, 7)) minor.push({ date: d, x: scale.x(d), label: String(Number(d.slice(8, 10))) });
  return { major, minor };
}
