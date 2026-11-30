/*
 * The width of the task panel beside the phase canvas, which the user can drag and which is kept
 * in this browser (a per-viewer convenience). Storage can be missing or throw: reads then fall back
 * to the default and writes are dropped.
 */

export const SHEET_WIDTH_KEY = "powerscape-task-sheet-width";
/** The Pinned fly-in's width, kept apart from the panel beside the boards. */
export const FLYOUT_WIDTH_KEY = "powerscape-pinned-flyout-width";
export const DEFAULT_SHEET_WIDTH = 576;
export const MIN_SHEET_WIDTH = 384;
/** Room always left for the canvas beside the panel. */
export const MIN_CANVAS_WIDTH = 320;
/** Below this window width the panel can't sit beside the canvas comfortably: it covers the whole view instead. */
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
