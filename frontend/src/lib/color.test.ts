import { describe, expect, it } from "vitest";
import { contrastText, relativeLuminance, tint } from "./color";

describe("colour helpers", () => {
  it("computes relative luminance", () => {
    expect(relativeLuminance("#ffffff")).toBeCloseTo(1);
    expect(relativeLuminance("#000000")).toBeCloseTo(0);
  });

  it("picks readable text for project colours", () => {
    expect(contrastText("#6366f1")).toBe("#ffffff"); // indigo
    expect(contrastText("#3b82f6")).toBe("#09090b"); // mid blue: dark text has more contrast
    expect(contrastText("#8b5cf6")).toBe("#ffffff"); // violet: mid-dark, light text preferred
    expect(contrastText("#eab308")).toBe("#09090b"); // yellow
    expect(contrastText("#22c55e")).toBe("#09090b"); // green
  });
});

describe("tint", () => {
  it("mixes a colour toward white", () => {
    expect(tint("#6366f1", 0)).toBe("#6366f1");
    expect(tint("#6366f1", 1)).toBe("#ffffff");
    expect(tint("#000000", 0.5)).toBe("#808080");
    expect(tint("#ff0000", 0.25)).toBe("#ff4040");
  });
});
