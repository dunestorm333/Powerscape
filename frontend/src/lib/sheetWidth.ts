import type { CSSProperties } from "react";
import { useWindowShape } from "./phaseLayout";

/*
 * The width of the task panel docked over the side of the phase canvas, which the user can drag and which is kept
 * in this browser (a per-viewer convenience). Storage can be missing or throw: reads then fall back
 * to the default and writes are dropped.
 */

export const SHEET_WIDTH_KEY = "powerscape-task-sheet-width";
/** The Pinned fly-in's width, kept apart from the panel beside the boards. */
export const FLYOUT_WIDTH_KEY = "powerscape-pinned-flyout-width";
export const DEFAULT_SHEET_WIDTH = 576;
export const MIN_SHEET_WIDTH = 384;
/** Room always left uncovered by the panel at the canvas's left. */
export const MIN_CANVAS_WIDTH = 320;
/** Below this window width the panel can't share the view with the canvas comfortably: it covers the whole view instead. */
export const SHEET_FULLSCREEN_BELOW = 900;

export type Store = Pick<Storage, "getItem" | "setItem">;

/** The width kept within the panel's own limits and leaving the canvas its minimum. */
export function clampSheetWidth(width: number, available: number): number {
  const max = Math.max(MIN_SHEET_WIDTH, available - MIN_CANVAS_WIDTH);
  return Math.round(Math.min(max, Math.max(MIN_SHEET_WIDTH, width)));
}

export function readSheetWidth(storage: Store | undefined, key = SHEET_WIDTH_KEY): number {
  try {
    const n = Number(storage?.getItem(key));
    return Number.isFinite(n) && n >= MIN_SHEET_WIDTH ? n : DEFAULT_SHEET_WIDTH;
  } catch {
    return DEFAULT_SHEET_WIDTH;
  }
}

export function writeSheetWidth(storage: Store | undefined, width: number, key = SHEET_WIDTH_KEY): void {
  try {
    storage?.setItem(key, String(Math.round(width)));
  } catch {
    /* kept for this visit only */
  }
}

/**
 * How much of the board's right side the docked task panel covers, in px: its width and the gap
 * beside it (SHEET_GAP) while it is open beside the board, and 0 when it is closed or covers the whole view (a narrow window), where there is
 * nothing beside it to keep clear.
 *
 * The panel lies over the board rather than taking room from it, so opening, switching, resizing or
 * closing it never changes the width the board lays out in (phases packed into lines in Horizontal,
 * the backlog's auto-fill grid). The board uses this instead to keep its content reachable: scroll
 * room past its right edge so the last column or card can be scrolled clear of the panel, scroll
 * padding so a selected row is brought into view left of it, and `--sheet-inset` (sheetInsetStyle)
 * for things pinned to the board's edges, like the floating task dock and the header's controls.
 */
export function useSheetInset(open: boolean, width: number): number {
  const fullscreen = useWindowShape().width < SHEET_FULLSCREEN_BELOW;
  return open && !fullscreen ? width + SHEET_GAP : 0;
}

/** The gap around the docked panel, which floats inset from the board's edges (m-2 on TaskSheet). */
export const SHEET_GAP = 8;

/** `--sheet-inset` for the board's elements pinned to its right edge (see useSheetInset). */
export function sheetInsetStyle(inset: number): CSSProperties {
  return { "--sheet-inset": `${inset}px` } as CSSProperties;
}
