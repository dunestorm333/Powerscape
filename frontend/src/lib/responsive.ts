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

/**
 * Below this width the titlebar has no room for the full search box beside the breadcrumb, so it
 * folds into an icon (Phase 6.22).
 */
export const SEARCH_COLLAPSE_BREAKPOINT = 900;

/** True when the window is too narrow for the full titlebar search box. */
export function isNarrowTitlebar(width: number): boolean {
  return width < SEARCH_COLLAPSE_BREAKPOINT;
}

/** React hook: the viewport's width, updated on resize. Huge outside a DOM. */
function useViewportWidth(): number {
  const [width, setWidth] = useState(currentWidth);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChange = () => setWidth(currentWidth());
    setWidth(currentWidth());
    window.addEventListener("resize", onChange);
    return () => window.removeEventListener("resize", onChange);
  }, []);

  return width;
}

/** React hook: whether the current viewport is a phone; updates on resize. False outside a DOM. */
export function useIsMobile(): boolean {
  return isMobileViewport(useViewportWidth());
}

/** React hook: whether the titlebar search box should fold into an icon; updates on resize. */
export function useNarrowTitlebar(): boolean {
  return isNarrowTitlebar(useViewportWidth());
}
