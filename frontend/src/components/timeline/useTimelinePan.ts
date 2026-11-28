import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";

/**
 * Scrolling the roadmap by hand: drag to scroll, and the arrow and Page keys while the scroll
 * region itself has focus. `labelW` is the label column's width, the keyboard step.
 */
export function useTimelinePan({ labelW, chainActive }: { labelW: number; chainActive: boolean }) {
  // Sideways keyboard scrolling for the region: only when the region itself has focus,
  // so the arrow keys keep their meanings on the bars, labels and steppers inside it. The step is
  // instant — no smooth scroll, so there is nothing for prefers-reduced-motion to damp.
  function scrollWithKeys(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return;
    const page = Math.max(labelW, e.currentTarget.clientWidth - labelW);
    const dx =
      e.key === "ArrowLeft" ? -labelW
      : e.key === "ArrowRight" ? labelW
      : e.key === "PageUp" ? -page
      : e.key === "PageDown" ? page
      : null;
    if (dx === null) return;
    e.preventDefault();
    e.currentTarget.scrollBy({ left: dx });
  }

  // Drag to scroll: a mouse or pen drag on the timeline's empty space, or on a project while the
  // roadmap is locked, scrolls it both ways. A bar that takes the drag to move (unlocked) stops
  // the event before it gets here; controls such as buttons and the chain handles are left alone.
  // Touch scrolls natively. Once a drag has scrolled, the click it ends in opens nothing.
  const pan = useRef<{ pointerId: number; x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const panned = useRef(false);
  const [panning, setPanning] = useState(false);
  function startPan(e: PointerEvent<HTMLDivElement>) {
    panned.current = false;
    if (e.button !== 0 || e.pointerType === "touch" || chainActive) return;
    const target = e.target as Element;
    if (!target.closest("[data-timeline-pan]") || target.closest("button, a, input, [draggable='true'], [data-project-chain-handle]")) return;
    const el = e.currentTarget;
    pan.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false };
  }
  function movePan(e: PointerEvent<HTMLDivElement>) {
    const p = pan.current;
    if (!p || p.pointerId !== e.pointerId) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!p.moved) {
      if (Math.hypot(dx, dy) <= 3) return;
      p.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      setPanning(true);
    }
    e.currentTarget.scrollLeft = p.left - dx;
    e.currentTarget.scrollTop = p.top - dy;
  }
  function endPan(e: PointerEvent<HTMLDivElement>) {
    const p = pan.current;
    if (!p || p.pointerId !== e.pointerId) return;
    pan.current = null;
    if (!p.moved) return;
    // The click this drag ends in follows in the same task; any later one goes through.
    panned.current = true;
    setTimeout(() => (panned.current = false), 0);
    setPanning(false);
  }
  function swallowPanClick(e: MouseEvent) {
    if (!panned.current) return;
    panned.current = false;
    e.stopPropagation();
    e.preventDefault();
  }


  return { panning, scrollWithKeys, startPan, movePan, endPan, swallowPanClick };
}
