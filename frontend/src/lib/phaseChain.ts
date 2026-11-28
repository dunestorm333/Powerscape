/*
 * Pure geometry for phase dependency chains in the focus view: the rope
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

/** Clearance between a column and a routed link, on the sides and above, in px. */
const ROUTE_INSET = 12;
/** Vertical spacing between stacked routing lanes above the columns, in px (fits a chain). */
const LANE_STEP = 8;

export interface RoutedLink {
  /** SVG path, in container coordinates. */
  d: string;
  /** The path's corners as a polyline (ignoring the small rounding), for breaking it apart. */
  points: Point[];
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
    // Straight across the gap, with a right-angle jog halfway when the headers sit at different heights.
    const points = orthogonalRoute({ x: source.right, y: sy }, "right", { x: target.left, y: ty }, "left", 0);
    return { d: polylinePath(points), points, glyph: pointAlong(points, 0.5) };
  }
  const laneY = Math.min(source.top, target.top) - ROUTE_INSET - lane * LANE_STEP;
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
  const points = [
    { x: source.right, y: sy },
    { x: x1, y: sy },
    { x: x1, y: laneY },
    { x: x2, y: laneY },
    { x: x2, y: ty },
    { x: target.left, y: ty },
  ];
  return { d, points, glyph: { x: (x1 + x2) / 2, y: laneY } };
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

/** Points every `step` px along a polyline, from its start to its end (both included). */
export function samplePolyline(points: readonly Point[], step: number): Point[] {
  if (points.length === 0) return [];
  const out: Point[] = [{ ...points[0] }];
  let carry = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const p = points[i];
    const q = points[i + 1];
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    let at = step - carry;
    while (at <= len) {
      out.push({ x: p.x + ((q.x - p.x) * at) / len, y: p.y + ((q.y - p.y) * at) / len });
      at += step;
    }
    carry = len - (at - step);
  }
  const last = points[points.length - 1];
  const tail = out[out.length - 1];
  if (Math.hypot(last.x - tail.x, last.y - tail.y) > step / 3) out.push({ ...last });
  return out;
}

/** A link flying off a broken chain. */
export interface ChainPiece extends ChainLinkShape {
  vx: number;
  vy: number;
  /** Degrees per second. */
  spin: number;
}

/**
 * A connector broken at `at`: the hairline becomes chain links that burst away from the
 * break, the nearest fastest, each half thrown toward its own end and kicked upward, spinning.
 * `random` is injectable for tests.
 */
export function breakChain(path: readonly Point[], at: Point, random: () => number = Math.random): ChainPiece[] {
  // A short connector (neighbouring columns) still breaks into a handful of links.
  let length = 0;
  for (let i = 0; i < path.length - 1; i++) length += Math.hypot(path[i + 1].x - path[i].x, path[i + 1].y - path[i].y);
  const step = Math.max(1.5, Math.min(LINK_PITCH, length / 10));
  return chainLinkShapes(samplePolyline(path, step)).map((link) => {
    const dx = link.x - at.x;
    const dy = link.y - at.y;
    const d = Math.hypot(dx, dy) || 1;
    const speed = (260 + random() * 200) / (1 + d / 90);
    return {
      ...link,
      // Full-size links even where the connector was sampled finely.
      length: Math.max(link.length, LINK_PITCH + 6),
      vx: (dx / d) * speed + (random() - 0.5) * 80,
      vy: (dy / d) * speed * 0.4 - 160 - random() * 220,
      spin: (random() - 0.5) * 900,
    };
  });
}

/**
 * Moves the pieces of a broken chain under gravity by `dt` seconds, in small substeps so a slow
 * frame doesn't leave them behind the fade.
 */
export function stepPieces(pieces: ChainPiece[], dt: number, gravity = 1500): void {
  let left = Math.min(dt, 0.25);
  while (left > 0) {
    const t = Math.min(left, 1 / 60);
    left -= t;
    for (const p of pieces) {
      p.vy += gravity * t;
      p.vx *= 0.99;
      p.x += p.vx * t;
      p.y += p.vy * t;
      p.angle += p.spin * t;
    }
  }
}

/** Where a phase row sits in the canvas content in the rows layout (px, relative to the scrolling container). */
export interface RowBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Height of the header's title row, where routed links attach. */
  anchorY: number;
}

/** How far in from a phase's left edge the link down to the next line runs, in px. */
const ROW_ANCHOR_X = 28;
/** Half the gap between phases (gap-6 on the canvas), where links run between them, in px. */
const HALF_GAP = 12;

/** True when two boxes sit on the same line of the wrapped rows layout. */
function sameLine(a: RowBox, b: RowBox): boolean {
  return Math.abs(a.top - b.top) < 1;
}

/**
 * A connector in the rows layout, where phases pack left to right and wrap onto further lines.
 * Phases on the same line are linked as columns are (`routeLink`: across the gap, or over the
 * tops of the phases between). Neighbours on different lines get a link from the predecessor's
 * bottom down into the gap above the dependent's line, across, and into its top. Any other pair
 * runs out of the predecessor's left edge into the gap beside it, up into the gap above its line,
 * along to the gutter at the canvas's left (`gutter`, the lines' left edge), down to the gap above
 * the dependent's line, along to the gap beside the dependent and into its left edge, so it never
 * crosses task cards. `lane` stacks routed links that overlap.
 */
export function routeLinkWrapped(source: RowBox, target: RowBox, adjacent: boolean, lane: number, gutter: number): RoutedLink {
  if (sameLine(source, target)) return routeLink(source, target, adjacent, lane);
  if (adjacent && target.top >= source.bottom) {
    const x1 = source.left + ROW_ANCHOR_X;
    const x2 = target.left + ROW_ANCHOR_X;
    const gapY = target.top - HALF_GAP;
    const points = corners([
      { x: x1, y: source.bottom },
      { x: x1, y: gapY },
      { x: x2, y: gapY },
      { x: x2, y: target.top },
    ]);
    return { d: polylinePath(points), points, glyph: pointAlong(points, 0.5) };
  }
  const shift = lane * LANE_STEP;
  const laneX = gutter - HALF_GAP - shift;
  const sx = source.left - HALF_GAP + Math.min(shift, HALF_GAP - 4);
  const tx = target.left - HALF_GAP + Math.min(shift, HALF_GAP - 4);
  const sGap = source.top - HALF_GAP - shift;
  const tGap = target.top - HALF_GAP - shift;
  const points = corners([
    { x: source.left, y: source.anchorY },
    { x: sx, y: source.anchorY },
    { x: sx, y: sGap },
    { x: laneX, y: sGap },
    { x: laneX, y: tGap },
    { x: tx, y: tGap },
    { x: tx, y: target.anchorY },
    { x: target.left, y: target.anchorY },
  ]);
  return { d: polylinePath(points), points, glyph: { x: laneX, y: (sGap + tGap) / 2 } };
}

// ---- Right-angle routes ----

/** Which way a chain leaves (or enters) the edge it is attached to. */
export type RouteSide = "left" | "right";

/** How far a route runs straight out of an edge before it may turn. */
export const ROUTE_STUB = 16;

/** Drops points that repeat or sit in the middle of a straight run, keeping the corners. */
export function corners(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out.at(-1);
    if (last && Math.abs(last.x - p.x) < 0.5 && Math.abs(last.y - p.y) < 0.5) continue;
    const prev = out.at(-2);
    if (last && prev && ((Math.abs(prev.x - last.x) < 0.5 && Math.abs(last.x - p.x) < 0.5) || (Math.abs(prev.y - last.y) < 0.5 && Math.abs(last.y - p.y) < 0.5))) {
      out[out.length - 1] = { ...p };
      continue;
    }
    out.push({ ...p });
  }
  return out;
}

/**
 * A right-angle route between two edge points: straight horizontal and vertical runs that turn at
 * right angles, so a chain is easy to trace and runs through the gaps rather than across items.
 * `a` leaves its edge towards `aSide`, `b` is entered from `bSide`. Facing edges meet with one jog
 * halfway between them; edges on the same side are joined round the outside; edges facing away
 * from each other go out, along the middle between them, and back in.
 */
export function orthogonalRoute(a: Point, aSide: RouteSide, b: Point, bSide: RouteSide, stub = ROUTE_STUB): Point[] {
  const out = (p: Point, side: RouteSide) => p.x + (side === "right" ? stub : -stub);
  const ax = out(a, aSide);
  const bx = out(b, bSide);
  if (aSide === bSide) {
    const x = aSide === "right" ? Math.max(ax, bx) : Math.min(ax, bx);
    return corners([a, { x, y: a.y }, { x, y: b.y }, b]);
  }
  // Facing each other with room between: one vertical run halfway.
  if (aSide === "right" ? bx >= ax : bx <= ax) {
    const mid = (a.x + b.x) / 2;
    return corners([a, { x: mid, y: a.y }, { x: mid, y: b.y }, b]);
  }
  // Facing away: out of each edge, joined along the middle between them.
  const midY = (a.y + b.y) / 2;
  return corners([a, { x: ax, y: a.y }, { x: ax, y: midY }, { x: bx, y: midY }, { x: bx, y: b.y }, b]);
}

/** The point `t` (0 to 1) of the way along a polyline, by length. */
export function pointAlong(points: readonly Point[], t: number): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  const lengths = points.slice(1).map((q, i) => Math.hypot(q.x - points[i]!.x, q.y - points[i]!.y));
  let left = lengths.reduce((s, l) => s + l, 0) * t;
  for (let i = 0; i < lengths.length; i++) {
    const len = lengths[i]!;
    if (left <= len && len > 0) {
      const p = points[i]!;
      const q = points[i + 1]!;
      return { x: p.x + ((q.x - p.x) * left) / len, y: p.y + ((q.y - p.y) * left) / len };
    }
    left -= len;
  }
  return { ...points[points.length - 1]! };
}

/** An SVG path along a polyline. */
export function polylinePath(points: readonly Point[]): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`).join(" ");
}

/**
 * The flow arrow from the last phase on a line of the rows layout to the first phase on the next
 * line, so the reading order carries on past the wrap: out of the earlier phase's right edge at its
 * title row, down the gap or margin beside it to the gap above the next line, back along that gap,
 * and down into the next phase's top, ending at its edge (where the arrowhead goes).
 */
export function wrapArrowRoute(from: RowBox, to: RowBox): Point[] {
  const outX = from.right + HALF_GAP;
  const gapY = to.top - HALF_GAP;
  const inX = to.left + ROW_ANCHOR_X;
  return corners([
    { x: from.right, y: from.anchorY },
    { x: outX, y: from.anchorY },
    { x: outX, y: gapY },
    { x: inX, y: gapY },
    { x: inX, y: to.top },
  ]);
}
