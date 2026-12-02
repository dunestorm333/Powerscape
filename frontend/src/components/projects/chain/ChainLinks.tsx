import { isPhaseComplete, type PhaseDependencyDTO, type PhaseDTO } from "@powerscape/shared";
import { Link2, Lock, Unlink, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLingeringHover } from "../../../hooks/useLingeringHover";
import { crossFade } from "../../../lib/animations";
import { assignLanes, routeLink, routeLinkWrapped, samplePolyline, type Point, type RoutedLink, type RowBox } from "../../../lib/phaseChain";
import { Menu } from "../../shared/Menu";
import { useCanvas } from "../canvasContext";
import { ChainBreak } from "./ChainBreak";
import { ChainPath, FINE_CHAIN } from "./ChainLinkShape";

/** The chain's colours: amber while the dependent waits, indigo once met, emerald as it unlocks. */
const TONES = {
  waiting: { light: "#fbbf24", hover: "#fde68a", dark: "#92400e" },
  linked: { light: "#a5b4fc", hover: "#e0e7ff", dark: "#3730a3" },
  unlocked: { light: "#6ee7b7", hover: "#6ee7b7", dark: "#065f46" },
};

/** Distance from the top of a column to its header's title row, where links attach. */
const ANCHOR_Y = 22;

interface DrawnLink {
  dep: PhaseDependencyDTO;
  source: PhaseDTO;
  target: PhaseDTO;
  route: RoutedLink;
  waiting: boolean;
}

/**
 * Column (or, in the rows layout, row) positions in the scrolling canvas's content, from layout offsets (unaffected by the
 * columns' entrance animation or by scrolling), re-measured whenever the canvas resizes.
 */
function useColumnBoxes(container: HTMLElement | null, deps: unknown[]): Map<number, RowBox> {
  const [boxes, setBoxes] = useState<Map<number, RowBox>>(new Map());
  useLayoutEffect(() => {
    if (!container) return;
    const measure = () => {
      const next = new Map<number, RowBox>();
      for (const col of container.querySelectorAll<HTMLElement>(":scope > [data-phase-col]")) {
        next.set(Number(col.dataset.phaseCol), {
          left: col.offsetLeft,
          right: col.offsetLeft + col.offsetWidth,
          top: col.offsetTop,
          bottom: col.offsetTop + col.offsetHeight,
          anchorY: col.offsetTop + ANCHOR_Y,
        });
      }
      setBoxes(next);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    for (const col of container.querySelectorAll(":scope > [data-phase-col]")) ro.observe(col);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [container, ...deps]);
  return boxes;
}

/**
 * Connected phase dependencies drawn on the canvas: a small taut chain (the roadmap's style)
 * from the predecessor's right edge to the dependent's left edge, with one chain-link glyph.
 * Links that skip columns are routed over the columns' tops. A link into a waiting phase carries a
 * lock (not just a colour), and a predecessor that completes flashes its outgoing links. Glyphs are
 * focusable; hovering or focusing one shows "B waits on A", and editors can open it to remove it.
 */
export function ChainLinks({ container }: { container: HTMLElement | null }) {
  const c = useCanvas();
  const reduced = useReducedMotion() ?? false;
  const asRows = c.layout === "rows";
  const boxes = useColumnBoxes(container, [c.phases, c.dependencies, c.layout]);
  // The chain under the pointer (or its glyph, or a focused glyph) is hot: brighter, with its glyph raised.
  const [hot, hoverLink] = useLingeringHover<number>();
  // The filter bar's Chains toggle: hidden chains fade out and stop taking the pointer.
  const hidden = c.filters.hideChains === true;
  // Shown again after being hidden, the chains fade straight back rather than waiting for the columns' entrance.
  const toggled = useRef(false);
  if (hidden) toggled.current = true;

  // Outgoing links of a predecessor that just completed get the brief unlock highlight.
  const wasComplete = useRef(new Map<number, boolean>());
  const [flashing, setFlashing] = useState<Set<number>>(new Set());
  useEffect(() => {
    const done = new Set<number>();
    for (const p of c.phases) {
      const complete = p.progress.total > 0 && isPhaseComplete(p.progress);
      if (wasComplete.current.get(p.id) === false && complete) done.add(p.id);
      wasComplete.current.set(p.id, complete);
    }
    if (done.size === 0) return;
    setFlashing(done);
    const t = setTimeout(() => setFlashing(new Set()), 1800);
    return () => clearTimeout(t);
  }, [c.phases]);

  const order = new Map(c.phases.map((p, i) => [p.id, i]));
  const byId = new Map(c.phases.map((p) => [p.id, p]));
  const valid = c.dependencies.filter((d) => byId.has(d.sourcePhaseId) && byId.has(d.targetPhaseId));
  const routed = valid.filter((d) => order.get(d.targetPhaseId)! !== order.get(d.sourcePhaseId)! + 1);
  const lanes = assignLanes(routed.map((d) => ({ id: d.id, from: order.get(d.sourcePhaseId)!, to: order.get(d.targetPhaseId)! })));

  // In rows, links between lines run down the canvas's left edge, just left of the lines.
  const gutter = Math.min(...[...boxes.values()].map((b) => b.left));
  const links: DrawnLink[] = [];
  for (const dep of valid) {
    const sb = boxes.get(dep.sourcePhaseId);
    const tb = boxes.get(dep.targetPhaseId);
    if (!sb || !tb) continue;
    const adjacent = order.get(dep.targetPhaseId)! === order.get(dep.sourcePhaseId)! + 1;
    const source = byId.get(dep.sourcePhaseId)!;
    const target = byId.get(dep.targetPhaseId)!;
    links.push({
      dep,
      source,
      target,
      route: asRows ? routeLinkWrapped(sb, tb, adjacent, lanes.get(dep.id) ?? 0, gutter) : routeLink(sb, tb, adjacent, lanes.get(dep.id) ?? 0),
      waiting: !isPhaseComplete(source.progress),
    });
  }
  // Keyboard order follows the canvas: left to right, then top to bottom (in rows, line by line).
  links.sort((a, b) => (asRows ? a.route.glyph.y - b.route.glyph.y || a.route.glyph.x - b.route.glyph.x : a.route.glyph.x - b.route.glyph.x || a.route.glyph.y - b.route.glyph.y));

  // A link removed while both its phases remain (Remove link, a chip's remove, an undo) breaks
  // apart where it was drawn. Links that go with a deleted phase just disappear.
  const drawn = useRef(new Map<number, DrawnLink>());
  const [breaks, setBreaks] = useState<{ key: number; path: Point[]; at: Point; waiting: boolean }[]>([]);
  useEffect(() => {
    if (reduced || !container || hidden) return;
    const ids = new Set(c.dependencies.map((d) => d.id));
    const phaseIds = new Set(c.phases.map((p) => p.id));
    const r = container.getBoundingClientRect();
    const toScreen = (p: Point) => ({ x: p.x + r.left - container.scrollLeft, y: p.y + r.top - container.scrollTop });
    const broken = [...drawn.current.values()]
      .filter((l) => !ids.has(l.dep.id) && phaseIds.has(l.source.id) && phaseIds.has(l.target.id))
      .map((l) => ({ key: performance.now() + l.dep.id, path: l.route.points.map(toScreen), at: toScreen(l.route.glyph), waiting: l.waiting }));
    if (broken.length > 0) setBreaks((b) => [...b, ...broken]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs only when the links change; phases and layout are read as they are then.
  }, [c.dependencies]);
  useEffect(() => {
    drawn.current = new Map(links.map((l) => [l.dep.id, l]));
  });

  const breaking = breaks.map((b) => (
    <ChainBreak key={b.key} path={b.path} at={b.at} tone={b.waiting ? "waiting" : "linked"} onDone={() => setBreaks((all) => all.filter((x) => x !== b))} />
  ));
  if (links.length === 0 || !container) return <>{breaking}</>;

  const dragging = c.chain !== null || c.drag?.kind === "phase";

  return (
    <>
      {breaking}
      <motion.div
        className={`pointer-events-none absolute top-0 left-0 z-10 h-full transition-opacity duration-200 ${dragging ? "opacity-40" : ""}`}
        // Only the width follows the content. Matching scrollHeight too would hold the canvas at its tallest ever height and make it scroll.
        style={{ width: asRows ? "100%" : container.scrollWidth }}
        data-chains={hidden ? "hidden" : "shown"}
        initial={{ opacity: 0 }}
        animate={
          hidden
            ? { opacity: 0, transitionEnd: { visibility: "hidden" }, transition: crossFade }
            : { opacity: 1, visibility: "visible", transition: toggled.current ? crossFade : { delay: reduced ? 0 : 0.5, duration: 0.3 } }
        }
      >
        <svg className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
          {links.map(({ dep, route, waiting, source }) => {
            const tone = flashing.has(source.id) ? TONES.unlocked : waiting ? TONES.waiting : TONES.linked;
            return (
              <g key={dep.id}>
                <ChainPath
                  points={samplePolyline(route.points, FINE_CHAIN.pitch)}
                  scale={FINE_CHAIN.scale}
                  light={hot === dep.id ? tone.hover : tone.light}
                  dark={tone.dark}
                />
                {/* A wide invisible band along the chain: hovering anywhere on it raises its glyph (Remove link). */}
                {!hidden && !dragging && (
                  <path
                    data-chain-hit={dep.id}
                    d={`M${route.points.map((p) => `${p.x},${p.y}`).join(" L")}`}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                    style={{ pointerEvents: "stroke" }}
                    onPointerEnter={() => hoverLink(dep.id, true)}
                    onPointerLeave={() => hoverLink(dep.id, false)}
                  />
                )}
              </g>
            );
          })}
        </svg>
        {links.map(({ dep, route, waiting, source, target }) => {
          const label = `${target.name} waits on ${source.name}`;
          const flash = flashing.has(source.id);
          // A hovered chain offers to break: its glyph grows and shows the unlink icon (editors only).
          const breaking = c.canEdit && hot === dep.id;
          const glyph = (
            <span
              className={`flex h-4 w-4 items-center justify-center rounded-full bg-zinc-900 ring-1 transition-transform duration-150 group-hover:scale-125 group-focus-within:scale-125 motion-reduce:transition-none ${
                breaking ? "scale-125 " : ""
              }${
                breaking
                  ? "text-rose-300 ring-rose-400/70"
                  : flash
                  ? "text-emerald-300 ring-emerald-400"
                  : waiting
                    ? "text-amber-300 ring-amber-400/60"
                    : "text-indigo-300 ring-indigo-400/60"
              }`}
            >
              {breaking ? (
                <Unlink size={9} strokeWidth={2.5} aria-hidden />
              ) : waiting ? (
                <Lock size={9} strokeWidth={2.5} aria-hidden />
              ) : (
                <Link2 size={10} strokeWidth={2.5} aria-hidden />
              )}
            </span>
          );
          return (
            <div
              key={dep.id}
              data-chain-glyph={dep.id}
              className="group pointer-events-auto absolute"
              style={{ left: route.glyph.x - 8, top: route.glyph.y - 8 }}
              onMouseEnter={() => hoverLink(dep.id, true)}
              onMouseLeave={() => hoverLink(dep.id, false)}
              onFocus={() => hoverLink(dep.id, true)}
              onBlur={() => hoverLink(dep.id, false)}
            >
              {c.canLinkPhases ? (
                <Menu
                  label={`${label}${waiting ? " (waiting)" : ""}. Link actions`}
                  trigger={glyph}
                  className="block rounded-full"
                  items={[
                    { heading: label },
                    {
                      label: "Remove link",
                      icon: <X size={14} />,
                      danger: true,
                      onSelect: () => c.removeDependency(target, dep.id, source),
                    },
                  ]}
                />
              ) : (
                <span tabIndex={0} role="img" aria-label={`${label}${waiting ? " (waiting)" : ""}`} className="block rounded-full outline-none focus-visible:ring-2 focus-visible:ring-indigo-400">
                  {glyph}
                </span>
              )}
              <span className="pointer-events-none absolute top-full left-1/2 z-10 mt-1.5 hidden -translate-x-1/2 rounded-md bg-zinc-800 px-2 py-1 text-xs whitespace-nowrap text-zinc-100 shadow-lg ring-1 ring-zinc-700 group-hover:block group-focus-within:block group-has-[[aria-expanded=true]]:hidden">
                {label}
              </span>
            </div>
          );
        })}
      </motion.div>
    </>
  );
}
