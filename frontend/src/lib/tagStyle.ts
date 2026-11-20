import type { CSSProperties } from "react";
import { contrastRatio, relativeLuminance } from "./color";

/** `hex` mixed toward black by `amount` (0 = unchanged, 1 = black), as "#rrggbb". */
export function shade(hex: string, amount: number): string {
  const a = Math.min(1, Math.max(0, amount));
  const channels = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16);
    return Math.round(c * (1 - a))
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

interface Hsl {
  h: number;
  s: number;
  l: number;
}

function toHsl(hex: string): Hsl {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}

function toHex({ h, s, l }: Hsl): string {
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const sat = clamp(s);
  const lit = clamp(l);
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * lit - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lit - c / 2;
  const [r, g, b] =
    hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** How far the gradient turns round the colour wheel on each side of the tag's hue. */
const HUE_SPREAD = 32;
/** The least contrast the text keeps against either end of the gradient. */
const MIN_TEXT_CONTRAST = { light: 2.6, dark: 5 };
/**
 * Lowest white-on-tag contrast at which a tag still gets light text. Lower than for other accent
 * surfaces: a gradient's darker end makes dark text hard to read, so only clearly light tags
 * (yellows, limes, pale colours) get dark text.
 */
const TAG_WHITE_MIN_CONTRAST = 2.2;
const WHITE = "#ffffff";
const INK = "#09090b";

/** Light text on all but clearly light tag colours. */
export function tagTextColor(hex: string): string {
  return contrastRatio(relativeLuminance(hex), 1) >= TAG_WHITE_MIN_CONTRAST ? WHITE : INK;
}

/**
 * The two ends of a tag's gradient: a lighter colour turned one way round the wheel on the left and
 * a darker one turned the other way on the right, both saturated, so the pill reads as a vivid ramp
 * through the tag colour. Each end is pulled back toward the base just enough that the text keeps
 * its contrast (past the base if the hue turn alone brightens or darkens it). Greys keep their lack of hue and only ramp in lightness.
 */
export function tagGradientStops(hex: string, text: string): [string, string] {
  const { h, s, l } = toHsl(hex);
  const sat = s < 0.08 ? s : Math.max(s, 0.75);
  const lightText = text === WHITE;
  const textLum = relativeLuminance(text);
  const floor = lightText ? MIN_TEXT_CONTRAST.light : MIN_TEXT_CONTRAST.dark;
  const readable = (c: string) => contrastRatio(relativeLuminance(c), textLum) >= floor;

  // Start from a wide lightness ramp and step each end back toward the base until the text reads on
  // it. Under dark text the ramp stays light: it brightens on the left and only turns the hue on the right.
  let up = lightText ? 0.16 : 0.2;
  let down = lightText ? 0.22 : 0;
  let left = toHex({ h: h - HUE_SPREAD, s: sat, l: l + up });
  // Saturating or turning the hue can change brightness, so an end may need to pass the base.
  while (!readable(left) && up > -0.4) left = toHex({ h: h - HUE_SPREAD, s: sat, l: l + (up -= 0.02) });
  let right = toHex({ h: h + HUE_SPREAD, s: sat, l: l - down });
  while (!readable(right) && down > -0.4) right = toHex({ h: h + HUE_SPREAD, s: sat, l: l - (down -= 0.02) });
  return [left, right];
}

/** The tag's left-to-right gradient as a CSS background image, for anything drawn in a tag's colour. */
export function tagGradient(hex: string): string {
  const [left, right] = tagGradientStops(hex, tagTextColor(hex));
  return `linear-gradient(90deg, ${left} 0%, ${hex} 50%, ${right} 100%)`;
}

/**
 * Inline style for a tag pill in `hex`: a vivid left-to-right gradient through the tag colour with
 * a 1px rim and a faint top highlight. The text is light on all but clearly light tags, and the
 * gradient's ends keep it readable. The rim is drawn as inset shadows so it adds no size and can't
 * be clipped by a parent.
 */
export function tagChipStyle(hex: string): CSSProperties {
  const fg = tagTextColor(hex);
  const lightText = fg === WHITE;
  const rim = lightText ? "rgba(255,255,255,0.28)" : "rgba(0,0,0,0.22)";
  const highlight = lightText ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.5)";
  return {
    backgroundColor: hex,
    backgroundImage: tagGradient(hex),
    color: fg,
    boxShadow: `inset 0 0 0 1px ${rim}, inset 0 1px 0 0 ${highlight}`,
    textShadow: lightText ? "0 1px 1px rgba(0,0,0,0.35)" : undefined,
  };
}
