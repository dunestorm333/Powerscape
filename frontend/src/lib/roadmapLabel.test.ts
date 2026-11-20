import { describe, expect, it } from "vitest";
import {
  clampLabelWidth,
  DEFAULT_LABEL_COLUMN,
  LABEL_COLLAPSED_W,
  LABEL_KEY,
  LABEL_MAX_W,
  LABEL_MIN_W,
  readLabelColumn,
  shownLabelWidth,
  writeLabelColumn,
} from "./roadmapLabel";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

describe("roadmap project column", () => {
  it("never gets narrower than the minimum or wider than the maximum", () => {
    expect(clampLabelWidth(50)).toBe(LABEL_MIN_W);
    expect(clampLabelWidth(9999)).toBe(LABEL_MAX_W);
    expect(clampLabelWidth(300.4)).toBe(300);
  });

  it("shows a narrow strip when collapsed and its width otherwise", () => {
    expect(shownLabelWidth({ width: 320, collapsed: true })).toBe(LABEL_COLLAPSED_W);
    expect(shownLabelWidth({ width: 320, collapsed: false })).toBe(320);
  });

  it("remembers the width and collapsed state per user", () => {
    const s = memoryStorage();
    expect(readLabelColumn(s, 1)).toEqual(DEFAULT_LABEL_COLUMN);
    writeLabelColumn(s, 1, { width: 360, collapsed: true });
    expect(readLabelColumn(s, 1)).toEqual({ width: 360, collapsed: true });
    expect(readLabelColumn(s, 2)).toEqual(DEFAULT_LABEL_COLUMN);
  });

  it("falls back to the default for garbage, out-of-range widths or throwing storage", () => {
    expect(readLabelColumn(memoryStorage({ [LABEL_KEY]: "{nope" }), 1)).toEqual(DEFAULT_LABEL_COLUMN);
    expect(readLabelColumn(memoryStorage({ [LABEL_KEY]: JSON.stringify({ 1: { width: 10 } }) }), 1)).toEqual({ width: LABEL_MIN_W, collapsed: false });
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readLabelColumn(throwing, 1)).toEqual(DEFAULT_LABEL_COLUMN);
    expect(() => writeLabelColumn(throwing, 1, DEFAULT_LABEL_COLUMN)).not.toThrow();
  });
});
