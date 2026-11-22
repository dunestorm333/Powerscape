import type { ISODate } from "@powerscape/shared";

/*
 * Row layout for the roadmap: the single source of truth for every vertical position in the
 * timeline (label column, bars, phase sub-bars, row lines, dependency arrows, highlight). A
 * collapsed project is one ROW_H row; an expanded one adds a PHASE_ROW_H line per phase below
 * its bar, plus a little padding.
 */

export const ROW_H = 75;
export const BAR_H = 56;
export const BAR_Y = (ROW_H - BAR_H) / 2;
export const PHASE_ROW_H = 44;
export const PHASE_BAR_H = 36;
export const PHASE_BAR_Y = (PHASE_ROW_H - PHASE_BAR_H) / 2;
/** Space below the last phase line of an expanded row. */
export const PHASES_PAD = 4;
/** Lines the label column needs for an expanded project's summary (members, tags, tasks). */
export const SUMMARY_LINES = 3;

export interface RowLayout {
  projectId: number;
  index: number;
  top: number;
  height: number;
  /** Top of the project bar. */
  barTop: number;
  /** Vertical centre of the project bar (where dependency arrows attach). */
  barCenter: number;
  /** Top of the first phase line (== bottom of the project line). */
  phasesTop: number;
  /** Phase lines shown, 0 when collapsed. */
  lines: number;
}

export interface RowsLayout {
  rows: RowLayout[];
  byId: Map<number, RowLayout>;
  height: number;
}

/**
 * Lays out rows top to bottom. `linesFor(id)` is null for a collapsed project, else the number
 * of phase lines to show; an expanded row gets at least SUMMARY_LINES so its label summary fits.
 */
export function layoutRows(projectIds: readonly number[], linesFor: (id: number) => number | null): RowsLayout {
  const rows: RowLayout[] = [];
  let top = 0;
  projectIds.forEach((projectId, index) => {
    const n = linesFor(projectId);
    const lines = n === null ? 0 : Math.max(SUMMARY_LINES, n);
    const height = ROW_H + (lines > 0 ? lines * PHASE_ROW_H + PHASES_PAD : 0);
    rows.push({ projectId, index, top, height, barTop: top + BAR_Y, barCenter: top + ROW_H / 2, phasesTop: top + ROW_H, lines });
    top += height;
  });
  return { rows, byId: new Map(rows.map((r) => [r.projectId, r])), height: top };
}

type Dated<T> = T & { startDate: ISODate; endDate: ISODate };

/**
 * The phases the roadmap draws: only scheduled ones. A phase with no dates gets no line, bar or
 * label there, and appears once it is given dates.
 */
export function scheduledPhases<T extends { startDate: ISODate | null; endDate: ISODate | null }>(phases: readonly T[]): Dated<T>[] {
  return phases.filter((p): p is Dated<T> => p.startDate !== null && p.endDate !== null);
}

/** Top of phase line `i` within its row (for the label column and the sub-bar). */
export function phaseLineTop(row: Pick<RowLayout, "phasesTop">, i: number): number {
  return row.phasesTop + i * PHASE_ROW_H;
}

interface ScaleLike {
  pxPerDay: number;
  x(date: ISODate): number;
  bar(start: ISODate, end: ISODate): { x: number; width: number };
}

export interface PhaseGeometry {
  x: number;
  width: number;
}

/** Sub-bar from the phase start to its end, inclusive. */
export function phaseGeometry(scale: ScaleLike, phase: { startDate: ISODate; endDate: ISODate }): PhaseGeometry {
  // A phase can't end before it starts, but guard against bad data.
  const end = phase.endDate < phase.startDate ? phase.startDate : phase.endDate;
  return scale.bar(phase.startDate, end);
}

/** Space between the last phase line and the bottom edge of an expanded project block. */
export const BLOCK_PAD = 4;

/**
 * Height of a project's bar: BAR_H collapsed (just the title strip), or, when expanded, a block
 * from the top of the bar down over its phase lines.
 */
export function blockHeight(row: Pick<RowLayout, "barTop" | "phasesTop" | "lines">): number {
  return row.lines > 0 ? row.phasesTop + row.lines * PHASE_ROW_H + BLOCK_PAD - row.barTop : BAR_H;
}
