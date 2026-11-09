import { describe, expect, it } from "vitest";
import {
  detectDroppedFrames,
  prefersReducedTransparency,
  rememberDroppedFrames,
  shouldUseFallback,
} from "./lowPower";

describe("shouldUseFallback", () => {
  it("is false when nothing asks for reduced effects", () => {
    expect(shouldUseFallback({ reducedMotion: false, reducedTransparency: false, droppedFrames: false })).toBe(false);
  });

  it("is true when any preference asks for reduced effects", () => {
    expect(shouldUseFallback({ reducedMotion: true, reducedTransparency: false, droppedFrames: false })).toBe(true);
    expect(shouldUseFallback({ reducedMotion: false, reducedTransparency: true, droppedFrames: false })).toBe(true);
    expect(shouldUseFallback({ reducedMotion: false, reducedTransparency: false, droppedFrames: true })).toBe(true);
  });
});

describe("prefersReducedTransparency", () => {
  it("reads the injected media query list", () => {
    expect(prefersReducedTransparency({ matches: true })).toBe(true);
    expect(prefersReducedTransparency({ matches: false })).toBe(false);
  });

  it("is false without a matchMedia (Node)", () => {
    expect(prefersReducedTransparency()).toBe(false);
  });
});

describe("detectDroppedFrames", () => {
  /** Drives frames synchronously with an injectable clock that advances by `step` ms each frame. */
  async function run(stepMs: number, frames = 24) {
    let t = 0;
    const raf = (cb: (t: number) => void) => {
      t += stepMs;
      cb(t);
      return 0;
    };
    return detectDroppedFrames({ frames, raf, now: () => t, thresholdMs: 29 });
  }

  it("reports no drops for smooth 60fps-like frames", async () => {
    expect(await run(16)).toBe(false);
  });

  it("ignores a single slow frame (first-rasterisation warm-up hiccup)", async () => {
    // One 50ms gap alone must not switch the zoom off for the session.
    let t = 0;
    let calls = 0;
    const raf = (cb: (t: number) => void) => {
      calls += 1;
      // Second frame comes 50ms late, everything else smooth.
      t += calls === 2 ? 50 : 16;
      cb(t);
      return 0;
    };
    expect(await detectDroppedFrames({ frames: 10, raf, now: () => t, thresholdMs: 29 })).toBe(false);
  });

  it("reports a drop when two frame gaps exceed the threshold", async () => {
    // Repeated late frames mean the transition can't hold 60fps.
    let t = 0;
    let calls = 0;
    const raf = (cb: (t: number) => void) => {
      calls += 1;
      t += calls === 2 || calls === 3 ? 50 : 16;
      cb(t);
      return 0;
    };
    expect(await detectDroppedFrames({ frames: 10, raf, now: () => t, thresholdMs: 29 })).toBe(true);
  });
});

describe("rememberDroppedFrames", () => {
  it("does not throw when storage is unavailable", () => {
    expect(() => rememberDroppedFrames(true)).not.toThrow();
    expect(() => rememberDroppedFrames(false)).not.toThrow();
  });
});
