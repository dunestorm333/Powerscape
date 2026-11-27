import type { DependencyDTO } from "@powerscape/shared";
import { animate } from "motion/react";
import { memo, useEffect, useRef, useState } from "react";
import { barSpring } from "../../lib/animations";
import { orthogonalRoute, polylinePath, samplePolyline, type Point } from "../../lib/phaseChain";
import { CHAIN_PITCH, ChainPath } from "../projects/chain/ChainLinkShape";

// Theme tokens, so the metal reads on both the dark and light roadmap.
const LIGHT = "var(--color-zinc-400)";
const DARK = "var(--color-zinc-800)";

export interface Ends {
  predX: number;
  predEnd: number;
  succX: number;
  succEnd: number;
  y1: number;
  y2: number;
}

/**
 * The right-angle route between the bars: finish → start by default, or between starts (SS) or
 * ends (FF). Straight runs are easier to follow than curves and keep to the gaps between bars.
 */
export function routeFor(type: DependencyDTO["type"], e: Ends): Point[] {
  if (type === "SS") return orthogonalRoute({ x: e.predX, y: e.y1 }, "left", { x: e.succX - 1, y: e.y2 }, "left", 24);
  if (type === "FF") return orthogonalRoute({ x: e.predEnd, y: e.y1 }, "right", { x: e.succEnd + 1, y: e.y2 }, "right", 24);
  return orthogonalRoute({ x: e.predEnd, y: e.y1 }, "right", { x: e.succX - 1, y: e.y2 }, "left");
}

const lerpEnds = (a: Ends, b: Ends, t: number): Ends => ({
  predX: a.predX + (b.predX - a.predX) * t,
  predEnd: a.predEnd + (b.predEnd - a.predEnd) * t,
  succX: a.succX + (b.succX - a.succX) * t,
  succEnd: a.succEnd + (b.succEnd - a.succEnd) * t,
  y1: a.y1 + (b.y1 - a.y1) * t,
  y2: a.y2 + (b.y2 - a.y2) * t,
});

/**
 * A project-to-project dependency on the roadmap, drawn as a small taut chain along the link's
 * right-angle route (the same links as the focus view's phase chains), with a ring on each bar it's attached
 * to. When bars move, the chain follows with the bars' spring. `y1`/`y2` are the bars' centres.
 * Its link glyph (Remove link) is drawn above the bars by ChainLinkGlyph.
 */
export const DependencyChain = memo(function DependencyChain({
  dependency: d,
  predX,
  predWidth,
  succX,
  succWidth,
  y1,
  y2,
  instantly,
  onHover,
}: {
  dependency: DependencyDTO;
  predX: number;
  predWidth: number;
  succX: number;
  succWidth: number;
  y1: number;
  y2: number;
  instantly: boolean;
  /** The pointer moved onto or off the chain, to reveal its link glyph. */
  onHover?: (hovering: boolean) => void;
}) {
  const target: Ends = { predX, predEnd: predX + predWidth, succX, succEnd: succX + succWidth, y1, y2 };
  const [ends, setEnds] = useState(target);
  const shown = useRef(target);
  const key = `${target.predX},${target.predEnd},${target.succX},${target.succEnd},${y1},${y2}`;

  useEffect(() => {
    const from = shown.current;
    const set = (e: Ends) => {
      shown.current = e;
      setEnds(e);
    };
    if (instantly) {
      set(target);
      return;
    }
    const controls = animate(0, 1, { ...barSpring, onUpdate: (t) => set(lerpEnds(from, target, t)) });
    return () => controls.stop();
    // `key` stands for the target geometry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, instantly]);

  const route = routeFor(d.type, ends);
  const lag = d.lagDays ? ` ${d.lagDays > 0 ? "+" : ""}${d.lagDays}d` : "";

  return (
    <g data-dependency={d.id} onPointerEnter={() => onHover?.(true)} onPointerLeave={() => onHover?.(false)}>
      {/* A wide invisible stroke along the chain, so hovering near it reveals the glyph. */}
      <path d={polylinePath(route)} fill="none" stroke="transparent" strokeWidth={14} />
      <title>{`${d.type}${lag}`}</title>
      <ChainPath points={samplePolyline(route, CHAIN_PITCH)} light={LIGHT} dark={DARK} />
      {[route[0]!, route.at(-1)!].map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={2.4} fill={DARK} stroke={LIGHT} strokeWidth={1.2} />
      ))}
    </g>
  );
});
