/** WCAG relative luminance of a "#rrggbb" colour. */
export function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const WHITE = "#ffffff";
const INK = "#09090b";

/**
 * Lowest white-on-colour contrast at which white text is still preferred. Picking whichever of
 * white and ink has the higher ratio puts dark text on mid-tone purples and blues, which look
 * heavy there; light text reads better down to about this ratio (the WCAG bar for large and
 * bold text). Only clearly light colours such as sky blue, yellow and green get dark text.
 */
const WHITE_MIN_CONTRAST = 3;

/** White on dark and mid-dark colours, near-black on light ones. */
export function contrastText(hex: string): string {
  return contrastRatio(relativeLuminance(hex), 1) >= WHITE_MIN_CONTRAST ? WHITE : INK;
}

/** `hex` mixed toward white by `amount` (0 = unchanged, 1 = white), as "#rrggbb". */
export function tint(hex: string, amount: number): string {
  const a = Math.min(1, Math.max(0, amount));
  const channels = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16);
    return Math.round(c + (255 - c) * a)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}
