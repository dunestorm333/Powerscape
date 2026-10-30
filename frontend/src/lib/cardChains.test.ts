import { describe, expect, it } from "vitest";
import { chainedWith, chainPairs, linkedLabel, routeCardChain, type CardBox } from "./cardChains";

const box = (id: number, groupId: number | null, lane: number, top: number): CardBox => ({
  id, groupId, lane, left: lane * 300, right: lane * 300 + 250, top, bottom: top + 100,
});

describe("chainPairs", () => {
  it("joins a group's visible cards in canvas order, one chain per consecutive pair", () => {
    const pairs = chainPairs([box(3, 1, 1, 0), box(1, 1, 0, 200), box(2, 1, 0, 0), box(9, null, 0, 400)]);
    expect(pairs.map((p) => [p.a.id, p.b.id])).toEqual([[2, 1], [1, 3]]);
  });
  it("draws nothing for a group with one visible card", () => {
    expect(chainPairs([box(1, 5, 0, 0), box(2, 6, 1, 0)])).toEqual([]);
  });
  it("keeps groups apart", () => {
    expect(chainPairs([box(1, 1, 0, 0), box(2, 2, 0, 120), box(3, 1, 1, 0), box(4, 2, 1, 0)]).length).toBe(2);
  });
});

describe("routeCardChain", () => {
  it("runs a short vertical chain between neighbours in a lane", () => {
    const pts = routeCardChain({ a: box(1, 1, 0, 0), b: box(2, 1, 0, 106) }, 4.6);
    expect(new Set(pts.map((p) => p.x)).size).toBe(1);
    expect(pts[0].y).toBeLessThan(100);
    expect(pts.at(-1)!.y).toBeGreaterThan(106);
  });
  it("curves from the left card's right edge to the right card's left edge across lanes", () => {
    const pts = routeCardChain({ a: box(2, 1, 1, 0), b: box(1, 1, 0, 50) }, 4.6);
    expect(pts[0].x).toBe(250);
    expect(Math.abs(pts.at(-1)!.x - 300)).toBeLessThan(2);
  });
  it("bows out round the side for distant cards of one lane", () => {
    const pts = routeCardChain({ a: box(1, 1, 0, 0), b: box(2, 1, 0, 400) }, 4.6);
    expect(Math.max(...pts.map((p) => p.x))).toBeGreaterThan(250);
  });
});

describe("helpers", () => {
  it("finds the other ends of a card's chains", () => {
    const pairs = chainPairs([box(1, 1, 0, 0), box(2, 1, 1, 0), box(3, 1, 2, 0)]);
    expect([...chainedWith(pairs, 2)].sort()).toEqual([1, 3]);
    expect([...chainedWith(pairs, 1)]).toEqual([2]);
  });
  it("words the label", () => {
    expect(linkedLabel(["A"])).toBe("Linked with 1 other card: A");
    expect(linkedLabel(["A", "B"])).toBe("Linked with 2 other cards: A, B");
  });
});
