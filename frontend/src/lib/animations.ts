import type { Transition } from "motion/react";

/** Spring used for bars settling into new positions. */
export const barSpring: Transition = { type: "spring", stiffness: 380, damping: 34, mass: 0.8 };

/** Staggered spring for dependents shifted by a move. */
export function shiftTransition(order: number | undefined): Transition {
  return order === undefined ? barSpring : { ...barSpring, delay: 0.08 + order * 0.06 };
}

export const instant: Transition = { duration: 0 };

/** Fades for switching top-level tabs: quick ease so switches stay snappy but fluid. */
export const pageIn: Transition = { duration: 0.22, ease: [0.22, 1, 0.36, 1] };
export const pageOut: Transition = { duration: 0.12, ease: "easeIn" };

/** Opacity-only fade used when motion is reduced (§5.3): no travel, but still a visible switch. */
export const crossFade: Transition = { duration: 0.15, ease: "easeOut" };

export const PROJECT_COLORS = ["#6366f1", "#8b5cf6", "#ec4899", "#f43f5e", "#f97316", "#eab308", "#22c55e", "#14b8a6", "#06b6d4", "#3b82f6"];
