/** Deterministic randomness: one seeded generator, so repeated runs produce the same data. Call order matters. */

/** mulberry32: small, fast and stable across Node versions, so the sample data never drifts. */
export function createRandom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const random = createRandom(20261107);
export const chance = (probability: number) => random() < probability;
export const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
