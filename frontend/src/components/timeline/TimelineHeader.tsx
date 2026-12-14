import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import type { ComponentProps } from "react";
import type { ISODate, ProjectListItemDTO } from "@powerscape/shared";
import { projectColor } from "../../lib/projectColor";
import { shortDate, type Scale, type Tick } from "../../lib/timelineScale";
import { LabelColumnHandle } from "./LabelColumnHandle";
import { GRID, HEADER_H, HEADER_ROW } from "./timelineGrid";

/**
 * The timeline's sticky header: the "Project" cell (with the button that collapses the label
 * column, and its resize handle) and the date ruler, which shows the hovered, focused or dragged
 * bar's dates.
 */
export function TimelineHeader({
  scale,
  major,
  minor,
  periodBands,
  todayX,
  active,
  labelW,
  labelSlide,
  labelColumn,
  toggleLabels,
  labelHandle,
}: {
  scale: Scale;
  major: Tick[];
  minor: Tick[];
  periodBands: { x: number; width: number; shaded: boolean }[];
  todayX: number;
  /** The bar whose dates the header shows, with its geometry. */
  active: { project: ProjectListItemDTO; dates: { start: ISODate; end: ISODate }; x: number; width: number } | null;
  labelW: number;
  /** The label column's width transition classes. */
  labelSlide: string;
  labelColumn: { collapsed: boolean };
  toggleLabels: () => void;
  labelHandle: ComponentProps<typeof LabelColumnHandle>;
}) {
  return (
    <div data-timeline-header className="sticky top-0 z-20 flex" style={{ height: HEADER_H }}>
      <div
        data-timeline-sticky
        className={`sticky left-0 z-30 flex items-end border-r border-b border-zinc-700 bg-zinc-950 pb-2 text-xs font-medium tracking-wide text-zinc-400 uppercase ${labelSlide} ${
          labelColumn.collapsed ? "justify-center px-1" : "justify-between pr-2 pl-4"
        }`}
        style={{ width: labelW, minWidth: labelW }}
      >
        {!labelColumn.collapsed && <span className="truncate">Project</span>}
        <button
          type="button"
          onClick={toggleLabels}
          aria-expanded={!labelColumn.collapsed}
          aria-label={labelColumn.collapsed ? "Show project column" : "Collapse project column"}
          title={labelColumn.collapsed ? "Show project column" : "Collapse project column"}
          className="-mb-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-zinc-500 normal-case transition-colors hover:bg-zinc-800 hover:text-zinc-200"
        >
          {labelColumn.collapsed ? <PanelLeftOpen size={14} aria-hidden /> : <PanelLeftClose size={14} aria-hidden />}
        </button>
        <LabelColumnHandle {...labelHandle} />
      </div>
      <svg data-timeline-pan data-timeline-sticky width={scale.width} height={HEADER_H} className="shrink-0 cursor-grab border-b border-zinc-700 bg-zinc-950" aria-hidden>
        {periodBands.map((b) =>
          b.shaded ? <rect key={b.x} x={b.x} y={0} width={b.width} height={HEADER_H} className={GRID.band} /> : null,
        )}
        <line x1={0} x2={scale.width} y1={HEADER_ROW} y2={HEADER_ROW} className={GRID.minor} />
        {major.map((t) => (
          <g key={t.date}>
            <line x1={t.x} x2={t.x} y1={0} y2={HEADER_H} className={GRID.major} />
            <text x={t.x + 8} y={19} className="fill-zinc-100 text-[13px] font-semibold">
              {t.label}
            </text>
          </g>
        ))}
        {minor.map((t) => (
          <g key={t.date}>
            <line x1={t.x} x2={t.x} y1={HEADER_ROW} y2={HEADER_H} className={GRID.minor} />
            <text x={t.x + 5} y={46} className="fill-zinc-400 text-[11px] tabular-nums">
              {t.label}
            </text>
          </g>
        ))}
        <line x1={todayX} x2={todayX} y1={HEADER_ROW} y2={HEADER_H} className="stroke-indigo-400" strokeWidth={1.5} />
        {active && (
          <g>
            <rect
              x={active.x}
              y={HEADER_ROW + 4}
              width={active.width}
              height={HEADER_H - HEADER_ROW - 8}
              rx={4}
              fill={projectColor(active.project)}
            />
            <text
              x={active.x + active.width / 2}
              y={46}
              textAnchor="middle"
              className="fill-white text-[11px] font-semibold tabular-nums"
            >
              {active.dates.start === active.dates.end
                ? shortDate(active.dates.start)
                : `${shortDate(active.dates.start)} – ${shortDate(active.dates.end)}`}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}
