import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { breakChain, stepPieces, type ChainPiece, type Point } from "../../../lib/phaseChain";
import { ChainLinkShape } from "./ChainLinkShape";

const LIFETIME = 0.95;

const TONES = {
  waiting: { light: "#fbbf24", dark: "#78350f" },
  linked: { light: "#a5b4fc", dark: "#312e81" },
  // The roadmap's chains use theme tokens.
  metal: { light: "var(--color-zinc-400)", dark: "var(--color-zinc-800)" },
};

/**
 * A removed dependency breaking apart (§3.6): its connector turns into chain links that snap at
 * the glyph and fly off under gravity, spinning and fading, with a small burst where it broke.
 * Drawn above the focus panel in screen coordinates, so pieces aren't clipped by the canvas.
 */
export function ChainBreak({
  path,
  at,
  tone,
  onDone,
}: {
  /** The connector's polyline on screen. */
  path: Point[];
  /** Where it breaks (the glyph), on screen. */
  at: Point;
  /** The colour of the chain that broke: a waiting or met phase link, or a roadmap chain. */
  tone: "waiting" | "linked" | "metal";
  onDone: () => void;
}) {
  const [frame, setFrame] = useState<{ pieces: ChainPiece[]; t: number }>(() => ({ pieces: breakChain(path, at), t: 0 }));

  useEffect(() => {
    const pieces = frame.pieces.map((p) => ({ ...p }));
    let t = 0;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      t += dt;
      if (t >= LIFETIME) return onDone();
      stepPieces(pieces, dt);
      setFrame({ pieces: pieces.map((p) => ({ ...p })), t });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // Runs once per break; `onDone` is only called at the end.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { pieces, t } = frame;
  // Saturated enough to read on both the light and dark themes.
  const { light, dark } = TONES[tone];
  // Links grow from the hairline into full links as they break free, then fade out.
  const scale = Math.min(1.25, 0.5 + t * 6);
  const opacity = t < LIFETIME * 0.55 ? 1 : Math.max(0, 1 - (t - LIFETIME * 0.55) / (LIFETIME * 0.45));
  const burst = Math.min(1, t / 0.3);

  return createPortal(
    <svg
      className="pointer-events-none fixed inset-0 z-[38] h-full w-full overflow-visible"
      style={{ opacity, filter: "drop-shadow(0 3px 3px rgb(0 0 0 / 0.5))" }}
      aria-hidden
    >
      {burst < 1 && (
        <circle cx={at.x} cy={at.y} r={4 + burst * 16} fill="none" stroke={light} strokeWidth={2 * (1 - burst)} opacity={1 - burst} />
      )}
      {pieces.filter((p) => p.faceOn).map((p, i) => <ChainLinkShape key={`f${i}`} link={p} light={light} dark={dark} scale={scale} />)}
      {pieces.filter((p) => !p.faceOn).map((p, i) => <ChainLinkShape key={`e${i}`} link={p} light={light} dark={dark} scale={scale} />)}
    </svg>,
    document.body,
  );
}
