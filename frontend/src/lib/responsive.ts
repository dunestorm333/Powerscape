import { useEffect, useState } from "react";

/**
 * Viewport breakpoints for editing (PROJECT_PLAN.md §9 Phase 6): editing is full on desktop and
 * tablet, and the timeline and task views become read-only on mobile. A phone is below Tailwind's
 * `sm` breakpoint (640px); tablets and up keep full editing.
 */

export const MOBILE_BREAKPOINT = 640;

/** True below the mobile breakpoint (a phone); tablets and desktop are >= 640. */
export function isMobileViewport(width: number): boolean {
  return width < MOBILE_BREAKPOINT;
}

/** Editing is full on desktop and tablet, read-only on mobile. */
export function editableOn(canEdit: boolean, width: number): boolean {
  return canEdit && !isMobileViewport(width);
}

function currentWidth(): number {
  // A huge width when there is no window (tests, SSR): never treated as mobile.
  return typeof window === "undefined" ? Number.MAX_SAFE_INTEGER : window.innerWidth;
}

/** React hook: whether the current viewport is a phone; updates on resize. False outside a DOM. */
export function useIsMobile(): boolean {
  const [width, setWidth] = useState(currentWidth);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const media = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    const onChange = () => setWidth(currentWidth());
    setWidth(currentWidth());
    media.addEventListener?.("change", onChange);
    window.addEventListener("resize", onChange);
    return () => {
      media.removeEventListener?.("change", onChange);
      window.removeEventListener("resize", onChange);
    };
  }, []);

  return isMobileViewport(width);
}
