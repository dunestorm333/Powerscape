import { describe, expect, it } from "vitest";
import { clampSheetWidth, DEFAULT_SHEET_WIDTH, MIN_SHEET_WIDTH, readSheetWidth, SHEET_WIDTH_KEY, writeSheetWidth } from "./sheetWidth";

describe("task panel width", () => {
  it("stays within its minimum and leaves the canvas room", () => {
    expect(clampSheetWidth(100, 1600)).toBe(MIN_SHEET_WIDTH);
    expect(clampSheetWidth(700, 1600)).toBe(700);
    expect(clampSheetWidth(1500, 1600)).toBe(1280);
    expect(clampSheetWidth(900, 500)).toBe(MIN_SHEET_WIDTH);
  });

  it("is remembered, and falls back when storage is empty, invalid or throws", () => {
    const data = new Map<string, string>();
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    expect(readSheetWidth(store)).toBe(DEFAULT_SHEET_WIDTH);
    writeSheetWidth(store, 640.4);
    expect(data.get(SHEET_WIDTH_KEY)).toBe("640");
    expect(readSheetWidth(store)).toBe(640);
    data.set(SHEET_WIDTH_KEY, "12");
    expect(readSheetWidth(store)).toBe(DEFAULT_SHEET_WIDTH);
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(readSheetWidth(broken)).toBe(DEFAULT_SHEET_WIDTH);
    expect(() => writeSheetWidth(broken, 600)).not.toThrow();
  });
});
