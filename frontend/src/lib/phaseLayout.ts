/*
 * The phase canvas's layout: phases as full-width rows with their cards running left to right
 * (shown as Horizontal) or as columns with their cards stacked (shown as Vertical). The viewer picks
 * Auto, Horizontal or Vertical. Auto, the default, follows the window: rows only in a very wide
 * window (a wide desktop monitor), columns otherwise. A locked choice overrides it. The choice is
 * remembered per user in this browser: storage can be missing or throw, in which case reads say
 * Auto and writes are dropped.
 */
import { useEffect, useState } from "react";
import type { Store } from "./expandedProjects";
import { insertionIndex } from "./phaseCanvas";

export type LayoutMode = "auto" | "columns" | "rows";
export type PhaseLayout = "columns" | "rows";

export const LAYOUT_MODES: readonly LayoutMode[] = ["auto", "rows", "columns"];
export const DEFAULT_LAYOUT_MODE: LayoutMode = "auto";
export const LAYOUT_KEY = "powerscape-phase-layout";

export function isLayoutMode(value: unknown): value is LayoutMode {
  return value === "auto" || value === "columns" || value === "rows";
}

/**
 * The narrowest window (in CSS pixels) where Auto shows rows. Rows put a phase's cards in one long
 * line, which only pays off with a lot of width: below this a laptop or a full-HD (1920) monitor
 * keeps columns, while 1440p, 4K-at-1.5x and ultra-wide monitors get rows.
 */
export const AUTO_ROWS_MIN_WIDTH = 2200;

/** The layout Auto picks for a window: rows when it is very wide (and not taller than wide), columns otherwise. */
export function autoLayout(width: number, height: number): PhaseLayout {
  return width >= AUTO_ROWS_MIN_WIDTH && width >= height ? "rows" : "columns";
}

/** The layout to show: Auto follows the window's shape; a locked choice is kept as is, whatever the size. */
export function resolveLayout(mode: LayoutMode, width: number, height: number): PhaseLayout {
  return mode === "auto" ? autoLayout(width, height) : mode;
}

function readAll(storage: Store | undefined): Record<string, unknown> {
  try {
    const raw = storage?.getItem(LAYOUT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Choices saved under the earlier names, which named the direction the phases run rather than their shape. */
const LEGACY_MODES: Record<string, LayoutMode> = { horizontal: "columns", vertical: "rows" };

/** The user's remembered mode; Auto (the default) when nothing (or something invalid) is stored. */
export function readLayoutMode(storage: Store | undefined, userId: number): LayoutMode {
  const stored = readAll(storage)[String(userId)];
  if (isLayoutMode(stored)) return stored;
  return (typeof stored === "string" && LEGACY_MODES[stored]) || DEFAULT_LAYOUT_MODE;
}

export function writeLayoutMode(storage: Store | undefined, userId: number, mode: LayoutMode): void {
  try {
    const all = readAll(storage);
    all[String(userId)] = mode;
    storage?.setItem(LAYOUT_KEY, JSON.stringify(all));
  } catch {
    // Not fatal: the canvas just starts at Auto next time.
  }
}

/** The mode after an arrow, Home or End key on the segmented control; null for other keys. */
export function modeForKey(current: LayoutMode, key: string): LayoutMode | null {
  const i = LAYOUT_MODES.indexOf(current);
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return LAYOUT_MODES[(i + 1) % LAYOUT_MODES.length]!;
    case "ArrowLeft":
    case "ArrowUp":
      return LAYOUT_MODES[(i + LAYOUT_MODES.length - 1) % LAYOUT_MODES.length]!;
    case "Home":
      return LAYOUT_MODES[0]!;
    case "End":
      return LAYOUT_MODES[LAYOUT_MODES.length - 1]!;
    default:
      return null;
  }
}

/** The window's size, following resizes and orientation changes. A landscape size outside a DOM. */
export function useWindowShape(): { width: number; height: number } {
  const read = () => (typeof window === "undefined" ? { width: 1, height: 0 } : { width: window.innerWidth, height: window.innerHeight });
  const [shape, setShape] = useState(read);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChange = () => setShape((prev) => {
      const next = read();
      return prev.width === next.width && prev.height === next.height ? prev : next;
    });
    onChange();
    window.addEventListener("resize", onChange);
    window.addEventListener("orientationchange", onChange);
    return () => {
      window.removeEventListener("resize", onChange);
      window.removeEventListener("orientationchange", onChange);
    };
  }, []);
  return shape;
}

/**
 * The canvas's layout state for one user: the remembered mode (read once, written on every change)
 * and the layout it resolves to. In Auto the layout follows the window as it is resized or rotated;
 * a locked choice stays put.
 *
 * Horizontal and Auto are experimental: unless `experimental` is on (the Profile page's
 * Experimental features), the canvas is always Vertical. The remembered choice is kept, so turning
 * the features back on restores it.
 */
export function usePhaseLayout(storage: Store | undefined, userId: number, experimental = true): {
  mode: LayoutMode;
  setMode: (mode: LayoutMode) => void;
  layout: PhaseLayout;
} {
  const [stored, setModeState] = useState<LayoutMode>(() => readLayoutMode(storage, userId));
  const shape = useWindowShape();
  const setMode = (next: LayoutMode) => {
    setModeState(next);
    writeLayoutMode(storage, userId, next);
  };
  const mode: LayoutMode = experimental ? stored : "columns";
  return { mode, setMode, layout: resolveLayout(mode, shape.width, shape.height) };
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Where a dragged task lands among a phase's other cards: the card whose midpoint it passes, by
 * X in rows (cards run left to right) and Y in columns (cards stack). Counts the cards in
 * `rects` only, so callers leave out the dragged one and filtered-out ones.
 */
export function taskSlot(layout: PhaseLayout, rects: readonly Rect[], pointer: { x: number; y: number }): number {
  return layout === "rows"
    ? insertionIndex(rects.map((r) => r.left + r.width / 2), pointer.x)
    : insertionIndex(rects.map((r) => r.top + r.height / 2), pointer.y);
}

/**
 * The phase slot a dragged phase would take when held over `over`: before or after it by the
 * pointer's Y against its midpoint in rows, or X in columns.
 * `overIndex` is the phase's index among the other phases.
 */
export function phaseSlot(layout: PhaseLayout, overIndex: number, over: Rect, pointer: { x: number; y: number }): number {
  const after = layout === "rows" ? pointer.y > over.top + over.height / 2 : pointer.x > over.left + over.width / 2;
  return overIndex + (after ? 1 : 0);
}

/** The phase menu's two move entries: left and right across, up and down in rows. */
export function phaseMoveLabels(layout: PhaseLayout): { back: string; forward: string } {
  return layout === "rows" ? { back: "Move up", forward: "Move down" } : { back: "Move left", forward: "Move right" };
}
