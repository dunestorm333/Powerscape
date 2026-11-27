/*
 * Where a dragged chain can land, the rope behind it, and the routing of compact links.
 */
import { describe, expect, it } from "vitest";
import { assignLanes, breakChain, chainLinkShapes, createRope, orthogonalRoute, pointAlong, routeLink, samplePolyline, stepPieces, stepRope, type ColumnBox } from "./phaseChain";
import { chainTargets } from "./phaseDependencies";

const phases = [1, 2, 3, 4].map((id) => ({ id, name: `P${id}` }));
const dep = (id: number, sourcePhaseId: number, targetPhaseId: number) => ({ id, sourcePhaseId, targetPhaseId });

describe("chainTargets", () => {
  it("allows every other phase when nothing is linked", () => {
    const t = chainTargets(1, phases, []);
    expect(t.get(1)).toBe("the chain starts here");
    expect([2, 3, 4].map((id) => t.get(id))).toEqual([null, null, null]);
  });

  it("rules out phases that already depend on the source", () => {
    expect(chainTargets(1, phases, [dep(1, 1, 2)]).get(2)).toBe("already depends on P1");
  });

  it("rules out links that would create a loop, directly or through other phases", () => {
    const t = chainTargets(3, phases, [dep(1, 1, 2), dep(2, 2, 3)]);
    expect(t.get(1)).toBe("P3 already depends on this phase");
    expect(t.get(2)).toBe("P3 already depends on this phase");
    expect(t.get(4)).toBeNull();
  });

  it("lets a phase link to one it is only indirectly related to downstream", () => {
    expect(chainTargets(1, phases, [dep(1, 1, 2), dep(2, 2, 3)]).get(3)).toBeNull();
  });
});

describe("rope", () => {
  it("keeps both ends pinned and sags below the line between them", () => {
    const a = { x: 0, y: 0 };
    const b = { x: 200, y: 0 };
    const rope = createRope(a, b);
    for (let i = 0; i < 120; i++) stepRope(rope, a, b, { dt: 1 / 60, slack: 1.1 });
    const pts = rope.points;
    expect(pts[0]).toMatchObject(a);
    expect(pts[pts.length - 1]).toMatchObject(b);
    expect(pts[Math.floor(pts.length / 2)].y).toBeGreaterThan(10);
  });

  it("pulls straight when tightened", () => {
    const a = { x: 0, y: 0 };
    const b = { x: 200, y: 0 };
    const rope = createRope(a, b);
    for (let i = 0; i < 120; i++) stepRope(rope, a, b, { dt: 1 / 60, slack: 1, pull: 0.3 });
    expect(Math.max(...rope.points.map((p) => Math.abs(p.y)))).toBeLessThan(3);
  });

  it("gains links as the drag lengthens and loses them as it shortens", () => {
    const a = { x: 0, y: 0 };
    const rope = createRope(a, { x: 50, y: 0 });
    const short = rope.points.length;
    stepRope(rope, a, { x: 400, y: 0 }, { dt: 1 / 60, slack: 1.1 });
    expect(rope.points.length).toBeGreaterThan(short);
    stepRope(rope, a, { x: 50, y: 0 }, { dt: 1 / 60, slack: 1.1 });
    expect(rope.points.length).toBe(short);
  });

  it("alternates face-on and edge-on links along the chain", () => {
    const links = chainLinkShapes([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }]);
    expect(links.map((l) => l.faceOn)).toEqual([true, false]);
    expect(links[0]).toMatchObject({ x: 5, y: 0, angle: 0 });
  });
});

describe("routeLink", () => {
  const col = (left: number): ColumnBox => ({ left, right: left + 100, top: 20, anchorY: 42 });

  it("draws neighbouring columns as a short straight link in the gap", () => {
    const r = routeLink(col(0), col(116), true, 0);
    expect(r.d).toBe("M100,42 L116,42");
    expect(r.glyph).toEqual({ x: 108, y: 42 });
  });

  it("routes links that skip columns over their tops, stacked by lane", () => {
    const r0 = routeLink(col(0), col(232), false, 0);
    const r1 = routeLink(col(0), col(232), false, 1);
    expect(r0.glyph.y).toBeLessThan(20);
    expect(r1.glyph.y).toBeLessThan(r0.glyph.y);
    expect(r0.d.startsWith("M100,42")).toBe(true);
    expect(r0.d.endsWith("H232")).toBe(true);
  });

  it("gives overlapping routed links separate lanes, and disjoint ones the same", () => {
    const lanes = assignLanes([
      { id: 1, from: 0, to: 2 },
      { id: 2, from: 0, to: 3 },
      { id: 3, from: 3, to: 5 },
    ]);
    expect(lanes.get(1)).toBe(0);
    expect(lanes.get(2)).toBe(1);
    expect(lanes.get(3)).toBe(0);
  });
});

describe("breaking a link", () => {
  it("samples a polyline evenly around its corners, keeping both ends", () => {
    const pts = samplePolyline([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 5);
    expect(pts).toEqual([
      { x: 0, y: 0 },
      { x: 5, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 5 },
      { x: 10, y: 10 },
    ]);
  });

  it("throws each half of the chain toward its own end, upward, then lets it fall", () => {
    const pieces = breakChain([{ x: 0, y: 0 }, { x: 200, y: 0 }], { x: 100, y: 0 }, () => 0.5);
    expect(pieces.length).toBeGreaterThan(10);
    const left = pieces.filter((p) => p.x < 90);
    const right = pieces.filter((p) => p.x > 110);
    expect(left.every((p) => p.vx < 0)).toBe(true);
    expect(right.every((p) => p.vx > 0)).toBe(true);
    expect(pieces.every((p) => p.vy < 0)).toBe(true);
    for (let i = 0; i < 60; i++) stepPieces(pieces, 1 / 60);
    expect(pieces.every((p) => p.vy > 0)).toBe(true);
  });

  it("returns the corners of the path it draws", () => {
    const col = (left: number): ColumnBox => ({ left, right: left + 100, top: 20, anchorY: 42 });
    expect(routeLink(col(0), col(116), true, 0).points).toEqual([{ x: 100, y: 42 }, { x: 116, y: 42 }]);
    expect(routeLink(col(0), col(232), false, 0).points).toHaveLength(6);
  });
});

describe("orthogonalRoute", () => {
  const isRightAngled = (pts: { x: number; y: number }[]) =>
    pts.slice(1).every((q, i) => q.x === pts[i]!.x || q.y === pts[i]!.y);

  it("runs straight between edges at the same height", () => {
    expect(orthogonalRoute({ x: 0, y: 10 }, "right", { x: 100, y: 10 }, "left")).toEqual([{ x: 0, y: 10 }, { x: 100, y: 10 }]);
  });

  it("jogs once halfway between facing edges", () => {
    const r = orthogonalRoute({ x: 0, y: 10 }, "right", { x: 100, y: 60 }, "left");
    expect(r).toEqual([{ x: 0, y: 10 }, { x: 50, y: 10 }, { x: 50, y: 60 }, { x: 100, y: 60 }]);
  });

  it("goes round the outside of edges on the same side", () => {
    const r = orthogonalRoute({ x: 100, y: 10 }, "right", { x: 80, y: 60 }, "right", 20);
    expect(r).toEqual([{ x: 100, y: 10 }, { x: 120, y: 10 }, { x: 120, y: 60 }, { x: 80, y: 60 }]);
  });

  it("doubles back along the middle when the target lies behind the source", () => {
    const r = orthogonalRoute({ x: 100, y: 0 }, "right", { x: 40, y: 40 }, "left", 16);
    expect(r).toEqual([{ x: 100, y: 0 }, { x: 116, y: 0 }, { x: 116, y: 20 }, { x: 24, y: 20 }, { x: 24, y: 40 }, { x: 40, y: 40 }]);
    expect(isRightAngled(r)).toBe(true);
  });
});

describe("pointAlong", () => {
  it("finds a point by length along a polyline", () => {
    const pts = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 30 }];
    expect(pointAlong(pts, 0.5)).toEqual({ x: 10, y: 10 });
    expect(pointAlong(pts, 1)).toEqual({ x: 10, y: 30 });
  });
});
