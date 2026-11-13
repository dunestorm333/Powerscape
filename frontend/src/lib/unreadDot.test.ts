import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PROJECT_COLORS } from "./animations";
import { TAG_SWATCHES } from "./tags";
import { hueOf, isRedHue, UNREAD_DOT_CLASSES, UNREAD_DOT_INK, unreadDotTone } from "./unreadDot";

/*
 * Phase 6.17: the unread-comments dot swaps to the theme's ink with a red ring when the colour
 * around it (a project's colour, or the accent on My board) is red, rose or pink.
 */

const RED = "#ef4444";
const ROSE = "#f43f5e";
const PINK = "#ec4899";

describe("isRedHue", () => {
  it("counts the palette's red, rose and pink as red", () => {
    for (const c of [RED, ROSE, PINK]) expect(isRedHue(c), c).toBe(true);
  });

  it("doesn't count orange, amber, purples, blues, greens or greys", () => {
    for (const c of ["#f97316", "#f59e0b", "#eab308", "#8b5cf6", "#a855f7", "#6366f1", "#3b82f6", "#22c55e", "#64748b", "#808080", "#ffffff", "#000000"]) {
      expect(isRedHue(c), c).toBe(false);
    }
  });

  it("treats only red, rose and pink of the project and tag palettes as red", () => {
    expect(PROJECT_COLORS.filter((c) => isRedHue(c))).toEqual([PINK, ROSE]);
    expect(TAG_SWATCHES.filter((c) => isRedHue(c))).toEqual([RED, PINK]);
  });

  it("is false for nothing or garbage, and reads short hex", () => {
    expect(isRedHue(null)).toBe(false);
    expect(isRedHue(undefined)).toBe(false);
    expect(isRedHue("red")).toBe(false);
    expect(isRedHue("#f00")).toBe(true);
    expect(hueOf("#00ff00")?.hue).toBeCloseTo(120);
  });
});

describe("unreadDotTone", () => {
  it("is ink beside a red accent or project colour, red otherwise", () => {
    for (const c of [RED, ROSE, PINK]) expect(unreadDotTone(c)).toBe("ink");
    for (const c of ["#6366f1", "#f97316", null]) expect(unreadDotTone(c)).toBe("red");
  });

  it("paints a red dot with a surface ring and an ink dot with a red ring", () => {
    expect(UNREAD_DOT_CLASSES.red).toContain("bg-red-500");
    expect(UNREAD_DOT_CLASSES.red).toContain("ring-zinc-900");
    expect(UNREAD_DOT_CLASSES.ink).toContain("bg-zinc-50");
    expect(UNREAD_DOT_CLASSES.ink).toContain("ring-red-500");
  });

  it("resolves the ink to white in the dark theme and near-black in the light one", () => {
    // zinc-50 is Tailwind's near-white in the dark theme (the default scale); the light theme
    // overrides it in index.css with the near-black end of the scale.
    const css = readFileSync(new URL("../styles/index.css", import.meta.url), "utf8");
    const start = css.indexOf(':root[data-theme="light"] {');
    const light = css.slice(start, css.indexOf("}", start));
    expect(light).toContain(`--color-zinc-50: ${UNREAD_DOT_INK.light};`);
    const lightness = (c: string) => Number(/oklch\(([\d.]+)%/.exec(c)![1]);
    expect(lightness(UNREAD_DOT_INK.dark)).toBeGreaterThan(95);
    expect(lightness(UNREAD_DOT_INK.light)).toBeLessThan(20);
    // The red is the same in both themes: the light theme doesn't remap it.
    expect(light).not.toContain("--color-red-500");
  });
});
