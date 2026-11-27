import { corners, type Point, type RouteSide } from "../../../lib/phaseChain";

/** A box on the canvas, in the overlay's coordinates. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** What a blocker chain must keep clear of: every phase column (or row) with its header, and every card. */
export interface RouteScene {
  phases: { box: Box; header: Box | null }[];
  cards: Box[];
  /** The visible area; the route stays inside it. */
  bounds: Box;
}

/** One end of a chain: the box it attaches to (a card, or a phase column), at height `y`. */
export interface RouteEnd {
  box: Box;
  y: number;
  /** A phase column rather than a card: it sits in the gutters, so its stub is longer. */
  phase: boolean;
}

/** Half the gap between two cards (gap-4). */
const CARD_LANE = 8;
/** Half the gap between two columns or rows (gap-6), and the canvas's padding around them. */
const PHASE_LANE = 12;
/** What a turn costs, in pixels of length: fewer corners read better than a slightly shorter run. */
const BEND = 40;

const inside = (outer: Box, inner: Box) =>
  inner.left >= outer.left - 1 && inner.right <= outer.right + 1 && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1;

/** Whether a horizontal or vertical segment runs through a box's interior (touching its edge is fine). */
function crosses(a: Point, b: Point, r: Box): boolean {
  if (a.y === b.y) {
    const [x1, x2] = a.x < b.x ? [a.x, b.x] : [b.x, a.x];
    return a.y > r.top + 0.5 && a.y < r.bottom - 0.5 && Math.max(x1, r.left) < Math.min(x2, r.right) - 0.5;
  }
  const [y1, y2] = a.y < b.y ? [a.y, b.y] : [b.y, a.y];
  return a.x > r.left + 0.5 && a.x < r.right - 0.5 && Math.max(y1, r.top) < Math.min(y2, r.bottom) - 0.5;
}

const strictlyIn = (p: Point, r: Box) => p.x > r.left + 0.5 && p.x < r.right - 0.5 && p.y > r.top + 0.5 && p.y < r.bottom - 0.5;

const uniq = (values: number[]) => [...new Set(values.map((v) => Math.round(v * 2) / 2))].sort((a, b) => a - b);

/** A tiny binary heap of [cost, state] pairs, cheapest first. */
class Heap {
  private items: [number, number][] = [];
  get size() {
    return this.items.length;
  }
  push(item: [number, number]) {
    const a = this.items;
    a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p]![0] <= a[i]![0]) break;
      [a[p], a[i]] = [a[i]!, a[p]!];
      i = p;
    }
  }
  pop(): [number, number] {
    const a = this.items;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l]![0] < a[m]![0]) m = l;
        if (r < a.length && a[r]![0] < a[m]![0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
}

/**
 * The cheapest right-angle path from `s` (leaving horizontally towards `sDir`) to `e` (arriving
 * horizontally towards `eDir`) along the canvas's lanes, through no obstacle. Null when there is none.
 */
function search(s: Point, sDir: number, e: Point, eDir: number, xs: number[], ys: number[], obstacles: Box[], bounds: Box) {
  const xi = new Map(xs.map((x, i) => [x, i]));
  const yi = new Map(ys.map((y, i) => [y, i]));
  const key = (p: Point) => Math.round(p.x * 2) / 2;
  const keyY = (p: Point) => Math.round(p.y * 2) / 2;
  const si = xi.get(key(s));
  const sj = yi.get(keyY(s));
  const ei = xi.get(key(e));
  const ej = yi.get(keyY(e));
  if (si === undefined || sj === undefined || ei === undefined || ej === undefined) return null;
  const W = xs.length;
  const H = ys.length;
  const at = (i: number, j: number): Point => ({ x: xs[i]!, y: ys[j]! });
  const open = (i: number, j: number) => {
    const p = at(i, j);
    if (p.x < bounds.left || p.x > bounds.right || p.y < bounds.top || p.y > bounds.bottom) return false;
    return !obstacles.some((r) => strictlyIn(p, r));
  };
  if (!open(si, sj) || !open(ei, ej)) return null;
  // Directions: 0 right, 1 down, 2 left, 3 up.
  const DX = [1, 0, -1, 0];
  const DY = [0, 1, 0, -1];
  const state = (i: number, j: number, d: number) => ((j * W + i) << 2) | d;
  const best = new Map<number, number>();
  const from = new Map<number, number>();
  const heap = new Heap();
  const start = state(si, sj, sDir);
  best.set(start, 0);
  heap.push([0, start]);
  const clear = new Map<number, boolean>();
  let end: number | null = null;
  while (heap.size > 0) {
    const [cost, st] = heap.pop();
    if (cost > (best.get(st) ?? Infinity)) continue;
    const d = st & 3;
    const cell = st >> 2;
    const i = cell % W;
    const j = Math.floor(cell / W);
    if (i === ei && j === ej) {
      if (d === eDir) {
        end = st;
        break;
      }
      // Arriving the wrong way round: turn into the end, at a bend's cost.
      const turned = state(i, j, eDir);
      const c = cost + BEND * (d === (eDir + 2) % 4 ? 2 : 1);
      if (c < (best.get(turned) ?? Infinity)) {
        best.set(turned, c);
        from.set(turned, st);
        heap.push([c, turned]);
      }
      continue;
    }
    for (let nd = 0; nd < 4; nd++) {
      if (nd === (d + 2) % 4) continue;
      const ni = i + DX[nd]!;
      const nj = j + DY[nd]!;
      if (ni < 0 || nj < 0 || ni >= W || nj >= H || !open(ni, nj)) continue;
      const edge = nd < 2 ? (j * W + i) * 2 + (nd === 0 ? 0 : 1) : (nj * W + ni) * 2 + (nd === 2 ? 0 : 1);
      let ok = clear.get(edge);
      if (ok === undefined) {
        const a = at(i, j);
        const b = at(ni, nj);
        ok = !obstacles.some((r) => crosses(a, b, r));
        clear.set(edge, ok);
      }
      if (!ok) continue;
      const a = at(i, j);
      const b = at(ni, nj);
      const c = cost + Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + (nd === d ? 0 : BEND);
      const next = state(ni, nj, nd);
      if (c < (best.get(next) ?? Infinity)) {
        best.set(next, c);
        from.set(next, st);
        heap.push([c, next]);
      }
    }
  }
  if (end === null) return null;
  const path: Point[] = [];
  for (let st: number | undefined = end; st !== undefined; st = from.get(st)) {
    const cell = st >> 2;
    path.push(at(cell % W, Math.floor(cell / W)));
  }
  return { cost: best.get(end)!, path: path.reverse() };
}

/**
 * A blocker chain's right-angle route that goes around cards and phases, never through them: out
 * of a side of each end, then along the gaps between cards, the gutters between columns (or rows)
 * and the lane around them. A column that holds neither end is passed whole; inside a column that
 * holds an end, the chain keeps clear of its header and its other cards. Null when no such route
 * fits on screen, so the caller can fall back to a direct one.
 */
export function routeAround(scene: RouteScene, a: RouteEnd, b: RouteEnd): Point[] | null {
  const holds = (box: Box) => [a, b].some((end) => !end.phase && inside(box, end.box));
  const own = scene.phases.filter((p) => holds(p.box));
  const obstacles: Box[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of scene.phases) {
    xs.push(p.box.left - PHASE_LANE, p.box.right + PHASE_LANE);
    ys.push(p.box.top - PHASE_LANE, p.box.bottom + PHASE_LANE);
    if (own.includes(p)) {
      if (p.header) {
        obstacles.push(p.header);
        ys.push(p.header.bottom + CARD_LANE);
      }
    } else {
      obstacles.push(p.box);
    }
  }
  for (const card of scene.cards) {
    // Cards in another phase are behind that phase's box already.
    if (scene.phases.some((p) => !own.includes(p) && inside(p.box, card))) continue;
    obstacles.push(card);
    xs.push(card.left - CARD_LANE, card.right + CARD_LANE);
    ys.push(card.top - CARD_LANE, card.bottom + CARD_LANE);
  }

  const stub = (end: RouteEnd) => (end.phase ? PHASE_LANE : CARD_LANE);
  const sides: [RouteSide, RouteSide][] = [
    ["right", "left"],
    ["left", "right"],
    ["right", "right"],
    ["left", "left"],
  ];
  let best: { cost: number; points: Point[] } | null = null;
  for (const [as, bs] of sides) {
    const s: Point = { x: as === "right" ? a.box.right : a.box.left, y: a.y };
    const e: Point = { x: bs === "right" ? b.box.right : b.box.left, y: b.y };
    const s2: Point = { x: s.x + (as === "right" ? stub(a) : -stub(a)), y: s.y };
    const e2: Point = { x: e.x + (bs === "right" ? stub(b) : -stub(b)), y: e.y };
    const found = search(
      s2,
      as === "right" ? 0 : 2,
      e2,
      bs === "right" ? 2 : 0,
      uniq([...xs, s2.x, e2.x]),
      uniq([...ys, s2.y, e2.y]),
      obstacles,
      scene.bounds,
    );
    if (!found) continue;
    const cost = found.cost + Math.abs(s2.x - s.x) + Math.abs(e2.x - e.x);
    if (!best || cost < best.cost) best = { cost, points: corners([s, ...found.path, e]) };
  }
  return best?.points ?? null;
}

/** A chain control a blocker chain passes under: a round link glyph, or a square handle. */
export interface Hole {
  x: number;
  y: number;
  width: number;
  height: number;
  round: boolean;
}

/**
 * The area chains may be drawn in: the whole overlay less a hole for each chain control, so a chain
 * passes beneath the control and the control still takes the pointer. Holes are cut with even-odd.
 */
export function clipOutside(holes: readonly Hole[], width: number, height: number): string {
  const pad = 1.5;
  const parts = [`M0,0 H${width} V${height} H0 Z`];
  for (const h of holes) {
    if (h.round) {
      const r = Math.max(h.width, h.height) / 2 + pad;
      const cx = h.x + h.width / 2;
      const cy = h.y + h.height / 2;
      parts.push(`M${cx - r},${cy} a${r},${r} 0 1,0 ${2 * r},0 a${r},${r} 0 1,0 ${-2 * r},0 Z`);
    } else {
      parts.push(`M${h.x - pad},${h.y - pad} h${h.width + 2 * pad} v${h.height + 2 * pad} h${-(h.width + 2 * pad)} Z`);
    }
  }
  return parts.join(" ");
}

