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

function contrastRatio(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const WHITE = "#ffffff";
const INK = "#09090b";

/** White or near-black, whichever reads better on `hex`. */
export function contrastText(hex: string): string {
  const l = relativeLuminance(hex);
  return contrastRatio(l, 1) >= contrastRatio(l, relativeLuminance(INK)) ? WHITE : INK;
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
