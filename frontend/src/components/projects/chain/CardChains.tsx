import { motion, useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { chainedWith, chainPairs, routeCardChain, type CardBox } from "../../../lib/cardChains";
import { useCanvas } from "../canvasContext";
import { ChainPath, FINE_CHAIN } from "./ChainLinkShape";

const TONE = { light: "#a5b4fc", hover: "#e0e7ff", dark: "#3730a3" };

function sameBoxes(a: readonly CardBox[], b: readonly CardBox[]): boolean {
  return (
    a.length === b.length &&
    a.every((x, i) => {
      const y = b[i];
      return x.id === y.id && x.groupId === y.groupId && x.lane === y.lane && x.left === y.left && x.top === y.top && x.right === y.right && x.bottom === y.bottom;
    })
  );
}

/**
 * Measures the linked cards that are on screen, in the scrolling canvas's content space. Re-measured
 * on scroll (of the canvas or a lane), resize, and any change of the canvas's DOM (cards added,
 * removed, filtered out, sub-tasks expanded). A card scrolled out of its lane is left out.
 */
function useLinkedCardBoxes(container: HTMLElement | null, active: boolean): CardBox[] {
  const [boxes, setBoxes] = useState<CardBox[]>([]);
  useLayoutEffect(() => {
    if (!container || !active) {
      setBoxes((b) => (b.length === 0 ? b : []));
      return;
    }
    let frame = 0;
    const measure = () => {
      frame = 0;
      const base = container.getBoundingClientRect();
      const columns = [...container.querySelectorAll<HTMLElement>(":scope > [data-phase-col]")];
      const next: CardBox[] = [];
      for (const el of container.querySelectorAll<HTMLElement>("[data-card-id][data-card-group]")) {
        const col = el.closest<HTMLElement>("[data-phase-col]");
        const lane = col ? columns.indexOf(col) : -1;
        if (lane < 0) continue;
        const r = el.getBoundingClientRect();
        const scroller = el.closest<HTMLElement>(".overflow-y-auto");
        if (scroller) {
          const s = scroller.getBoundingClientRect();
          const mid = (r.top + r.bottom) / 2;
          if (mid < s.top || mid > s.bottom) continue;
        }
        next.push({
          id: Number(el.dataset.cardId),
          groupId: Number(el.dataset.cardGroup),
          lane,
          left: Math.round(r.left - base.left + container.scrollLeft),
          top: Math.round(r.top - base.top + container.scrollTop),
          right: Math.round(r.right - base.left + container.scrollLeft),
          bottom: Math.round(r.bottom - base.top + container.scrollTop),
        });
      }
      setBoxes((prev) => (sameBoxes(prev, next) ? prev : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    const ro = new ResizeObserver(schedule);
    ro.observe(container);
    for (const el of container.querySelectorAll("[data-phase-col], [data-card-id]")) ro.observe(el);
    const mo = new MutationObserver(schedule);
    mo.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "data-card-group"] });
    container.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
      container.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
    };
  }, [container, active]);
  return boxes;
}

/**
 * A chain between each pair of linked cards that are both visible (a group of three is chained in
 * canvas order). Purely decorative (aria-hidden, no pointer events): the card's link badge carries
 * the information. Hovering or focusing a linked card lights up its chains and the cards at their
 * other ends. Only measures and renders while linked cards exist.
 */
export function CardChains({ container }: { container: HTMLElement | null }) {
  const c = useCanvas();
  const reduced = useReducedMotion() ?? false;
  const active = useMemo(() => c.tasks.some((t) => t.parentId === null && t.linkGroupId !== null), [c.tasks]);
  const boxes = useLinkedCardBoxes(container, active);
  const pairs = useMemo(() => chainPairs(boxes), [boxes]);
  const [hot, setHot] = useState<number | null>(null);

  useEffect(() => {
    if (!container || !active) return;
    const cardOf = (t: EventTarget | null) => {
      const id = t instanceof Element ? t.closest<HTMLElement>("[data-card-id][data-card-group]")?.dataset.cardId : undefined;
      return id === undefined ? null : Number(id);
    };
    const on = (e: Event) => setHot(cardOf(e.target));
    const off = () => setHot(null);
    container.addEventListener("mouseover", on);
    container.addEventListener("focusin", on);
    container.addEventListener("mouseleave", off);
    container.addEventListener("focusout", off);
    return () => {
      container.removeEventListener("mouseover", on);
      container.removeEventListener("focusin", on);
      container.removeEventListener("mouseleave", off);
      container.removeEventListener("focusout", off);
    };
  }, [container, active]);

  // The cards at the other end of a hot card's chains are marked through a data attribute.
  useEffect(() => {
    if (!container || hot === null) return;
    const peers = chainedWith(pairs, hot);
    const els = [...peers].flatMap((id) => [...container.querySelectorAll<HTMLElement>(`[data-card-id="${id}"]`)]);
    for (const el of els) el.setAttribute("data-chain-peer", "");
    return () => els.forEach((el) => el.removeAttribute("data-chain-peer"));
  }, [container, hot, pairs]);

  if (!container || pairs.length === 0) return null;
  return (
    <motion.div
      aria-hidden
      className="pointer-events-none absolute top-0 left-0 z-10"
      style={{ width: container.scrollWidth, height: container.scrollHeight }}
      initial={reduced ? false : { opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: reduced ? 0 : 0.3 } }}
    >
      <svg className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
        {pairs.map((pair) => {
          const lit = hot !== null && (pair.a.id === hot || pair.b.id === hot);
          return (
            <g key={`${pair.a.id}-${pair.b.id}`} opacity={hot === null || lit ? 1 : 0.55}>
              <ChainPath
                points={routeCardChain(pair, FINE_CHAIN.pitch)}
                scale={FINE_CHAIN.scale}
                light={lit ? TONE.hover : TONE.light}
                dark={TONE.dark}
              />
            </g>
          );
        })}
      </svg>
    </motion.div>
  );
}
