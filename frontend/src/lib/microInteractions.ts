import type { Transition } from "motion/react";

/**
 * Reusable Motion.dev presets for hover / press / completion micro-interactions (§9 Phase 6).
 * Every preset collapses to an instant, inert value when the user prefers reduced motion, so a
 * component can call them and stay accessible without extra branching.
 */

/** A spring transition, or an instant one when motion is reduced. */
export function springMotion(reduced: boolean, overrides?: Partial<Transition>): Transition {
  return reduced ? { duration: 0 } : { type: "spring", stiffness: 380, damping: 34, ...overrides };
}

/** whileHover/whileTap targets for a subtle lift micro-interaction; empty when motion is reduced. */
export function hoverLift(reduced: boolean): {
  whileHover?: Record<string, unknown>;
  whileTap?: Record<string, unknown>;
} {
  if (reduced) return {};
  return {
    whileHover: { y: -2, scale: 1.01 },
    whileTap: { scale: 0.98 },
  };
}

/** Variants for a completion "pop" (a task ticked to Done): rest sits at scale 1, pop bursts and settles. */
export const completionPop: { rest: Record<string, unknown>; pop: Record<string, unknown> } = {
  rest: { scale: 1 },
  pop: { scale: [1, 1.35, 1], transition: { duration: 0.28, ease: "easeOut" } },
};
