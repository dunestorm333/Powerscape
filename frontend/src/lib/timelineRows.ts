import type { ISODate } from "@powerscape/shared";

/*
 * Row layout for the roadmap: the single source of truth for every vertical position in the
 * timeline (label column, bars, phase sub-bars, row lines, dependency arrows, highlight). A
 * collapsed project is one ROW_H row; an expanded one adds a PHASE_ROW_H line per phase below
 * its bar, plus a little padding.
 */

export const ROW_H = 96;
export const BAR_H = 44;
export const BAR_Y = (ROW_H - BAR_H) / 2;
export const PHASE_ROW_H = 30;
export const PHASE_BAR_H = 16;
export const PHASE_BAR_Y = (PHASE_ROW_H - PHASE_BAR_H) / 2;
/** Space below the last phase line of an expanded row. */
export const PHASES_PAD = 10;
/** Lines the label column needs for an expanded project's summary (subscribers, tasks). */
export const SUMMARY_LINES = 2;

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

/** Top of phase line `i` within its row (for the label column and the sub-bar). */
export function phaseLineTop(row: Pick<RowLayout, "phasesTop">, i: number): number {
  return row.phasesTop + i * PHASE_ROW_H;
}

interface ScaleLike {
  pxPerDay: number;
  x(date: ISODate): number;
  bar(start: ISODate, end: ISODate): { x: number; width: number };
}

/** The phases the timeline shows: a phase without tasks (no end date) has nothing to draw. */
export function phasesWithTasks<T extends { endDate: ISODate | null }>(phases: readonly T[]): T[] {
  return phases.filter((p) => p.endDate !== null);
}

export type PhaseGeometry =
  | { kind: "bar"; x: number; width: number }
  /** An empty phase: a single marker centred on its start date. */
  | { kind: "marker"; x: number };

/** Sub-bar from the phase start to its derived end; an empty phase (no end) is a marker. */
export function phaseGeometry(scale: ScaleLike, phase: { startDate: ISODate; endDate: ISODate | null }): PhaseGeometry {
  if (phase.endDate === null) return { kind: "marker", x: scale.x(phase.startDate) + scale.pxPerDay / 2 };
  // A phase can't end before it starts (tasks sit inside it), but guard against bad data.
  const end = phase.endDate < phase.startDate ? phase.startDate : phase.endDate;
  return { kind: "bar", ...scale.bar(phase.startDate, end) };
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
