import { describe, expect, it } from "vitest";
import { canMoveBar } from "./moveLock";

describe("canMoveBar", () => {
  it("blocks drag and keyboard moves while locked, even for editable bars", () => {
    expect(canMoveBar(true, false)).toBe(true);
    expect(canMoveBar(true, true)).toBe(false);
    expect(canMoveBar(false, false)).toBe(false);
  });
});
