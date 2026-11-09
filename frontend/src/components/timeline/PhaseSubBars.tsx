import { defaultCalendar, isPhaseComplete, type ISODate, type PhaseDTO } from "@powerscape/shared";

/** A phase of a roadmap project: always dated. */
export type DatedPhaseDTO = PhaseDTO & { startDate: ISODate; endDate: ISODate };
import { motion, type Transition } from "motion/react";
import { memo, type KeyboardEvent } from "react";
import { tint } from "../../lib/color";
import { fillWidth, progressText, scheduleStatus } from "../../lib/timelineProgress";
import { PHASE_BAR_H, PHASE_BAR_Y, PHASE_ROW_H, phaseGeometry, phaseLineTop, type RowLayout } from "../../lib/timelineRows";
import { shortDate, type Scale } from "../../lib/timelineScale";
import { BehindBadge } from "./ProjectRow";

/** Hatch for blocked phases, defined once in the timeline's <defs>. */
export const BLOCKED_HATCH_ID = "phase-blocked-hatch";

export function BlockedHatch() {
  return (
    <pattern id={BLOCKED_HATCH_ID} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1={0} y1={0} x2={0} y2={6} className="stroke-zinc-950" strokeOpacity={0.55} strokeWidth={2.5} />
    </pattern>
  );
}

/**
 * An expanded project's phases on the timeline (§2.4), drawn inside its block: one line per phase, a sub-bar from its
 * start to its end filled to its progress, in a lighter tone of the project colour. Blocked
 * phases are hatched with a lock, complete ones get a check, and phases behind schedule a
 * badge. Activating one opens the project's focus view at that phase. Phases can't be moved
 * here: their dates are set together in the project's Schedule dialog.
 */
export const PhaseSubBars = memo(function PhaseSubBars({
  projectName,
  color,
  phases,
  state,
  row,
  scale,
  today,
  transition,
  shiftX,
  onOpenPhase,
}: {
  projectName: string;
  color: string;
  phases: DatedPhaseDTO[] | undefined;
  state: "loading" | "error" | "ready";
  row: RowLayout;
  scale: Scale;
  today: ISODate;
  transition: Transition;
  /** How far the project block has moved from its saved dates (a drag or move preview). */
  shiftX: number;
  onOpenPhase: (projectId: number, phaseId: number) => void;
}) {
  if (state !== "ready" || !phases) return null;
  const light = tint(color, 0.35);
  return (
    <g role="listitem" aria-label={`Phases of ${projectName}`} transform={`translate(${shiftX} 0)`}>
      {phases.map((phase, i) => (
        <PhaseSubBar
          key={phase.id}
          phase={phase}
          top={phaseLineTop(row, i)}
          color={light}
          scale={scale}
          today={today}
          transition={transition}
          onOpen={() => onOpenPhase(row.projectId, phase.id)}
        />
      ))}
    </g>
  );
});

function PhaseSubBar({
  phase,
  top,
  color,
  scale,
  today,
  transition,
  onOpen,
}: {
  phase: DatedPhaseDTO;
  top: number;
  color: string;
  scale: Scale;
  today: ISODate;
  transition: Transition;
  onOpen: () => void;
}) {
  const geometry = phaseGeometry(scale, phase);
  const complete = phase.progress.total > 0 && isPhaseComplete(phase.progress);
  const status = scheduleStatus(phase, phase.progress, today, defaultCalendar);
  const dates = `${shortDate(phase.startDate)} to ${shortDate(phase.endDate)}`;
  const label = [
    `Phase ${phase.name}`,
    progressText(phase.progress),
    dates,
    complete ? "complete" : null,
    phase.isBlocked ? `waiting on ${phase.waitingOn.join(", ")}` : null,
    status.reason ? `behind: ${status.reason}` : null,
  ]
    .filter(Boolean)
    .join(", ");

  const onKeyDown = (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onOpen();
    }
  };

  const y = PHASE_BAR_Y;
  const clipId = `phase-clip-${phase.id}`;
  const end = geometry.x + geometry.width;
  // Status icons then "Name · 80%": inside the bar when it's wide enough, otherwise to its right on a backing.
  const percentText = ` · ${phase.progress.percent === null ? "No tasks" : `${phase.progress.percent}%`}`;
  const keys = [phase.isBlocked && "lock", complete && "done", status.behind && "behind"].filter(Boolean) as string[];
  const textWidth = (phase.name.length + percentText.length) * 7.2;
  const labelWidth = keys.length * 18 + textWidth;
  const inside = geometry.width >= labelWidth + 16;
  const start = inside ? geometry.x + 8 : end + 16;
  let cursor = start;
  const icons: { key: string; x: number }[] = [];
  for (const key of keys) {
    icons.push({ key, x: cursor });
    cursor += 18;
  }
  const labelEnd = cursor + textWidth;

  return (
    <motion.g
      initial={{ opacity: 0, y: top }}
      animate={{ opacity: 1, y: top }}
      transition={transition}
      role="button"
      tabIndex={0}
      aria-label={`${label}. Open in the project view.`}
      onClick={onOpen}
      onKeyDown={onKeyDown}
      className={`cursor-pointer outline-none [&:focus-visible_.phase-shape]:stroke-indigo-300 [&:focus-visible_.phase-shape]:stroke-2 [&:hover_.phase-shape]:stroke-zinc-50/60`}
    >
      <title>{label}</title>
      {/* Generous hit area across the line. */}
      <rect
        x={geometry.x - 6}
        y={0}
        width={Math.max(end, labelEnd) - geometry.x + 12}
        height={PHASE_ROW_H}
        fill="transparent"
      />
          <defs>
            <clipPath id={clipId}>
              <rect x={geometry.x} y={y} width={geometry.width} height={PHASE_BAR_H} rx={4} />
            </clipPath>
          </defs>
          <rect x={geometry.x} y={y} width={geometry.width} height={PHASE_BAR_H} rx={4} fill={color} fillOpacity={0.3} />
          <rect
            x={geometry.x}
            y={y}
            width={fillWidth(geometry.width, phase.progress)}
            height={PHASE_BAR_H}
            fill={color}
            fillOpacity={0.95}
            clipPath={`url(#${clipId})`}
          />
          {phase.isBlocked && (
            <rect x={geometry.x} y={y} width={geometry.width} height={PHASE_BAR_H} rx={4} fill={`url(#${BLOCKED_HATCH_ID})`} />
          )}
          <rect
            className={`phase-shape ${complete ? "stroke-emerald-400" : "stroke-transparent"}`}
            x={geometry.x}
            y={y}
            width={geometry.width}
            height={PHASE_BAR_H}
            rx={4}
            fill="none"
            strokeWidth={complete ? 1.5 : 1}
          />
        
      {!inside && (
        <rect
          x={start - 6}
          y={PHASE_ROW_H / 2 - 11}
          width={labelEnd - start + 12}
          height={22}
          rx={5}
          className="fill-zinc-950"
          fillOpacity={0.5}
          pointerEvents="none"
        />
      )}
      {icons.map(({ key, x }) =>
        key === "behind" ? (
          <BehindBadge key={key} x={x + 7} y={PHASE_ROW_H / 2} reason={status.reason} />
        ) : (
          <g key={key} transform={`translate(${x} ${PHASE_ROW_H / 2 - 7})`} aria-hidden>
            {key === "lock" ? <LockGlyph /> : <CheckGlyph />}
          </g>
        ),
      )}
      <text x={cursor} y={PHASE_ROW_H / 2 + 5} className={`pointer-events-none fill-zinc-300 text-[13px] ${inside ? "stroke-zinc-950/60 [paint-order:stroke]" : ""}`}
        strokeWidth={inside ? 3 : 0}
        strokeLinejoin="round"
      >
        <tspan className="font-medium">{phase.name}</tspan>
        <tspan className={inside ? "" : "fill-zinc-500 tabular-nums"}>{percentText}</tspan>
      </text>
    </motion.g>
  );
}

/** 14×14 lock (blocked: waiting on another phase). */
function LockGlyph() {
  return (
    <g className="stroke-zinc-400" fill="none" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
      <title>Blocked</title>
      <rect x={2.5} y={6.5} width={9} height={6.5} rx={1.5} />
      <path d="M4.5 6.5 V4.5 a2.5 2.5 0 0 1 5 0 V6.5" />
    </g>
  );
}

/** 14×14 check in a circle (complete). */
function CheckGlyph() {
  return (
    <g className="stroke-emerald-400" fill="none" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
      <title>Complete</title>
      <circle cx={7} cy={7} r={6} />
      <path d="M4.3 7.2 L6.2 9 L9.8 5.2" />
    </g>
  );
}
