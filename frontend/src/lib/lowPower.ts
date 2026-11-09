import { useEffect, useState } from "react";
import { useReducedMotion } from "motion/react";

/**
 * Low-power fallback for the focus view's shared-element zoom (§5.5, §9 Phase 6). The heavy
 * spring zoom is replaced by a short cross-fade when the user prefers reduced motion, when the
 * OS asks to reduce transparency, or when a previous transition was seen to drop frames. The
 * dropped-frames flag is remembered in session storage so the first measured hiccup turns the
 * fallback on for the rest of the session.
 */

export const LOW_POWER_KEY = "powerscape-low-power";

export interface EffectPrefs {
  reducedMotion: boolean;
  reducedTransparency: boolean;
  droppedFrames: boolean;
}

/** True when any preference asks for reduced effects. */
export function shouldUseFallback(p: EffectPrefs): boolean {
  return p.reducedMotion || p.reducedTransparency || p.droppedFrames;
}

/** True when the OS asks to reduce transparency; injectable for tests, defaults to matchMedia. */
export function prefersReducedTransparency(mql?: { matches: boolean }): boolean {
  if (mql) return mql.matches;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-transparency: reduce)").matches;
}

/**
 * Samples animation frames and resolves true if at least `drops` inter-frame gaps exceed the
 * threshold, meaning the animation repeatedly dropped frames and the device can't hold 60fps.
 * A single gap is ignored: the transition's first rasterisation regularly stalls once even on
 * fast devices, and that one-off hiccup must not disable the zoom for the whole session.
 * `raf` and `now` are injectable so tests can drive it synchronously; by default it uses the
 * browser's requestAnimationFrame / performance.now. It is async so the real
 * requestAnimationFrame has time to deliver frames before the result lands.
 */
export function detectDroppedFrames(opts?: {
  frames?: number;
  raf?: (cb: (t: number) => void) => number;
  now?: () => number;
  thresholdMs?: number;
  drops?: number;
}): Promise<boolean> {
  const frames = opts?.frames ?? 24;
  const thresholdMs = opts?.thresholdMs ?? 29;
  const dropsNeeded = opts?.drops ?? 2;
  const now = opts?.now ?? (() => (typeof performance === "undefined" ? Date.now() : performance.now()));
  const raf =
    opts?.raf ??
    ((cb: (t: number) => void) =>
      typeof requestAnimationFrame === "function" ? requestAnimationFrame(cb) : 0);

  return new Promise((resolve) => {
    let last = now();
    let count = 0;
    let drops = 0;

    const step = () => {
      const t = now();
      const gap = t - last;
      last = t;
      count += 1;
      if (gap > thresholdMs) drops += 1;
      if (drops >= dropsNeeded || count >= frames) {
        resolve(drops >= dropsNeeded);
        return;
      }
      raf(step);
    };
    raf(step);
  });
}

function readStored(): boolean {
  try {
    return sessionStorage.getItem(LOW_POWER_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * React hook combining reduced motion, reduced transparency and the persisted dropped-frames flag.
 * Returns false outside a DOM (tests, SSR) so no fallback is forced.
 */
export function useLowPower(): boolean {
  const reducedMotion = useReducedMotion() ?? false;
  const [transparency, setTransparency] = useState(() => prefersReducedTransparency());
  const [stored, setStored] = useState(() => readStored());

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-reduced-transparency: reduce)");
    const onChange = () => setTransparency(media.matches);
    setTransparency(media.matches);
    media.addEventListener?.("change", onChange);
    return () => media.removeEventListener?.("change", onChange);
  }, []);

  return shouldUseFallback({ reducedMotion, reducedTransparency: transparency, droppedFrames: stored });
}

/** Persists the dropped-frames flag so later mounts of the hook see it. Exported for the caller. */
export function rememberDroppedFrames(dropped: boolean): void {
  try {
    if (dropped) sessionStorage.setItem(LOW_POWER_KEY, "1");
    else sessionStorage.removeItem(LOW_POWER_KEY);
  } catch {
    /* kept for this visit only */
  }
}
