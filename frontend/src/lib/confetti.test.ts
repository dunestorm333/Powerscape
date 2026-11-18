import { describe, expect, it } from "vitest";
import { advanceParticle, burstSize, makeParticles, shouldCelebrate } from "./confetti";

/** A deterministic pseudo-random sequence, so particles can be compared exactly. */
function seeded(seed = 42): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

describe("shouldCelebrate", () => {
  it("is off when the user prefers reduced motion", () => {
    expect(shouldCelebrate({ matches: true })).toBe(false);
  });

  it("is on when motion is allowed", () => {
    expect(shouldCelebrate({ matches: false })).toBe(true);
  });

  it("is off without a DOM (tests, SSR)", () => {
    expect(shouldCelebrate()).toBe(false);
  });
});

describe("burstSize", () => {
  it("scales with the screen, with a floor and a ceiling", () => {
    expect(burstSize(320)).toBe(90);
    expect(burstSize(1440)).toBe(180);
    expect(burstSize(4000)).toBe(220);
  });
});

describe("makeParticles", () => {
  it("makes the requested number of pieces spread across the top edge", () => {
    const particles = makeParticles(1200, 800, 90, seeded());
    expect(particles).toHaveLength(90);
    for (const p of particles) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(1200);
      // Every piece starts above the viewport, so it rains in from the top.
      expect(p.y).toBeLessThan(0);
      expect(p.vy).toBeGreaterThan(0);
      expect(p.w).toBeGreaterThan(0);
      expect(p.h).toBeGreaterThan(0);
      expect(p.color).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it("keeps ribbons and dots mixed", () => {
    const kinds = new Set(makeParticles(1200, 800, 200, seeded()).map((p) => p.kind));
    expect(kinds).toEqual(new Set(["ribbon", "dot"]));
  });

  it("uses less force on a phone width", () => {
    const phone = makeParticles(390, 800, 20, seeded());
    const desktop = makeParticles(1440, 800, 20, seeded());
    expect(Math.max(...phone.map((p) => p.vy))).toBeLessThan(Math.max(...desktop.map((p) => p.vy)));
  });
});

describe("advanceParticle", () => {
  const base = makeParticles(1200, 800, 1, seeded())[0]!;

  it("falls under gravity and spins", () => {
    const p = { ...base };
    advanceParticle(p, 0.1, 1200, 800);
    expect(p.y).toBeGreaterThan(base.y);
    expect(p.vy).toBeGreaterThan(base.vy);
    expect(p.rot).not.toBe(base.rot);
  });

  it("is culled once it falls past the bottom", () => {
    const p = { ...base, y: 900, vy: 400 };
    expect(advanceParticle(p, 0.1, 1200, 800)).toBe(false);
  });

  it("is culled when it drifts far off either side", () => {
    expect(advanceParticle({ ...base, x: -80, vx: 0, sway: 0 }, 0.1, 1200, 800)).toBe(false);
    expect(advanceParticle({ ...base, x: 1280, vx: 0, sway: 0 }, 0.1, 1200, 800)).toBe(false);
  });

  it("never outlives its maximum age", () => {
    const p = { ...base, age: 7.99, y: 100, vy: 0 };
    expect(advanceParticle(p, 0.05, 1200, 800)).toBe(false);
  });
});

describe("confetti colour", () => {
  it("draws every piece in the given colour", () => {
    const pieces = makeParticles(800, 600, 40, Math.random, "#123456");
    expect(pieces.every((p) => p.color === "#123456")).toBe(true);
  });

  it("falls back to the shared palette without one", () => {
    const pieces = makeParticles(800, 600, 200);
    expect(new Set(pieces.map((p) => p.color)).size).toBeGreaterThan(1);
  });
});
