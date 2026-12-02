/*
 * The unread-comments dot on cards and sub-task rows. It is red with a thin ring in
 * the card's surface colour. When the colour around it is itself red (a red, rose or pink project
 * colour, or a red accent on the Personal Board), a red dot would be lost against the header band, glow and
 * focus ring, so it swaps to the theme's ink with a red ring instead.
 */

/** The centre of the reds the dot can be lost against: between red (0°) and pink (330°), at rose. */
const RED_HUE = 350;
/** How far from `RED_HUE` (in degrees of HSL hue) a colour still counts as red. */
const RED_TOLERANCE = 25;
/** Below this HSL saturation a colour reads as grey, whatever its hue. */
const MIN_SATURATION = 0.25;

/** HSL hue (0–360) and saturation (0–1) of "#rrggbb" / "#rgb"; null when it isn't a hex colour. */
export function hueOf(hex: string): { hue: number; saturation: number } | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const full = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join("") : m[1]!;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return { hue: 0, saturation: 0 };
  const l = (max + min) / 2;
  const saturation = d / (1 - Math.abs(2 * l - 1));
  let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue *= 60;
  if (hue < 0) hue += 360;
  return { hue, saturation };
}

/**
 * Whether a colour's hue is within about 25° of red: the palette's red `#ef4444`, rose `#f43f5e`
 * and pink `#ec4899` are; orange `#f97316`, purple and greys aren't.
 */
export function isRedHue(hex: string | null | undefined): boolean {
  if (!hex) return false;
  const hsl = hueOf(hex);
  if (!hsl || hsl.saturation < MIN_SATURATION) return false;
  const distance = Math.abs(((hsl.hue - RED_HUE + 540) % 360) - 180);
  return distance <= RED_TOLERANCE;
}

export type UnreadDotTone = "red" | "ink";

/** The dot's tone for the colour around it (the project's colour, or the accent on the Personal Board; null when neutral). */
export function unreadDotTone(surround: string | null | undefined): UnreadDotTone {
  return isRedHue(surround) ? "ink" : "red";
}

/**
 * The dot's fill and ring per tone. `zinc-50` and `zinc-900` are theme tokens (index.css swaps the
 * zinc scale in the light theme), so "ink" is white in the dark theme and near-black in the light
 * one, and the ring of a red dot is the card's surface colour in both.
 */
export const UNREAD_DOT_CLASSES: Record<UnreadDotTone, string> = {
  red: "bg-red-500 ring-zinc-900",
  ink: "bg-zinc-50 ring-red-500",
};

/** The ink a swapped dot resolves to in each theme (zinc-50 of each theme's scale), for reference and tests. */
export const UNREAD_DOT_INK = { dark: "oklch(98.5% 0 0)", light: "oklch(14.1% 0.005 285.823)" } as const;
