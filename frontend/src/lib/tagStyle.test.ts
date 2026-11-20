import { describe, expect, it } from "vitest";
import { contrastRatio, relativeLuminance } from "./color";
import { shade, tagChipStyle, tagGradientStops } from "./tagStyle";

const contrast = (a: string, b: string) => contrastRatio(relativeLuminance(a), relativeLuminance(b));
const stops = (s: ReturnType<typeof tagChipStyle>) =>
  /^linear-gradient\(90deg, (#[0-9a-f]{6}) 0%, #[0-9a-f]{6} 50%, (#[0-9a-f]{6}) 100%\)$/.exec(String(s.backgroundImage))!.slice(1);

describe("shade", () => {
  it("mixes toward black", () => {
    expect(shade("#ffffff", 0)).toBe("#ffffff");
    expect(shade("#ffffff", 0.5)).toBe("#808080");
    expect(shade("#6366f1", 1)).toBe("#000000");
    expect(shade("#6366f1", 2)).toBe("#000000");
  });
});

describe("tagChipStyle", () => {
  it("runs a left-to-right gradient through the tag colour", () => {
    const s = tagChipStyle("#6366f1");
    expect(s.backgroundColor).toBe("#6366f1");
    expect(s.backgroundImage).toMatch(/^linear-gradient\(90deg, #[0-9a-f]{6} 0%, #6366f1 50%, #[0-9a-f]{6} 100%\)$/);
    expect(s.color).toBe("#ffffff");
    expect(s.textShadow).toBeTruthy();
  });

  it("makes a wide, colourful ramp: the ends differ in hue and lightness", () => {
    const [left, right] = stops(tagChipStyle("#6366f1"));
    expect(left).not.toBe(right);
    expect(contrast(left!, right!)).toBeGreaterThan(1.8);
    const [l2, r2] = stops(tagChipStyle("#10b981"));
    expect(contrast(l2!, r2!)).toBeGreaterThan(1.5);
  });

  it("keeps the text readable on both ends, for light, dark, mid and grey colours", () => {
    for (const hex of ["#6366f1", "#10b981", "#eab308", "#ef4444", "#0ea5e9", "#000000", "#ffffff", "#64748b", "#fde68a"]) {
      const s = tagChipStyle(hex);
      const fg = String(s.color);
      const floor = fg === "#ffffff" ? 2.6 : 5;
      for (const end of tagGradientStops(hex, fg)) expect(contrast(end, fg)).toBeGreaterThanOrEqual(floor - 0.01);
    }
  });

  it("uses light text on dark and mid colours, dark text only on clearly light ones", () => {
    for (const hex of ["#6366f1", "#10b981", "#ef4444", "#0ea5e9", "#f97316", "#64748b", "#000000"]) {
      expect(tagChipStyle(hex).color).toBe("#ffffff");
    }
    for (const hex of ["#ffffff", "#fde68a", "#eab308", "#84cc16"]) expect(tagChipStyle(hex).color).toBe("#09090b");
  });

  it("gives light colours dark text and no text shadow", () => {
    const s = tagChipStyle("#ffffff");
    expect(s.color).toBe("#09090b");
    expect(s.textShadow).toBeUndefined();
    expect(s.boxShadow).toContain("inset 0 0 0 1px");
  });
});
