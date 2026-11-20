/*
 * The roadmap's project column: how wide it is and whether it is collapsed to a narrow strip. The
 * user drags its edge to resize it (never narrower than the minimum) and can collapse it; both are
 * remembered per user in this browser. Storage can be missing or throw, in which case reads give the
 * default and writes are dropped.
 */
import { useState } from "react";
import type { Store } from "./expandedProjects";

export const LABEL_DEFAULT_W = 240;
export const LABEL_MIN_W = 200;
export const LABEL_MAX_W = 560;
/** The collapsed column: just room for the button that opens it again. */
export const LABEL_COLLAPSED_W = 40;
/** How far an arrow key moves the column's edge. */
export const LABEL_KEY_STEP = 16;
export const LABEL_KEY = "powerscape-roadmap-label";

export interface LabelColumn {
  width: number;
  collapsed: boolean;
}

export const DEFAULT_LABEL_COLUMN: LabelColumn = { width: LABEL_DEFAULT_W, collapsed: false };

export function clampLabelWidth(width: number): number {
  return Math.round(Math.min(LABEL_MAX_W, Math.max(LABEL_MIN_W, width)));
}

/** The width the column takes on screen. */
export function shownLabelWidth(column: LabelColumn): number {
  return column.collapsed ? LABEL_COLLAPSED_W : column.width;
}

function readAll(storage: Store | undefined): Record<string, unknown> {
  try {
    const raw = storage?.getItem(LABEL_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function readLabelColumn(storage: Store | undefined, userId: number): LabelColumn {
  const stored = readAll(storage)[String(userId)];
  if (!stored || typeof stored !== "object") return DEFAULT_LABEL_COLUMN;
  const { width, collapsed } = stored as Record<string, unknown>;
  return {
    width: typeof width === "number" && Number.isFinite(width) ? clampLabelWidth(width) : LABEL_DEFAULT_W,
    collapsed: collapsed === true,
  };
}

export function writeLabelColumn(storage: Store | undefined, userId: number, column: LabelColumn): void {
  try {
    const all = readAll(storage);
    all[String(userId)] = column;
    storage?.setItem(LABEL_KEY, JSON.stringify(all));
  } catch {
    // Not fatal: the column just starts at its default next time.
  }
}

/** The column's state for one user, read once and written on every change. */
export function useLabelColumn(storage: Store | undefined, userId: number) {
  const [column, setColumn] = useState<LabelColumn>(() => readLabelColumn(storage, userId));
  const update = (next: LabelColumn) => {
    setColumn(next);
    writeLabelColumn(storage, userId, next);
  };
  return {
    column,
    /** Resizing an open column; a collapsed one opens at the new width. */
    resize: (width: number) => update({ width: clampLabelWidth(width), collapsed: false }),
    toggle: () => update({ ...column, collapsed: !column.collapsed }),
  };
}
