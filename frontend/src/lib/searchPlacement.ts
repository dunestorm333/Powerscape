/**
 * Where the focused titlebar search box sits. With room for it, it moves to the header's
 * horizontal centre and grows wider; otherwise it stays anchored at the right of its slot.
 */

/** The open box's width while it stays anchored right: 28rem, within the window. */
export const ANCHORED_OPEN_WIDTH = 448;
/** The centred box's widths: never narrower than the anchored one, at most 40rem. */
export const CENTRED_MIN_WIDTH = ANCHORED_OPEN_WIDTH;
export const CENTRED_MAX_WIDTH = 640;
/** Clear space kept between the centred box and the header's other content. */
export const CENTRED_GAP = 16;

export interface Span {
  left: number;
  right: number;
}

export interface CentredBox {
  /** The box's left edge, in the same coordinates as the spans it was measured from. */
  left: number;
  width: number;
}

/**
 * The centred box for a header spanning `header`, whose other content ends at `leftLimit` on the
 * left and starts at `rightLimit` on the right; null when the box can't be centred at its minimum
 * width without coming within `gap` of either.
 */
export function centredSearchBox(
  header: Span,
  leftLimit: number,
  rightLimit: number,
  { min = CENTRED_MIN_WIDTH, max = CENTRED_MAX_WIDTH, gap = CENTRED_GAP }: { min?: number; max?: number; gap?: number } = {},
): CentredBox | null {
  const centre = (header.left + header.right) / 2;
  const half = Math.min(centre - (leftLimit + gap), rightLimit - gap - centre);
  const width = Math.min(max, Math.floor(half * 2));
  if (!(width >= min)) return null;
  return { left: centre - width / 2, width };
}

/**
 * Measures the header around the search box `root`: everything outside the header child that
 * holds the box sits to its left, and the box's siblings in that child (notifications, the user
 * badge) sit to its right. Elements with no width (hidden) don't count.
 */
export function measureHeader(root: HTMLElement): { header: Span; leftLimit: number; rightLimit: number } | null {
  const header = root.closest<HTMLElement>("[data-app-header]");
  if (!header) return null;
  const h = header.getBoundingClientRect();
  if (h.width === 0) return null;
  let leftLimit = h.left;
  let rightLimit = h.right;
  for (const child of header.children) {
    if (child.contains(root)) {
      for (const sibling of child.children) {
        if (sibling.contains(root)) continue;
        const r = sibling.getBoundingClientRect();
        if (r.width > 0) rightLimit = Math.min(rightLimit, r.left);
      }
    } else {
      const r = child.getBoundingClientRect();
      if (r.width > 0) leftLimit = Math.max(leftLimit, r.right);
    }
  }
  return { header: { left: h.left, right: h.right }, leftLimit, rightLimit };
}
