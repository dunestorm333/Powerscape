import { chainLinkShapes, type ChainLinkShape as Shape, type Point } from "../../../lib/phaseChain";

/**
 * One drawn chain link: face-on links are open rings, edge-on links are bars. Draw face-on links
 * first and edge-on ones over them, so they read as interlocked.
 */
export function ChainLinkShape({ link, light, dark, scale = 1 }: { link: Shape; light: string; dark: string; scale?: number }) {
  const transform = `translate(${link.x} ${link.y}) rotate(${link.angle})${scale === 1 ? "" : ` scale(${scale})`}`;
  const x = -link.length / 2;
  return link.faceOn ? (
    <g transform={transform}>
      <rect x={x} y={-3.6} width={link.length} height={7.2} rx={3.6} fill="none" stroke={dark} strokeWidth={3.4} />
      <rect x={x} y={-3.6} width={link.length} height={7.2} rx={3.6} fill="none" stroke={light} strokeWidth={1.7} />
    </g>
  ) : (
    <g transform={transform}>
      <rect x={x} y={-1.6} width={link.length} height={3.2} rx={1.6} fill={light} stroke={dark} strokeWidth={1} />
    </g>
  );
}

/** Spacing of a resting chain's links, in px; they're drawn at CHAIN_SCALE of a dragged chain's. */
export const CHAIN_PITCH = 6;
const CHAIN_SCALE = 0.62;
/** A finer chain, for the phase canvas where links sit between busy columns. */
export const FINE_CHAIN = { pitch: 4.6, scale: 0.46 };

/**
 * A small taut chain through `points` (sampled every CHAIN_PITCH px): how a connected link rests,
 * on the roadmap and between phase columns.
 */
export function ChainPath({
  points,
  light,
  dark,
  scale = CHAIN_SCALE,
}: {
  points: readonly Point[];
  light: string;
  dark: string;
  /** Size of the links against a dragged chain's; sample `points` in proportion (CHAIN_PITCH at the default). */
  scale?: number;
}) {
  // Drawn scaled down, so the spacing part of each link's length is stretched back to keep them
  // overlapping like interlocked links.
  const links = chainLinkShapes(points).map((l) => ({ ...l, length: (l.length - 6) / scale + 6 }));
  return (
    <>
      {links.filter((l) => l.faceOn).map((l, i) => <ChainLinkShape key={`f${i}`} link={l} light={light} dark={dark} scale={scale} />)}
      {links.filter((l) => !l.faceOn).map((l, i) => <ChainLinkShape key={`e${i}`} link={l} light={light} dark={dark} scale={scale} />)}
    </>
  );
}
