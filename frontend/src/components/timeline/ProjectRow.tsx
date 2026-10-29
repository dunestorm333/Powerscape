import type { PhaseDTO, ProjectListItemDTO } from "@powerscape/shared";
import { ChevronRight, Lock, Pin } from "lucide-react";
import { motion, type Transition } from "motion/react";
import { memo, type KeyboardEvent, type PointerEvent } from "react";
import { instant, shiftTransition } from "../../lib/animations";
import { fillWidth, progressText, type ScheduleStatus } from "../../lib/timelineProgress";
import { BAR_H, PHASE_ROW_H, ROW_H } from "../../lib/timelineRows";

export interface BarHandlers {
  onPointerDown: (e: PointerEvent<SVGGElement>) => void;
  onPointerMove: (e: PointerEvent<SVGGElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onClick: () => void;
  onKeyDown: (e: KeyboardEvent<SVGGElement>) => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
}

export const canEdit = (p: { myRole: string; status: string }) => p.myRole !== "viewer" && p.status !== "archived";

/**
 * The label block left of a project's bar (§2.1): toggle to show its phases, colour dot, title,
 * progress and up to three lines of description; when expanded, one line per phase below.
 */
export const ProjectLabel = memo(function ProjectLabel({
  project: p,
  height,
  expanded,
  phases,
  phasesState,
  active,
  transition,
  onToggle,
  onOpen,
}: {
  project: ProjectListItemDTO;
  height: number;
  expanded: boolean;
  phases: PhaseDTO[] | undefined;
  phasesState: "loading" | "error" | "ready";
  active: boolean;
  transition: Transition;
  onToggle: (projectId: number) => void;
  onOpen: (projectId: number) => void;
}) {
  const phaseListId = `timeline-phases-${p.id}`;
  return (
    <motion.div
      layout="position"
      initial={false}
      animate={{ height }}
      transition={transition}
      className={`overflow-hidden border-b border-zinc-800/70 ${active ? "bg-zinc-900" : ""}`}
    >
      <div className="flex" style={{ height: ROW_H }}>
        <button
          type="button"
          onClick={() => onToggle(p.id)}
          aria-expanded={expanded}
          aria-controls={expanded ? phaseListId : undefined}
          aria-label={`${expanded ? "Hide" : "Show"} phases of ${p.name}`}
          title={expanded ? "Hide phases" : "Show phases"}
          className="flex w-8 shrink-0 items-center justify-center text-zinc-500 hover:bg-zinc-900 hover:text-zinc-200"
        >
          <motion.span initial={false} animate={{ rotate: expanded ? 90 : 0 }} transition={transition} className="flex">
            <ChevronRight size={16} aria-hidden />
          </motion.span>
        </button>
        <button
          type="button"
          onClick={() => onOpen(p.id)}
          className="flex min-w-0 flex-1 flex-col justify-center gap-1 pr-4 text-left hover:bg-zinc-900"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-full" style={{ background: p.colorTag }} />
            <span className={`truncate font-medium ${p.status === "completed" ? "text-zinc-500" : ""}`}>{p.name}</span>
            {p.isPinned && <Pin size={12} className="shrink-0 text-zinc-500" aria-label="Pinned" />}
            {!canEdit(p) && <Lock size={12} className="shrink-0 text-zinc-600" aria-label="Read only" />}
            {p.progress.percent !== null && (
              <span className="ml-auto shrink-0 text-xs text-zinc-500 tabular-nums" aria-label={progressText(p.progress)}>
                {p.progress.percent}%
              </span>
            )}
          </span>
          {p.description.trim() !== "" && (
            <span className="line-clamp-3 pl-[18px] text-xs leading-tight text-zinc-500">{p.description}</span>
          )}
        </button>
      </div>
      {expanded && (
        // The sub-bars on the timeline carry the full, focusable descriptions; these lines are a
        // visual index that stays in view when the timeline scrolls sideways.
        <ul id={phaseListId} aria-hidden className="pr-4 pl-10 text-xs text-zinc-400">
          {phasesState === "ready" && phases?.length === 0 ? (
            <li className="flex items-center text-zinc-500" style={{ height: PHASE_ROW_H }}>
              No phases with tasks
            </li>
          ) : phasesState === "ready" && phases ? (
            phases.map((ph) => (
              <li key={ph.id} className="flex items-center gap-2" style={{ height: PHASE_ROW_H }}>
                <span className="truncate">{ph.name}</span>
                <span className="ml-auto shrink-0 text-zinc-500 tabular-nums">
                  {ph.progress.percent === null ? "—" : `${ph.progress.percent}%`}
                </span>
              </li>
            ))
          ) : (
            <li className="flex items-center text-zinc-500" style={{ height: PHASE_ROW_H }}>
              {phasesState === "error" ? "Couldn't load phases" : "Loading phases…"}
            </li>
          )}
        </ul>
      )}
    </motion.div>
  );
});

/**
 * A project's bar, filled to its overall progress (done ÷ all tasks across its phases), with a
 * "behind" badge when less is done than the share of its dates already elapsed.
 */
export const ProjectBar = memo(function ProjectBar({
  project: p,
  y,
  x,
  width,
  ghostX,
  ghostWidth,
  conflict,
  dragging,
  following,
  shiftOrder,
  reduced,
  editable,
  locked,
  blockHeight,
  status,
  handlers,
}: {
  project: ProjectListItemDTO;
  y: number;
  x: number;
  width: number;
  ghostX: number | null;
  ghostWidth: number;
  conflict: boolean;
  /** Being dragged (moved past the click threshold). */
  dragging: boolean;
  /** Under the pointer for a drag: follows it without springing. */
  following: boolean;
  shiftOrder: number | undefined;
  reduced: boolean;
  editable: boolean;
  /** The roadmap's move lock is on: the bar can be opened but not moved. */
  locked: boolean;
  /** BAR_H collapsed; the taller block over the phase rows when expanded. */
  blockHeight: number;
  status: ScheduleStatus;
  handlers: BarHandlers;
}) {
  const transition = following || reduced ? instant : shiftTransition(shiftOrder);
  const labelInside = width > 90;
  const filled = fillWidth(width, p.progress);
  const done = p.status === "completed";
  const showPercent = p.progress.percent !== null && width > 150;
  const clipId = `bar-clip-${p.id}`;
  const movable = editable && !locked;
  const label = [
    `${p.name}, ${p.startDate} to ${p.predictedEndDate}`,
    progressText(p.progress),
    status.reason ? `behind: ${status.reason}` : null,
    p.isPinned ? "pinned" : null,
    editable && locked ? "roadmap is locked" : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <g>
      {ghostX !== null && (
        <rect
          x={ghostX}
          y={y}
          width={ghostWidth}
          height={blockHeight}
          rx={7}
          fill="none"
          stroke={p.colorTag}
          strokeOpacity={0.5}
          strokeDasharray="4 3"
        />
      )}
      <motion.g
        role="listitem"
        tabIndex={0}
        aria-label={`${label}${movable ? ". Use arrow keys to move." : ""}`}
        initial={false}
        animate={{ x, y }}
        transition={transition}
        className={`outline-none ${movable ? (dragging ? "cursor-grabbing" : "cursor-grab") : "cursor-pointer"}`}
        style={{ touchAction: "none" }}
        {...handlers}
      >
        <title>{label}</title>
        <motion.g
          initial={false}
          animate={{ scale: dragging ? 1.03 : 1 }}
          transition={transition}
          style={{ filter: dragging ? "drop-shadow(0 6px 12px rgb(0 0 0 / 0.5))" : undefined, transformOrigin: "center" }}
        >
          <defs>
            <clipPath id={clipId}>
              <motion.rect initial={false} animate={{ width, height: blockHeight }} transition={transition} rx={7} />
            </clipPath>
          </defs>
          {/* The whole bar (the focus view zooms out of this rect): the unfilled part. */}
          <motion.rect
            data-project-bar={p.id}
            initial={false}
            animate={{ width, height: blockHeight }}
            transition={transition}
            rx={7}
            fill={p.colorTag}
            fillOpacity={done ? 0.2 : 0.42}
          />
          {/* Done share, solid: on the title strip only, so expanded phases stay readable below it. */}
          <motion.rect
            initial={false}
            animate={{ width: filled }}
            transition={reduced ? instant : transition}
            height={BAR_H}
            clipPath={`url(#${clipId})`}
            fill={p.colorTag}
            fillOpacity={done ? 0.45 : 0.95}
            pointerEvents="none"
          />
          <motion.rect
            initial={false}
            animate={{ width, height: blockHeight }}
            transition={transition}
            rx={7}
            fill="none"
            className={conflict ? "stroke-rose-400" : p.isPinned ? "stroke-zinc-50" : "stroke-transparent"}
            strokeOpacity={conflict ? 1 : 0.5}
            strokeWidth={conflict ? 2 : 1}
            strokeDasharray={p.isPinned && !conflict ? "3 2" : undefined}
            pointerEvents="none"
          />
        </motion.g>
        {labelInside ? (
          // The label is drawn twice: white over the solid (done) part and in the theme's text
          // colour over the pale (open) part, each clipped to its side, so it reads in both themes.
          <foreignObject x={0} y={0} width={width} height={BAR_H} pointerEvents="none">
            <div className="relative h-full text-xs font-semibold">
              <BarLabel name={p.name} percent={showPercent ? p.progress.percent : null} className="text-zinc-50" clip={`inset(0 0 0 ${filled}px)`} />
              <BarLabel name={p.name} percent={showPercent ? p.progress.percent : null} className="text-white" clip={`inset(0 ${width - filled}px 0 0)`} />
            </div>
          </foreignObject>
        ) : (
          <text x={width + 8} y={BAR_H / 2 + 4} className="pointer-events-none fill-zinc-300 text-xs font-medium">
            {p.name}
            {p.progress.percent !== null ? ` · ${p.progress.percent}%` : ""}
          </text>
        )}
        {status.behind && <BehindBadge x={width - 4} y={-4} reason={status.reason} />}
      </motion.g>
    </g>
  );
});

function BarLabel({ name, percent, className, clip }: { name: string; percent: number | null; className: string; clip: string }) {
  return (
    <div className={`absolute inset-0 flex items-center gap-2 px-2.5 ${className}`} style={{ clipPath: clip }} aria-hidden>
      <span className="truncate">{name}</span>
      {percent !== null && <span className="ml-auto shrink-0 tabular-nums">{percent}%</span>}
    </div>
  );
}

/** Small amber "!" badge; the tooltip says why. Decorative for screen readers (the owner's label says it). */
export function BehindBadge({ x, y, reason, size = 14 }: { x: number; y: number; reason: string | null; size?: number }) {
  const r = size / 2;
  return (
    <g transform={`translate(${x} ${y})`} className="pointer-events-auto">
      <title>{`Behind schedule: ${reason ?? ""}`}</title>
      <circle r={r} className="fill-amber-400 stroke-zinc-950" strokeWidth={1.5} />
      <text y={r * 0.55} textAnchor="middle" fill="#1c1917" className="text-[10px] font-bold" aria-hidden>
        !
      </text>
    </g>
  );
}
