import { describe, expect, it } from "vitest";
import type { Point } from "../../../lib/phaseChain";
import { clipOutside, routeAround, type Box, type RouteScene } from "./blockerRoute";

/** Three 240px columns 24px apart, as on the canvas, each with a 60px header. */
function column(index: number): { box: Box; header: Box } {
  const left = 24 + index * 264;
  return { box: { left, top: 24, right: left + 240, bottom: 700 }, header: { left, top: 24, right: left + 240, bottom: 84 } };
}
const card = (index: number, top: number, height = 100): Box => {
  const { box } = column(index);
  return { left: box.left + 16, top, right: box.right - 16, bottom: top + height };
};
const bounds: Box = { left: 0, top: 0, right: 900, bottom: 760 };

/** Whether any segment of the route runs through a box's interior. */
function hits(route: Point[], box: Box): boolean {
  return route.slice(1).some((b, i) => {
    const a = route[i]!;
    const [x1, x2] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
    const [y1, y2] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
    return x2 > box.left + 0.5 && x1 < box.right - 0.5 && y2 > box.top + 0.5 && y1 < box.bottom - 0.5;
  });
}

describe("a blocker chain's route", () => {
  it("goes around a column between a phase and the task waiting on it, not through it", () => {
    const target = card(2, 120);
    const scene: RouteScene = { phases: [0, 1, 2].map(column), cards: [card(1, 120), card(1, 240), target], bounds };
    const route = routeAround(scene, { box: column(0).box, y: 42, phase: true }, { box: target, y: target.top + 18, phase: false })!;
    expect(route).not.toBeNull();
    expect(route[0]).toEqual({ x: column(0).box.right, y: 42 });
    expect(route.at(-1)).toEqual({ x: target.left, y: target.top + 18 });
    expect(hits(route, column(1).box)).toBe(false);
    expect(hits(route, column(2).header)).toBe(false);
    // Every turn is a right angle.
    for (const [i, p] of route.slice(1).entries()) expect(p.x === route[i]!.x || p.y === route[i]!.y).toBe(true);
  });

  it("passes the cards between two tasks of one column by their side", () => {
    const top = card(0, 100);
    const middle = card(0, 216);
    const bottom = card(0, 332);
    const scene: RouteScene = { phases: [column(0)], cards: [top, middle, bottom], bounds };
    const route = routeAround(scene, { box: top, y: top.top + 18, phase: false }, { box: bottom, y: bottom.top + 18, phase: false })!;
    expect(hits(route, middle)).toBe(false);
    expect(hits(route, column(0).header)).toBe(false);
  });

  it("gives up when nothing fits on screen, so the caller draws a direct chain", () => {
    const a = card(0, 100);
    const b = card(2, 100);
    const scene: RouteScene = { phases: [0, 1, 2].map(column), cards: [a, b], bounds: { left: 30, top: 30, right: 800, bottom: 690 } };
    expect(routeAround(scene, { box: a, y: a.top + 18, phase: false }, { box: b, y: b.top + 18, phase: false })).toBeNull();
  });
});

describe("the area a blocker chain is drawn in", () => {
  it("is the whole overlay with a hole under each chain control, round for a link glyph", () => {
    const d = clipOutside(
      [
        { x: 100, y: 50, width: 16, height: 16, round: true },
        { x: 300, y: 80, width: 20, height: 20, round: false },
      ],
      800,
      600,
    );
    const parts = d.split(/(?=M)/).map((p) => p.trim());
    expect(parts[0]).toBe("M0,0 H800 V600 H0 Z");
    // The glyph's hole is a circle around its centre, a little wider than it.
    expect(parts[1]).toBe("M98.5,58 a9.5,9.5 0 1,0 19,0 a9.5,9.5 0 1,0 -19,0 Z");
    expect(parts[2]).toBe("M298.5,78.5 h23 v23 h-23 Z");
  });
});
