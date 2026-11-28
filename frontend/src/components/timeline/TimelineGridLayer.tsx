import { motion, type Transition } from "motion/react";
import type { ProjectListItemDTO } from "@powerscape/shared";
import { projectColor } from "../../lib/projectColor";
import type { layoutRows } from "../../lib/timelineRows";
import type { Scale, Tick } from "../../lib/timelineScale";
import { GRID } from "./timelineGrid";

type Layout = ReturnType<typeof layoutRows>;

/**
 * The timeline body's background, drawn under the chains and bars: period bands, tick lines, each
 * project's row (and its phases' tint), the hovered row, today's line and the active bar's guides.
 */
export function TimelineGridLayer({
  scale,
  major,
  minor,
  periodBands,
  layout,
  bodyHeight,
  rowTransition,
  activeRow,
  todayX,
  active,
}: {
  scale: Scale;
  major: Tick[];
  minor: Tick[];
  periodBands: { x: number; width: number; shaded: boolean }[];
  layout: Layout;
  bodyHeight: number;
  rowTransition: Transition;
  activeRow: { top: number; height: number } | undefined;
  todayX: number;
  active: { project: ProjectListItemDTO; x: number; width: number } | null;
}) {
  return (
    <>
    {periodBands.map((b) =>
      b.shaded ? <rect key={`b${b.x}`} x={b.x} y={0} width={b.width} height={bodyHeight} className={GRID.band} /> : null,
    )}
    {minor.map((t) => (
      <line key={`m${t.date}`} x1={t.x} x2={t.x} y1={0} y2={bodyHeight} className={GRID.minor} />
    ))}
    {major.map((t) => (
      <line key={`M${t.date}`} x1={t.x} x2={t.x} y1={0} y2={bodyHeight} className={GRID.major} />
    ))}
    {layout.rows.map((row) => (
      <g key={`r${row.projectId}`}>
        {row.lines > 0 && (
          <motion.rect
            initial={false}
            animate={{ y: row.phasesTop, height: row.height - (row.phasesTop - row.top) }}
            transition={rowTransition}
            x={0}
            width={scale.width}
            className="fill-zinc-50/[0.02]"
          />
        )}
        <motion.line
          initial={false}
          animate={{ y1: row.top + row.height, y2: row.top + row.height }}
          transition={rowTransition}
          x1={0}
          x2={scale.width}
          className={GRID.row}
        />
      </g>
    ))}
    {activeRow && (
      <rect x={0} y={activeRow.top} width={scale.width} height={activeRow.height} className="fill-zinc-50/[0.03]" />
    )}

    <line x1={todayX} x2={todayX} y1={0} y2={bodyHeight} className="stroke-indigo-400" strokeWidth={1.5} strokeDasharray="4 4" />

    {active &&
      [active.x, active.x + active.width].map((x) => (
        <line
          key={`guide${x}`}
          x1={x}
          x2={x}
          y1={0}
          y2={bodyHeight}
          stroke={projectColor(active.project)}
          strokeOpacity={0.7}
          strokeDasharray="3 3"
          pointerEvents="none"
        />
      ))}
    </>
  );
}
