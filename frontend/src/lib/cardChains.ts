import { sampleCubic, samplePolyline, type Cubic, type Point } from "./phaseChain";

/** A visible top-level card on the canvas, measured in the scrolling canvas's content space. */
export interface CardBox {
  id: number;
  /** The card's link group; cards without one never get a chain. */
  groupId: number | null;
  /** Position of the card's lane (phase column) on the canvas, left to right. */
  lane: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** One chain between two linked cards; `a` comes before `b` in canvas order. */
export interface CardPair {
  groupId: number;
  a: CardBox;
  b: CardBox;
}

/** Canvas order: lane by lane from the left, top to bottom within a lane. */
export function byCanvasPosition(x: CardBox, y: CardBox): number {
  return x.lane - y.lane || x.top - y.top || x.id - y.id;
}

/**
 * The chains to draw: for each link group, its visible cards in canvas order joined by consecutive
 * pairs (3 cards = 2 chains). A group with fewer than two visible cards draws nothing.
 */
export function chainPairs(cards: readonly CardBox[]): CardPair[] {
  const groups = new Map<number, CardBox[]>();
  for (const card of cards) {
    if (card.groupId === null) continue;
    groups.set(card.groupId, [...(groups.get(card.groupId) ?? []), card]);
  }
  const pairs: CardPair[] = [];
  for (const [groupId, members] of [...groups].sort((x, y) => x[0] - y[0])) {
    const ordered = [...members].sort(byCanvasPosition);
    for (let i = 0; i < ordered.length - 1; i++) pairs.push({ groupId, a: ordered[i], b: ordered[i + 1] });
  }
  return pairs;
}

/** Cards in the same lane further apart than this are joined by a curve round the side, not straight down. */
export const MAX_STRAIGHT_GAP = 24;
/** How far a vertical chain reaches over each card's edge, so it reads as hooked to both. */
const OVERLAP = 5;
const BULGE = 16;

/**
 * The path of the chain between two cards, as a polyline sampled every `step` px. Neighbours in a
 * lane get a short vertical chain between their edges; cards of different lanes get a curve from
 * the left card's right edge to the right card's left edge. Cards far apart in one lane bow out
 * round their right side instead of crossing the cards between them.
 */
export function routeCardChain(pair: Pick<CardPair, "a" | "b">, step: number): Point[] {
  const { a, b } = pair;
  if (a.lane === b.lane) {
    const gap = b.top - a.bottom;
    const x = (a.left + a.right) / 2;
    if (gap <= MAX_STRAIGHT_GAP) {
      return samplePolyline([{ x, y: a.bottom - OVERLAP }, { x, y: b.top + OVERLAP }], step);
    }
    const p0 = { x: a.right, y: a.bottom - OVERLAP * 2 };
    const p3 = { x: b.right, y: b.top + OVERLAP * 2 };
    const curve: Cubic = { p0, c1: { x: p0.x + BULGE * 2, y: p0.y }, c2: { x: p3.x + BULGE * 2, y: p3.y }, p3 };
    return sampleCubic(curve, step);
  }
  const [from, to] = a.lane < b.lane ? [a, b] : [b, a];
  const p0 = { x: from.right, y: (from.top + from.bottom) / 2 };
  const p3 = { x: to.left, y: (to.top + to.bottom) / 2 };
  const reach = Math.max(24, (p3.x - p0.x) / 2);
  return sampleCubic({ p0, c1: { x: p0.x + reach, y: p0.y }, c2: { x: p3.x - reach, y: p3.y }, p3 }, step);
}

/** The ids of the cards joined to `id` by a drawn chain (the other ends to highlight). */
export function chainedWith(pairs: readonly CardPair[], id: number): Set<number> {
  const out = new Set<number>();
  for (const { a, b } of pairs) {
    if (a.id === id) out.add(b.id);
    else if (b.id === id) out.add(a.id);
  }
  return out;
}

/** "Linked with 2 other cards: A, B" for the badge's tooltip and accessible name. */
export function linkedLabel(titles: readonly string[]): string {
  const n = titles.length;
  return `Linked with ${n} other card${n === 1 ? "" : "s"}: ${titles.join(", ")}`;
}
