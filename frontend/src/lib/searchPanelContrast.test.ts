import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Tailwind's default zinc scale, which the dark theme uses as is. */
const DARK: Record<string, string> = {
  "50": "oklch(98.5% 0 0)",
  "100": "oklch(96.7% 0.001 286.375)",
  "200": "oklch(92% 0.004 286.32)",
  "300": "oklch(87.1% 0.006 286.286)",
  "400": "oklch(70.5% 0.015 286.067)",
  "500": "oklch(55.2% 0.016 285.938)",
  "700": "oklch(37% 0.013 285.805)",
  "800": "oklch(27.4% 0.006 286.033)",
  "900": "oklch(21% 0.006 285.885)",
  "950": "oklch(14.1% 0.005 285.823)",
};

const css = readFileSync(new URL("../styles/index.css", import.meta.url), "utf8");
const lightBlock = css.slice(css.indexOf(':root[data-theme="light"] {'), css.indexOf("}", css.indexOf(':root[data-theme="light"] {')));
const LIGHT: Record<string, string> = Object.fromEntries(
  [...lightBlock.matchAll(/--color-zinc-(\d+): (oklch\([^)]*\));/g)].map((m) => [m[1]!, m[2]!]),
);

type Rgb = [number, number, number];

/** oklch(L% C H) to linear sRGB (Ottosson's matrices). */
function toLinear(color: string): Rgb {
  const m = /oklch\(([\d.]+)%\s+([\d.]+)\s+(?:([\d.]+)|none)\)/.exec(color);
  if (!m) throw new Error(`Unparsed colour ${color}`);
  const L = Number(m[1]) / 100;
  const C = Number(m[2]);
  const h = (Number(m[3] ?? 0) * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s,
  ];
}

const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const blend = (top: Rgb, bottom: Rgb, alpha: number): Rgb => top.map((c, i) => c * alpha + bottom[i]! * (1 - alpha)) as Rgb;

/** The panel's surface is bg-zinc-900 at 98% (see .search-panel), over the page's zinc-950. */
const PANEL_ALPHA = 0.98;

/** Text roles in the panel (see SearchHud): [name, text token, background token]. */
const PAIRS: [string, string, string][] = [
  ["breadcrumb label", "400", "surface"],
  ["current crumb", "50", "800"],
  ["other crumb", "300", "surface"],
  ["group heading", "400", "surface"],
  ["result row", "200", "surface"],
  ["result detail", "400", "surface"],
  ["highlighted row", "50", "700"],
  ["empty-state text", "400", "surface"],
  ["input text", "100", "900"],
  ["input placeholder", "400", "900"],
];

describe.each([
  ["dark", DARK],
  ["light", LIGHT],
])("search panel text contrast in the %s theme", (_theme, scale) => {
  const page = toLinear(scale["950"]!);
  const surface = blend(toLinear(scale["900"]!), page, PANEL_ALPHA);
  const bg = (token: string) => (token === "surface" ? surface : toLinear(scale[token]!));

  it("reads the full zinc scale", () => {
    expect(Object.keys(scale)).toEqual(expect.arrayContaining(Object.keys(DARK)));
  });

  it.each(PAIRS)("%s meets 4.5:1", (_name, fg, back) => {
    expect(contrast(luminance(toLinear(scale[fg]!)), luminance(bg(back)))).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the surface near-opaque", () => {
    expect(css).toMatch(/\.search-panel\s*{[^}]*bg-zinc-900\/\[0\.98\]/);
    expect(css).not.toMatch(/\.search-panel\s*{[^}]*backdrop-blur/);
  });
});
