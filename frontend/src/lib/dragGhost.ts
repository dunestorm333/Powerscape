import { animate } from "motion/react";
import { barSpring, crossFade } from "./animations";

/**
 * A drag picture the page draws itself, so it can change mid-drag. The browser's own drag image is
 * fixed once a drag starts; this replaces it with a blank one and moves a copy of the dragged card
 * with the pointer instead. Near the dock or one of its pickers (any `[data-drag-shrink]` element),
 * or while Shift is held to open a picker, the copy shrinks to a small box at the pointer so it
 * doesn't hide the buttons and destinations it's being dropped on.
 */

/** The longest side of the shrunken copy, in pixels. */
export const SHRUNK_SIZE = 36;

/** How close the pointer comes to a shrink zone before the copy shrinks: the dock's "near" distance. */
const SHRINK_MARGIN = 56;

/** Whether the pointer is in or within SHRINK_MARGIN of a `[data-drag-shrink]` element. */
function nearShrinkZone(x: number, y: number): boolean {
  for (const zone of document.querySelectorAll<HTMLElement>("[data-drag-shrink]")) {
    const r = zone.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (x >= r.left - SHRINK_MARGIN && x <= r.right + SHRINK_MARGIN && y >= r.top - SHRINK_MARGIN && y <= r.bottom + SHRINK_MARGIN) return true;
  }
  return false;
}

const BLANK = typeof Image === "undefined" ? null : new Image();
if (BLANK) BLANK.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

let stopCurrent: (() => void) | null = null;

/** Start drawing the drag picture for `node`; call from its `dragstart` handler. */
export function startDragGhost(e: DragEvent, node: HTMLElement, reduced: boolean): void {
  stopDragGhost();
  if (!e.dataTransfer || typeof e.dataTransfer.setDragImage !== "function" || !BLANK) return;
  e.dataTransfer.setDragImage(BLANK, 0, 0);

  const rect = node.getBoundingClientRect();
  const offX = e.clientX - rect.left;
  const offY = e.clientY - rect.top;

  const wrap = document.createElement("div");
  wrap.setAttribute("data-drag-ghost", "");
  wrap.setAttribute("aria-hidden", "true");
  wrap.inert = true;
  Object.assign(wrap.style, {
    position: "fixed",
    left: "0",
    top: "0",
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    pointerEvents: "none",
    zIndex: "2147483647",
    willChange: "transform",
  });

  const inner = document.createElement("div");
  Object.assign(inner.style, { width: "100%", height: "100%", transformOrigin: `${offX}px ${offY}px`, opacity: "0.92" });

  const copy = node.cloneNode(true) as HTMLElement;
  // The copy must not answer the page's own lookups (ids, data hooks) or keep the card's hover lift.
  for (const el of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) {
    el.removeAttribute("id");
    for (const name of el.getAttributeNames()) if (name.startsWith("data-")) el.removeAttribute(name);
  }
  Object.assign(copy.style, { transform: "none", margin: "0", width: "100%", height: "100%", boxShadow: "0 10px 24px rgb(0 0 0 / 0.35)" });
  inner.appendChild(copy);
  wrap.appendChild(inner);
  document.body.appendChild(wrap);

  const place = (x: number, y: number) => {
    wrap.style.transform = `translate(${x - offX}px, ${y - offY}px)`;
  };
  place(e.clientX, e.clientY);

  const shrunkScale = Math.min(1, SHRUNK_SIZE / Math.max(rect.width, rect.height, 1));
  let shrunk = false;
  const setShrunk = (on: boolean) => {
    if (on === shrunk) return;
    shrunk = on;
    if (on) wrap.setAttribute("data-shrunk", "");
    else wrap.removeAttribute("data-shrunk");
    animate(inner, { scale: on ? shrunkScale : 1, borderRadius: on ? "8px" : "0px" }, reduced ? crossFade : barSpring);
  };

  const onDragOver = (ev: DragEvent) => {
    // Some browsers report a drag's last event at 0,0; ignore it rather than jump to the corner.
    const real = ev.clientX !== 0 || ev.clientY !== 0;
    if (real) place(ev.clientX, ev.clientY);
    setShrunk(ev.shiftKey || (real && nearShrinkZone(ev.clientX, ev.clientY)));
  };

  const stop = () => {
    document.removeEventListener("dragover", onDragOver, true);
    document.removeEventListener("drop", stop, true);
    document.removeEventListener("dragend", stop, true);
    document.removeEventListener("mousemove", stop, true);
    wrap.remove();
    if (stopCurrent === stop) stopCurrent = null;
  };
  document.addEventListener("dragover", onDragOver, true);
  document.addEventListener("drop", stop, true);
  document.addEventListener("dragend", stop, true);
  // No mouse moves arrive during a native drag, so one arriving means the drag ended unseen
  // (its source card was removed by the move before `dragend` could reach the document).
  document.addEventListener("mousemove", stop, true);
  stopCurrent = stop;
}

/** Remove the drag picture, if one is showing. */
export function stopDragGhost(): void {
  stopCurrent?.();
}
