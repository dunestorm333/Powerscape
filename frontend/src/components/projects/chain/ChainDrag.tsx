import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ShiftOutcome } from "../../../hooks/usePhaseShift";
import { chainLinkShapes, createRope, stepRope, straightChain, type Point } from "../../../lib/phaseChain";
import { ChainLinkShape } from "./ChainLinkShape";

/** Distance from the canvas edge (px) where dragging a chain starts scrolling it. */
const EDGE = 56;
const MAX_SCROLL = 16;

type Mode = "drag" | "connect" | "vanish" | "retract";

/** How a chain finds and snaps to what it can link to; phases and projects each supply one. */
export interface ChainTargeting {
  /** The handle the chain hangs from, on screen. */
  anchor: () => Point | null;
  /** The target under a screen point, if any. */
  targetAt: (p: Point) => number | null;
  /** Where the chain end snaps on a target, given where the chain hangs from. */
  snapPoint: (id: number, from: Point) => Point | null;
  canLink: (id: number) => boolean;
  /** The scrolling area to auto-scroll near its edges. */
  scroller: () => HTMLElement | null;
}

/** The first element under `p` (or an ancestor) with `attr`, as a number. */
export function idUnder(p: Point, attr: string): number | null {
  for (const el of document.elementsFromPoint(p.x, p.y)) {
    const hit = el.closest(`[${attr}]`);
    if (hit) return Number(hit.getAttribute(attr));
  }
  return null;
}

/** Centre of an element on screen. */
export function centreOf(selector: string): Point | null {
  const el = document.querySelector(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/**
 * The chain dragged from a handle (§3.6), for phases in the focus view and projects on the
 * roadmap: a rope of interlocking links from the handle to the pointer that sags, sways and
 * lengthens with the drag, drawn above everything but dialogs. Over a target it can link to, it
 * snaps tight to it; dropping there calls `onDrop` and the chain pulls tight and fades into the
 * link, while a cancelled, invalid or empty drop (or Esc) retracts it into its handle. With
 * reduced motion it is a straight chain with no sag, sway or retract.
 */
export function ChainDrag({
  sourceId,
  targeting,
  start,
  onOver,
  onDrop,
  onDone,
}: {
  /** What the chain is dragged from (never shown as an invalid target). */
  sourceId: number;
  targeting: ChainTargeting;
  /** The pointer when the drag began. */
  start: Point;
  onOver: (id: number | null) => void;
  /** Called for a drop on a target the chain can link to; resolves once confirmed or cancelled. */
  onDrop: (targetId: number) => Promise<ShiftOutcome>;
  /** The chain has retracted or vanished and can be removed. */
  onDone: () => void;
}) {
  const reduced = useReducedMotion() ?? false;
  const [frame, setFrame] = useState<{ points: Point[]; opacity: number; tone: "idle" | "valid" | "invalid" }>({
    points: [],
    opacity: 1,
    tone: "idle",
  });

  // Everything the animation loop reads lives in refs, so it never restarts mid-drag.
  const latest = useRef({ targeting, onOver, onDrop, onDone, reduced });
  latest.current = { targeting, onOver, onDrop, onDone, reduced };

  useEffect(() => {
    const anchor0 = latest.current.targeting.anchor() ?? start;
    const rope = createRope(anchor0, start);
    let pointer = start;
    let end = start;
    let mode: Mode = "drag";
    let over: number | null = null;
    let target: number | null = null;
    let opacity = 1;
    let fadeStart = 0;
    let last = performance.now();
    let raf = 0;

    const canLink = (id: number | null) => id !== null && latest.current.targeting.canLink(id);
    const snapPoint = (id: number, from: Point) => latest.current.targeting.snapPoint(id, from);
    const targetUnder = (p: Point) => latest.current.targeting.targetAt(p);

    const finish = () => {
      cancelAnimationFrame(raf);
      latest.current.onDone();
    };

    function release(e?: PointerEvent) {
      if (mode !== "drag") return;
      if (e) pointer = { x: e.clientX, y: e.clientY };
      const id = targetUnder(pointer);
      latest.current.onOver(null);
      if (id !== null && canLink(id)) {
        mode = "connect";
        target = id;
        void latest.current.onDrop(id).then((outcome) => {
          mode = outcome === "applied" ? "vanish" : "retract";
          fadeStart = performance.now();
        });
      } else {
        mode = "retract";
      }
    }

    const onMove = (e: PointerEvent) => {
      pointer = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => release(e);
    // Ahead of the focus panel's own Esc handling, so Esc only drops the chain.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || mode !== "drag") return;
      e.preventDefault();
      e.stopPropagation();
      latest.current.onOver(null);
      mode = "retract";
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey, true);
    document.body.style.cursor = "grabbing";
    document.body.style.userSelect = "none";

    function tick(now: number) {
      const dt = (now - last) / 1000;
      last = now;
      const { reduced } = latest.current;
      const anchor = latest.current.targeting.anchor() ?? anchor0;
      // About 40px of spare chain: short chains hang loosely, long ones only gently.
      let slack = 1 + Math.max(0.03, Math.min(0.14, 40 / Math.max(1, Math.hypot(end.x - anchor.x, end.y - anchor.y))));

      if (mode === "drag") {
        // Scroll when the pointer nears an edge of the scrolling area.
        const scroller = latest.current.targeting.scroller();
        if (scroller) {
          const r = scroller.getBoundingClientRect();
          const push = (at: number, lo: number, hi: number) =>
            Math.max(-1, Math.min(1, at < lo + EDGE ? -(1 - (at - lo) / EDGE) : at > hi - EDGE ? 1 - (hi - at) / EDGE : 0));
          scroller.scrollLeft += push(pointer.x, r.left, r.right) * MAX_SCROLL;
          scroller.scrollTop += push(pointer.y, r.top, r.bottom) * MAX_SCROLL;
        }
        const id = targetUnder(pointer);
        if (id !== over) {
          over = id;
          latest.current.onOver(id);
        }
        const snap = canLink(over) ? snapPoint(over!, anchor) : null;
        if (snap) slack = 1.0;
        end = reduced ? (snap ?? pointer) : lerp(end, snap ?? pointer, snap ? 0.35 : 0.6);
      } else if (mode === "connect" || mode === "vanish") {
        slack = 1.0;
        const snap = target !== null ? snapPoint(target, anchor) : null;
        if (snap) end = reduced ? snap : lerp(end, snap, 0.35);
        if (mode === "vanish") {
          opacity = reduced ? 0 : Math.max(0, 1 - (now - fadeStart) / 260);
          if (opacity === 0) return finish();
        }
      } else {
        // Retract: reel the end back into the handle.
        end = lerp(end, anchor, 0.22);
        if (reduced || Math.hypot(end.x - anchor.x, end.y - anchor.y) < 3) return finish();
      }

      let points: Point[];
      if (reduced) {
        points = straightChain(anchor, end);
      } else {
        stepRope(rope, anchor, end, { dt, slack, pull: slack <= 1 ? 0.3 : 0 });
        points = rope.points.map((p) => ({ x: p.x, y: p.y }));
      }
      const tone = mode === "drag" && over !== null && over !== sourceId ? (canLink(over) ? "valid" : "invalid") : mode === "connect" || mode === "vanish" ? "valid" : "idle";
      setFrame({ points, opacity, tone });
      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey, true);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [sourceId, start]);

  const { points, opacity, tone } = frame;
  if (points.length < 2) return null;
  const light = tone === "valid" ? "#c7d2fe" : tone === "invalid" ? "#a1a1aa" : "#e4e4e7";
  const dark = tone === "valid" ? "#4338ca" : "#3f3f46";
  const links = chainLinkShapes(points);
  const head = points[0];
  const tail = points[points.length - 1];

  return createPortal(
    <svg
      className="pointer-events-none fixed inset-0 z-[38] h-full w-full overflow-visible"
      style={{ opacity, filter: "drop-shadow(0 3px 3px rgb(0 0 0 / 0.55))" }}
      aria-hidden
    >
      {/* Face-on rings first, edge-on bars over them, so the links read as interlocked. */}
      {links.filter((l) => l.faceOn).map((l, i) => <ChainLinkShape key={`f${i}`} link={l} light={light} dark={dark} />)}
      {links.filter((l) => !l.faceOn).map((l, i) => <ChainLinkShape key={`e${i}`} link={l} light={light} dark={dark} />)}
      <circle cx={head.x} cy={head.y} r={3.5} fill={dark} stroke={light} strokeWidth={1.5} />
      <circle cx={tail.x} cy={tail.y} r={4} fill={light} stroke={dark} strokeWidth={1.5} />
    </svg>,
    document.body,
  );
}
