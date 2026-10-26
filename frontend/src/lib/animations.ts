import type { Transition } from "motion/react";

/** Spring used for bars settling into new positions. */
export const barSpring: Transition = { type: "spring", stiffness: 380, damping: 34, mass: 0.8 };

/** Staggered spring for dependents shifted by a move. */
export function shiftTransition(order: number | undefined): Transition {
  return order === undefined ? barSpring : { ...barSpring, delay: 0.08 + order * 0.06 };
}

export const instant: Transition = { duration: 0 };

export const PROJECT_COLORS = ["#6366f1", "#8b5cf6", "#ec4899", "#f43f5e", "#f97316", "#eab308", "#22c55e", "#14b8a6", "#06b6d4", "#3b82f6"];
