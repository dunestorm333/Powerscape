import type { DependencyDTO } from "@powerscape/shared";
import { motion } from "motion/react";
import { memo } from "react";
import { barSpring, instant } from "../../lib/animations";

/** A project-to-project link between two bars; `y1`/`y2` are the bars' vertical centres. */
export const DependencyArrow = memo(function DependencyArrow({
  dependency: d,
  predX,
  predWidth,
  succX,
  succWidth,
  y1,
  y2,
  instantly,
}: {
  dependency: DependencyDTO;
  predX: number;
  predWidth: number;
  succX: number;
  succWidth: number;
  y1: number;
  y2: number;
  instantly: boolean;
}) {
  const predEnd = predX + predWidth;
  const succEnd = succX + succWidth;
  let path: string;
  if (d.type === "SS") {
    const c = 24;
    path = `M ${predX} ${y1} C ${predX - c} ${y1}, ${succX - c} ${y2}, ${succX - 1} ${y2}`;
  } else if (d.type === "FF") {
    const c = 24;
    path = `M ${predEnd} ${y1} C ${predEnd + c} ${y1}, ${succEnd + c} ${y2}, ${succEnd + 1} ${y2}`;
  } else {
    const c = Math.max(20, Math.min(80, Math.abs(succX - predEnd) / 2 + 16));
    path = `M ${predEnd} ${y1} C ${predEnd + c} ${y1}, ${succX - c} ${y2}, ${succX - 1} ${y2}`;
  }
  return (
    <motion.path
      initial={false}
      animate={{ d: path }}
      transition={instantly ? instant : barSpring}
      fill="none"
      className="stroke-zinc-500"
      strokeWidth={1.5}
      markerEnd="url(#arrow)"
    >
      <title>{`${d.type}${d.lagDays ? ` ${d.lagDays > 0 ? "+" : ""}${d.lagDays}d` : ""}`}</title>
    </motion.path>
  );
});
