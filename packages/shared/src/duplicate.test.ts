import { describe, expect, it } from "vitest";
import { copyTitle, TASK_TITLE_MAX } from "./duplicate.js";

describe("copyTitle", () => {
  it("appends (copy)", () => {
    expect(copyTitle("Write spec")).toBe("Write spec (copy)");
  });
  it("truncates long titles to the limit", () => {
    const out = copyTitle("x".repeat(TASK_TITLE_MAX));
    expect(out).toHaveLength(TASK_TITLE_MAX);
    expect(out.endsWith("x (copy)")).toBe(true);
  });
});
