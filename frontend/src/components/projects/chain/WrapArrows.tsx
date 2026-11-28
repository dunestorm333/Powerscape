import { useLayoutEffect, useState } from "react";
import { polylinePath, wrapArrowRoute, type Point, type RowBox } from "../../../lib/phaseChain";
import { useCanvas } from "../canvasContext";

/** Distance from the top of a phase to its header's title row, where the arrow leaves (as chains do). */
const ANCHOR_Y = 22;

/** An element's position within `container`'s content, from layout offsets (unaffected by transforms or scrolling). */
function offsetWithin(el: HTMLElement, container: HTMLElement): { left: number; top: number } {
  let left = 0;
  let top = 0;
  let at: HTMLElement | null = el;
  while (at && at !== container) {
    left += at.offsetLeft;
    top += at.offsetTop;
    at = at.offsetParent as HTMLElement | null;
  }
  return { left, top };
}

interface Arrow {
  key: string;
  points: Point[];
}

/**
 * In the rows layout, where phases pack left to right and wrap, an arrow from the last phase on
 * each line to the first on the next, so the order reads on across the wrap. Only between phases
 * in the same group (a project's box on Unscheduled starts its own lines). Left out where a
 * dependency chain already joins the two (unless chains are hidden), and never drawn into an
 * unscheduled phase.
 */
export function WrapArrows({ container }: { container: HTMLElement | null }) {
  const c = useCanvas();
  const [arrows, setArrows] = useState<Arrow[]>([]);
  const chained = new Set(c.filters.hideChains === true ? [] : c.dependencies.map((d) => `${d.sourcePhaseId}-${d.targetPhaseId}`));
  const chainKey = [...chained].join(",");
  const unscheduled = new Set(c.phases.filter((p) => p.startDate === null).map((p) => p.id));

  useLayoutEffect(() => {
    if (!container) return;
    const measure = () => {
      const cols = [...container.querySelectorAll<HTMLElement>("[data-phase-col]")];
      const box = (el: HTMLElement): RowBox => {
        const { left, top } = offsetWithin(el, container);
        return { left, right: left + el.offsetWidth, top, bottom: top + el.offsetHeight, anchorY: top + ANCHOR_Y };
      };
      const next: Arrow[] = [];
      for (let i = 1; i < cols.length; i++) {
        const a = cols[i - 1]!;
        const b = cols[i]!;
        if (a.parentElement !== b.parentElement) continue;
        if (chained.has(`${a.dataset.phaseCol}-${b.dataset.phaseCol}`)) continue;
        // No arrow into a phase that isn't scheduled yet: it has no place in the flow.
        if (unscheduled.has(Number(b.dataset.phaseCol))) continue;
        const from = box(a);
        const to = box(b);
        // Still on the same line: the order reads on without help.
        if (to.top < from.bottom) continue;
        next.push({ key: `${a.dataset.phaseCol}-${b.dataset.phaseCol}`, points: wrapArrowRoute(from, to) });
      }
      setArrows(next);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    for (const col of container.querySelectorAll("[data-phase-col]")) ro.observe(col);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `chained` is keyed by chainKey.
  }, [container, c.phases, chainKey]);

  if (arrows.length === 0) return null;
  const dragging = c.drag?.kind === "phase";
  return (
    <svg
      data-wrap-arrows
      className={`pointer-events-none absolute top-0 left-0 h-full w-full overflow-visible text-zinc-600 transition-opacity duration-200 ${dragging ? "opacity-0" : ""}`}
      aria-hidden
    >
      <defs>
        <marker id="wrap-arrow-head" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
          <path d="M0,0 L8,4 L0,8 z" fill="currentColor" />
        </marker>
      </defs>
      {arrows.map((a) => (
        <path
          key={a.key}
          d={polylinePath(a.points)}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeDasharray="4 4"
          strokeLinejoin="round"
          markerEnd="url(#wrap-arrow-head)"
        />
      ))}
    </svg>
  );
}
