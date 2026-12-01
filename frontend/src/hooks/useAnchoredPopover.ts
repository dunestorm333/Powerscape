import { useLayoutEffect, type RefObject } from "react";

/** Space between the anchor's bottom edge and the popover. */
const GAP = 6;
/** The popover keeps at least this far from the window's left and right edges. */
const MARGIN = 8;

/**
 * Places a `position: fixed` popover just below its anchor, aligned to the anchor's left or right
 * edge and clamped inside the window, and keeps it there while anything scrolls or the window
 * resizes.
 *
 * The filter bars' popovers (a section's "+n" list, the add-tag and add-member forms) sit inside
 * the bar's sideways scroller. A scroller clips anything absolutely positioned inside it (setting
 * `overflow-x` forces `overflow-y` off `visible` too), so an absolute popover would be cut off at
 * the bar's bottom edge. A fixed one escapes the clip without leaving its opener's DOM: no portal,
 * so a surrounding dialog's focus trap and the outside-click checks (`contains`) still see it as
 * part of the bar. A transformed ancestor (an overlay mid-animation, say) becomes the containing
 * block of a fixed element, so after placing it the popover is measured and nudged by however far
 * it landed from where it was meant to be.
 */
export function useAnchoredPopover(
  open: boolean,
  anchorRef: RefObject<HTMLElement | null>,
  popoverRef: RefObject<HTMLElement | null>,
  align: "left" | "right" = "left",
) {
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = anchorRef.current;
      const pop = popoverRef.current;
      if (!anchor || !pop) return;
      const a = anchor.getBoundingClientRect();
      const width = pop.offsetWidth;
      const wanted = align === "right" ? a.right - width : a.left;
      const left = Math.max(MARGIN, Math.min(wanted, window.innerWidth - MARGIN - width));
      const top = a.bottom + GAP;
      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;
      const got = pop.getBoundingClientRect();
      if (got.left !== left) pop.style.left = `${2 * left - got.left}px`;
      if (got.top !== top) pop.style.top = `${2 * top - got.top}px`;
    };
    place();
    window.addEventListener("resize", place);
    // Capture: a scroll anywhere (the bar's own scroller included) moves the anchor.
    document.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    };
  }, [open, align, anchorRef, popoverRef]);
}
