import { describe, expect, it } from "vitest";
import { CENTRED_GAP, CENTRED_MAX_WIDTH, CENTRED_MIN_WIDTH, centredSearchBox } from "./searchPlacement";

describe("centredSearchBox", () => {
  it("centres the box at its widest when the header has plenty of room", () => {
    const box = centredSearchBox({ left: 0, right: 1600 }, 300, 1400);
    expect(box).toEqual({ left: 800 - CENTRED_MAX_WIDTH / 2, width: CENTRED_MAX_WIDTH });
  });

  it("narrows to keep clear of the nearer side's content", () => {
    // 700 is the centre; the breadcrumb ends 300 px before it.
    const box = centredSearchBox({ left: 0, right: 1400 }, 400, 1300)!;
    expect(box.width).toBe(2 * (300 - CENTRED_GAP));
    expect(box.left).toBe(400 + CENTRED_GAP);
    expect(box.left + box.width).toBeLessThanOrEqual(1300 - CENTRED_GAP);
  });

  it("gives up below its minimum width, so the box stays anchored", () => {
    expect(centredSearchBox({ left: 0, right: 1000 }, 400, 900)).toBeNull();
    const justFits = 500 - CENTRED_MIN_WIDTH / 2 - CENTRED_GAP;
    expect(centredSearchBox({ left: 0, right: 1000 }, justFits, 1000)?.width).toBe(CENTRED_MIN_WIDTH);
    expect(centredSearchBox({ left: 0, right: 1000 }, justFits + 1, 1000)).toBeNull();
  });
});
