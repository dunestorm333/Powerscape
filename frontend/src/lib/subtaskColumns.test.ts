import { describe, expect, it } from "vitest";
import { subtaskSplit, subtaskSlot } from "./subtaskColumns";

describe("subtaskSplit", () => {
  it("has no second column in vertical phases, or with four sub-tasks or fewer", () => {
    expect(subtaskSplit("columns", 12)).toBeNull();
    expect(subtaskSplit("rows", 4)).toBeNull();
    expect(subtaskSplit("rows", 0)).toBeNull();
  });

  it("starts the second column after the card's first four", () => {
    expect(subtaskSplit("rows", 5)).toBe(4);
    expect(subtaskSplit("rows", 20)).toBe(4);
  });
});

describe("subtaskSlot", () => {
  const row = (left: number, top: number) => ({ left, top, width: 100, height: 20 });

  it("is the top-to-bottom slot with one column", () => {
    const rects = [row(0, 0), row(0, 20), row(0, 40)];
    expect(subtaskSlot(rects, { x: -50, y: 5 })).toBe(0);
    expect(subtaskSlot(rects, { x: 50, y: 25 })).toBe(1);
    expect(subtaskSlot(rects, { x: 50, y: 100 })).toBe(3);
    expect(subtaskSlot([], { x: 0, y: 0 })).toBe(0);
  });

  it("follows the column under the pointer, filled top to bottom then left to right", () => {
    // Column one holds 0-3, column two 4-5.
    const rects = [row(0, 0), row(0, 20), row(0, 40), row(0, 60), row(124, 0), row(124, 20)];
    expect(subtaskSlot(rects, { x: 50, y: 25 })).toBe(1);
    expect(subtaskSlot(rects, { x: 50, y: 75 })).toBe(4);
    expect(subtaskSlot(rects, { x: 150, y: 5 })).toBe(4);
    expect(subtaskSlot(rects, { x: 150, y: 25 })).toBe(5);
    expect(subtaskSlot(rects, { x: 150, y: 70 })).toBe(6);
    // In the gap, the nearer column.
    expect(subtaskSlot(rects, { x: 104, y: 5 })).toBe(0);
    expect(subtaskSlot(rects, { x: 120, y: 5 })).toBe(4);
  });
});
