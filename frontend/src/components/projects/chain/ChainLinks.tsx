import { isPhaseComplete, type PhaseDependencyDTO, type PhaseDTO } from "@powerscape/shared";
import { Link2, Lock, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { assignLanes, routeLink, type ColumnBox, type RoutedLink } from "../../../lib/phaseChain";
import { Menu } from "../../shared/Menu";
import { useCanvas } from "../canvasContext";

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
 * Column positions in the scrolling canvas's content, from layout offsets (unaffected by the
 * columns' entrance animation or by scrolling), re-measured whenever the canvas resizes.
 */
function useColumnBoxes(container: HTMLElement | null, deps: unknown[]): Map<number, ColumnBox> {
  const [boxes, setBoxes] = useState<Map<number, ColumnBox>>(new Map());
  useLayoutEffect(() => {
    if (!container) return;
    const measure = () => {
      const next = new Map<number, ColumnBox>();
      for (const col of container.querySelectorAll<HTMLElement>(":scope > [data-phase-col]")) {
        next.set(Number(col.dataset.phaseCol), {
          left: col.offsetLeft,
          right: col.offsetLeft + col.offsetWidth,
          top: col.offsetTop,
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
 * Connected phase dependencies drawn on the canvas (§3.6): a hairline from the predecessor's right
 * edge to the dependent's left edge with one small chain-link glyph, so links take no extra room.
 * Links that skip columns are routed over the columns' tops. A link into a waiting phase carries a
 * lock (not just a colour), and a predecessor that completes flashes its outgoing links. Glyphs are
 * focusable; hovering or focusing one shows "B waits on A", and editors can open it to remove it.
 */
export function ChainLinks({ container }: { container: HTMLElement | null }) {
  const c = useCanvas();
  const reduced = useReducedMotion() ?? false;
  const boxes = useColumnBoxes(container, [c.phases, c.dependencies]);
  const [hot, setHot] = useState<number | null>(null);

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
      route: routeLink(sb, tb, adjacent, lanes.get(dep.id) ?? 0),
      waiting: !isPhaseComplete(source.progress),
    });
  }
  // Keyboard order follows the canvas: left to right, then top to bottom.
  links.sort((a, b) => a.route.glyph.x - b.route.glyph.x || a.route.glyph.y - b.route.glyph.y);
  if (links.length === 0 || !container) return null;

  const dragging = c.chain !== null || c.drag?.kind === "phase";

  return (
    <motion.div
      className={`pointer-events-none absolute top-0 left-0 z-10 transition-opacity duration-200 ${dragging ? "opacity-40" : ""}`}
      style={{ width: container.scrollWidth, height: container.scrollHeight }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { delay: reduced ? 0 : 0.5, duration: 0.3 } }}
    >
      <svg className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
        {links.map(({ dep, route, waiting, source }) => {
          const active = hot === dep.id;
          const flash = flashing.has(source.id);
          return (
            <path
              key={dep.id}
              d={route.d}
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={waiting ? "3 2.5" : undefined}
              className={`transition-[stroke,stroke-width] duration-200 ${
                flash ? "stroke-emerald-400" : waiting ? "stroke-amber-400/70" : "stroke-indigo-400/70"
              }`}
              strokeWidth={active || flash ? 2 : 1.25}
            />
          );
        })}
      </svg>
      {links.map(({ dep, route, waiting, source, target }) => {
        const label = `${target.name} waits on ${source.name}`;
        const flash = flashing.has(source.id);
        const glyph = (
          <span
            className={`flex h-4 w-4 items-center justify-center rounded-full bg-zinc-900 ring-1 transition-transform duration-150 group-hover:scale-125 group-focus-within:scale-125 motion-reduce:transition-none ${
              flash
                ? "text-emerald-300 ring-emerald-400"
                : waiting
                  ? "text-amber-300 ring-amber-400/60"
                  : "text-indigo-300 ring-indigo-400/60"
            }`}
          >
            {waiting ? <Lock size={9} strokeWidth={2.5} aria-hidden /> : <Link2 size={10} strokeWidth={2.5} aria-hidden />}
          </span>
        );
        return (
          <div
            key={dep.id}
            className="group pointer-events-auto absolute"
            style={{ left: route.glyph.x - 8, top: route.glyph.y - 8 }}
            onMouseEnter={() => setHot(dep.id)}
            onMouseLeave={() => setHot((h) => (h === dep.id ? null : h))}
            onFocus={() => setHot(dep.id)}
            onBlur={() => setHot((h) => (h === dep.id ? null : h))}
          >
            {c.canEdit ? (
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
  );
}
