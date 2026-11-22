import { describe, expect, it } from "vitest";
import { toFullIndex } from "./kanbanFilters";
import {
  AUTO_ROWS_MIN_WIDTH,
  autoLayout,
  DEFAULT_LAYOUT_MODE,
  LAYOUT_KEY,
  modeForKey,
  phaseMoveLabels,
  phaseSlot,
  readLayoutMode,
  resolveLayout,
  taskSlot,
  writeLayoutMode,
  type Rect,
} from "./phaseLayout";
import { routeLinkVertical } from "./phaseChain";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

describe("auto layout rule", () => {
  it("is rows (Horizontal) only in a very wide window, columns (Vertical) otherwise", () => {
    expect(AUTO_ROWS_MIN_WIDTH).toBe(2200);
    expect(autoLayout(2560, 1440)).toBe("rows");
    expect(autoLayout(3440, 1440)).toBe("rows");
    // Laptops and full-HD monitors stay on columns, however landscape they are.
    expect(autoLayout(1440, 900)).toBe("columns");
    expect(autoLayout(1920, 1080)).toBe("columns");
    expect(autoLayout(390, 844)).toBe("columns");
    expect(autoLayout(900, 900)).toBe("columns");
    expect(resolveLayout("auto", 2560, 1440)).toBe("rows");
    expect(resolveLayout("auto", 1920, 1080)).toBe("columns");
    expect(resolveLayout("auto", 390, 844)).toBe("columns");
  });

  it("switches exactly at the threshold, and never for a window taller than wide", () => {
    expect(autoLayout(AUTO_ROWS_MIN_WIDTH - 1, 1200)).toBe("columns");
    expect(autoLayout(AUTO_ROWS_MIN_WIDTH, 1200)).toBe("rows");
    expect(autoLayout(AUTO_ROWS_MIN_WIDTH, AUTO_ROWS_MIN_WIDTH)).toBe("rows");
    expect(autoLayout(AUTO_ROWS_MIN_WIDTH, AUTO_ROWS_MIN_WIDTH + 1)).toBe("columns");
  });

  it("re-evaluates on resize only in Auto; a locked mode is never overridden", () => {
    for (const [w, h] of [[2560, 1440], [1440, 900], [390, 844], [900, 900]] as const) {
      expect(resolveLayout("columns", w, h)).toBe("columns");
      expect(resolveLayout("rows", w, h)).toBe("rows");
    }
    expect(resolveLayout("auto", 2400, 1200)).toBe("rows");
    expect(resolveLayout("auto", 1200, 800)).toBe("columns");
  });
});

describe("remembered layout choice", () => {
  it("starts at Auto and is remembered per user", () => {
    const s = memoryStorage();
    expect(DEFAULT_LAYOUT_MODE).toBe("auto");
    expect(readLayoutMode(s, 1)).toBe("auto");
    writeLayoutMode(s, 1, "columns");
    expect(readLayoutMode(s, 1)).toBe("columns");
    writeLayoutMode(s, 1, "rows");
    expect(readLayoutMode(s, 1)).toBe("rows");
    expect(readLayoutMode(s, 2)).toBe("auto");
    writeLayoutMode(s, 2, "columns");
    expect(readLayoutMode(s, 1)).toBe("rows");
    expect(readLayoutMode(s, 2)).toBe("columns");
    writeLayoutMode(s, 1, "auto");
    expect(readLayoutMode(s, 1)).toBe("auto");
  });

  it("falls back to Auto for an invalid stored value, garbage, or unavailable or throwing storage", () => {
    expect(readLayoutMode(memoryStorage({ [LAYOUT_KEY]: JSON.stringify({ 1: "diagonal" }) }), 1)).toBe("auto");
    expect(readLayoutMode(memoryStorage({ [LAYOUT_KEY]: JSON.stringify({ 1: 3 }) }), 1)).toBe("auto");
    expect(readLayoutMode(memoryStorage({ [LAYOUT_KEY]: "{nope" }), 1)).toBe("auto");
    expect(readLayoutMode(memoryStorage({ [LAYOUT_KEY]: "[]" }), 1)).toBe("auto");
    expect(readLayoutMode(undefined, 1)).toBe("auto");
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readLayoutMode(throwing, 1)).toBe("auto");
    expect(() => writeLayoutMode(throwing, 1, "rows")).not.toThrow();
    expect(() => writeLayoutMode(undefined, 1, "rows")).not.toThrow();
  });
});

describe("choices saved under the earlier names", () => {
  it("reads the old horizontal as columns and vertical as rows", () => {
    expect(readLayoutMode(memoryStorage({ [LAYOUT_KEY]: JSON.stringify({ 1: "horizontal", 2: "vertical" }) }), 1)).toBe("columns");
    expect(readLayoutMode(memoryStorage({ [LAYOUT_KEY]: JSON.stringify({ 1: "horizontal", 2: "vertical" }) }), 2)).toBe("rows");
  });
});

describe("segmented control keys", () => {
  it("moves with arrows (wrapping), Home and End", () => {
    expect(modeForKey("auto", "ArrowRight")).toBe("rows");
    expect(modeForKey("columns", "ArrowRight")).toBe("auto");
    expect(modeForKey("auto", "ArrowLeft")).toBe("columns");
    expect(modeForKey("rows", "ArrowUp")).toBe("auto");
    expect(modeForKey("rows", "Home")).toBe("auto");
    expect(modeForKey("auto", "End")).toBe("columns");
    expect(modeForKey("auto", "a")).toBeNull();
});
});

describe("card order and drop slots", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1 }));

  // Three cards 100 wide / 50 tall: left to right at x = 0, 110, 220; stacked at y = 0, 60, 120.
  const strip: Rect[] = [0, 110, 220].map((left) => ({ left, top: 0, width: 100, height: 50 }));
  const stack: Rect[] = [0, 60, 120].map((top) => ({ left: 0, top, width: 100, height: 50 }));

  it("takes the task slot from X midpoints in Vertical", () => {
    expect(taskSlot("rows", strip, { x: 10, y: 999 })).toBe(0);
    expect(taskSlot("rows", strip, { x: 49, y: 0 })).toBe(0);
    expect(taskSlot("rows", strip, { x: 51, y: 0 })).toBe(1);
    expect(taskSlot("rows", strip, { x: 170, y: 0 })).toBe(2);
    expect(taskSlot("rows", strip, { x: 900, y: 0 })).toBe(3);
    expect(taskSlot("rows", [], { x: 5, y: 5 })).toBe(0);
  });

  it("keeps Y midpoints for stacked cards in Horizontal", () => {
    expect(taskSlot("columns", stack, { x: 999, y: 10 })).toBe(0);
    expect(taskSlot("columns", stack, { x: 0, y: 30 })).toBe(1);
    expect(taskSlot("columns", stack, { x: 0, y: 500 })).toBe(3);
  });

  it("maps a slot among the visible cards back to the full order with filters on", () => {
    const all = ids(5);
    // Cards 2 and 4 are hidden: the strip shows 1, 3 and 5.
    const visible = [all[0]!, all[2]!, all[4]!];
    const rects: Rect[] = [0, 110, 220].map((left) => ({ left, top: 0, width: 100, height: 50 }));
    const full = (x: number) => toFullIndex(all, visible, taskSlot("rows", rects, { x, y: 0 }));
    expect(full(10)).toBe(0);
    expect(full(120)).toBe(2); // before card 3
    expect(full(260)).toBe(4); // before card 5
    expect(full(900)).toBe(5); // after the last one
  });

  it("takes the phase slot from Y midpoints in Vertical and X midpoints in Horizontal", () => {
    const row: Rect = { left: 0, top: 100, width: 800, height: 200 };
    expect(phaseSlot("rows", 2, row, { x: 700, y: 150 })).toBe(2);
    expect(phaseSlot("rows", 2, row, { x: 10, y: 250 })).toBe(3);
    expect(phaseSlot("rows", 2, row, { x: 10, y: 200 })).toBe(2);
    const col: Rect = { left: 100, top: 0, width: 300, height: 800 };
    expect(phaseSlot("columns", 1, col, { x: 150, y: 700 })).toBe(1);
    expect(phaseSlot("columns", 1, col, { x: 350, y: 10 })).toBe(2);
  });
});

describe("phase menu labels", () => {
  it("says Move left / Move right across and Move up / Move down in rows", () => {
    expect(phaseMoveLabels("columns")).toEqual({ back: "Move left", forward: "Move right" });
    expect(phaseMoveLabels("rows")).toEqual({ back: "Move up", forward: "Move down" });
  });
});

describe("vertical dependency links", () => {
  const row = (top: number, bottom: number) => ({ left: 24, right: 800, top, bottom, anchorY: top + 22 });

  it("runs straight down the gap between neighbouring rows", () => {
    const r = routeLinkVertical(row(0, 200), row(236, 400), true, 0);
    expect(r.points).toEqual([
      { x: 52, y: 200 },
      { x: 52, y: 236 },
    ]);
    expect(r.glyph).toEqual({ x: 52, y: 218 });
  });

  it("routes links that skip rows up the gutter beside them", () => {
    const r = routeLinkVertical(row(0, 200), row(472, 700), false, 1);
    expect(r.points[1]!.x).toBeLessThan(24);
    expect(r.points[1]!.x).toBe(r.points[2]!.x);
    expect(r.points[0]).toEqual({ x: 24, y: 22 });
    expect(r.points[3]).toEqual({ x: 24, y: 494 });
  });
});
