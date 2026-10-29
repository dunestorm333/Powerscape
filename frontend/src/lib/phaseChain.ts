/*
 * Pure geometry for phase dependency chains in the focus view (PROJECT_PLAN.md §3.6): the rope
 * simulation behind the chain dragged from a phase handle, and the routing of the compact links
 * drawn between phase columns once phases are connected.
 */

export interface Point {
  x: number;
  y: number;
}

/** A Verlet rope: points with their previous positions; the first and last are pinned. */
export interface Rope {
  points: { x: number; y: number; px: number; py: number }[];
}

/** Centre-to-centre distance of the chain's links, in px. */
export const LINK_PITCH = 9;

/** How many points a rope spanning `distance` uses: one per link, at least a short chain. */
export function ropePointCount(distance: number): number {
  return Math.max(4, Math.min(120, Math.round(distance / LINK_PITCH) + 2));
}

/** A rope lying straight from `a` to `b`. */
export function createRope(a: Point, b: Point): Rope {
  const n = ropePointCount(Math.hypot(b.x - a.x, b.y - a.y));
  return {
    points: Array.from({ length: n }, (_, i) => {
      const t = i / (n - 1);
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      return { x, y, px: x, py: y };
    }),
  };
}

export interface RopeStep {
  /** Seconds since the last step (clamped, so a stalled frame doesn't explode the rope). */
  dt: number;
  /**
   * Rope length as a multiple of the anchor-to-end distance: above 1 it sags, 1 pulls it tight.
   */
  slack: number;
  gravity?: number;
  /**
   * How hard (0–1 per step) the rope is pulled toward the straight line between its ends, for a
   * chain snapping tight. Constraints alone can't fully beat gravity on a taut rope.
   */
  pull?: number;
  /** Velocity kept per step (0–1): lower settles faster, higher sways longer. */
  damping?: number;
  iterations?: number;
}

/**
 * Advances the rope one frame with both ends pinned (`a` the handle, `b` the pointer). The chain
 * grows or loses links at the pointer end as the distance changes, so it lengthens and shortens
 * with the drag, and its segment length stretches to keep the requested slack.
 */
export function stepRope(rope: Rope, a: Point, b: Point, step: RopeStep): void {
  const { slack, pull = 0, gravity = 1400, damping = 0.965, iterations = 14 } = step;
  const dt = Math.min(step.dt, 1 / 30);
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  const pts = rope.points;

  // Grow or shrink at the pointer end.
  const want = ropePointCount(distance);
  while (pts.length < want) {
    const last = pts[pts.length - 1];
    pts.splice(pts.length - 1, 0, { ...last });
  }
  while (pts.length > want) pts.splice(pts.length - 2, 1);

  const segment = (Math.max(distance, 1) * slack) / (pts.length - 1);

  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const vx = (p.x - p.px) * damping;
    const vy = (p.y - p.py) * damping;
    p.px = p.x;
    p.py = p.y;
    p.x += vx;
    p.y += vy + gravity * dt * dt;
  }

  const first = pts[0];
  const last = pts[pts.length - 1];
  for (let k = 0; k < iterations; k++) {
    first.x = first.px = a.x;
    first.y = first.py = a.y;
    last.x = last.px = b.x;
    last.y = last.py = b.y;
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i];
      const q = pts[i + 1];
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const d = Math.hypot(dx, dy) || 0.0001;
      const diff = (d - segment) / d;
      // Pinned ends don't move: their neighbour takes the whole correction.
      const wp = i === 0 ? 0 : i + 1 === pts.length - 1 ? 1 : 0.5;
      const wq = i === 0 ? 1 : i + 1 === pts.length - 1 ? 0 : 0.5;
      p.x += dx * diff * wp;
      p.y += dy * diff * wp;
      q.x -= dx * diff * wq;
      q.y -= dy * diff * wq;
    }
  }

  if (pull > 0) {
    for (let i = 1; i < pts.length - 1; i++) {
      const t = i / (pts.length - 1);
      const p = pts[i];
      p.x += (a.x + (b.x - a.x) * t - p.x) * pull;
      p.y += (a.y + (b.y - a.y) * t - p.y) * pull;
    }
  }
}

/** Positions of a straight chain from `a` to `b`, for reduced motion (no sag or sway). */
export function straightChain(a: Point, b: Point): Point[] {
  const n = ropePointCount(Math.hypot(b.x - a.x, b.y - a.y));
  return Array.from({ length: n }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / (n - 1), y: a.y + ((b.y - a.y) * i) / (n - 1) }));
}

/** One link of a drawn chain: centred between two rope points, along their direction. */
export interface ChainLinkShape {
  x: number;
  y: number;
  /** Degrees. */
  angle: number;
  length: number;
  /** Links alternate between seen face-on (an open ring) and edge-on (a bar). */
  faceOn: boolean;
}

export function chainLinkShapes(points: readonly Point[]): ChainLinkShape[] {
  const links: ChainLinkShape[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p = points[i];
    const q = points[i + 1];
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    links.push({
      x: (p.x + q.x) / 2,
      y: (p.y + q.y) / 2,
      angle: (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI,
      // Each link overlaps its neighbours, like interlocked rings.
      length: d + 6,
      faceOn: i % 2 === 0,
    });
  }
  return links;
}

/** Where a phase column sits in the canvas content (px, relative to the scrolling container). */
export interface ColumnBox {
  left: number;
  right: number;
  top: number;
  /** Height of the header's title row, where links attach. */
  anchorY: number;
}

/** Gap between a column's edge and the lane a routed link climbs up, in px. */
const ROUTE_INSET = 8;
/** Vertical spacing between stacked routing lanes above the columns, in px. */
const LANE_STEP = 5;

export interface RoutedLink {
  /** SVG path, in container coordinates. */
  d: string;
  /** Where the link's glyph sits. */
  glyph: Point;
}

/**
 * The compact connector from the predecessor column's right edge to the dependent column's left
 * edge. Neighbouring columns get a short straight link in the gap between them; any other pair is
 * routed up the gap, over the tops of the columns in between (never across task cards), and down
 * into the dependent's left edge. `lane` stacks routed links that overlap.
 */
export function routeLink(source: ColumnBox, target: ColumnBox, adjacent: boolean, lane: number): RoutedLink {
  const sy = source.anchorY;
  const ty = target.anchorY;
  if (adjacent && target.left >= source.right) {
    const glyph = { x: (source.right + target.left) / 2, y: (sy + ty) / 2 };
    return { d: `M${source.right},${sy} L${target.left},${ty}`, glyph };
  }
  const laneY = Math.min(source.top, target.top) - 6 - lane * LANE_STEP;
  const x1 = source.right + ROUTE_INSET;
  const x2 = target.left - ROUTE_INSET;
  const r = 4;
  const dir = x2 >= x1 ? 1 : -1;
  const d = [
    `M${source.right},${sy}`,
    `H${x1 - r}`,
    `Q${x1},${sy} ${x1},${sy - r}`,
    `V${laneY + r}`,
    `Q${x1},${laneY} ${x1 + r * dir},${laneY}`,
    `H${x2 - r * dir}`,
    `Q${x2},${laneY} ${x2},${laneY + r}`,
    `V${ty - r}`,
    `Q${x2},${ty} ${x2 + r},${ty}`,
    `H${target.left}`,
  ].join(" ");
  return { d, glyph: { x: (x1 + x2) / 2, y: laneY } };
}

/**
 * Routing lanes for links that skip columns: each gets the lowest lane not used by a routed link
 * whose span (in phase order) overlaps it, shorter spans first so they sit closest to the columns.
 */
export function assignLanes(spans: readonly { id: number; from: number; to: number }[]): Map<number, number> {
  const sorted = [...spans]
    .map((s) => ({ ...s, lo: Math.min(s.from, s.to), hi: Math.max(s.from, s.to) }))
    .sort((a, b) => a.hi - a.lo - (b.hi - b.lo) || a.lo - b.lo);
  const placed: { lo: number; hi: number; lane: number }[] = [];
  const lanes = new Map<number, number>();
  for (const s of sorted) {
    let lane = 0;
    while (placed.some((p) => p.lane === lane && p.lo < s.hi && s.lo < p.hi)) lane++;
    placed.push({ lo: s.lo, hi: s.hi, lane });
    lanes.set(s.id, lane);
  }
  return lanes;
}
