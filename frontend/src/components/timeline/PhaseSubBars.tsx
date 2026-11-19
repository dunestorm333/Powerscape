import { isPhaseComplete, type ISODate, type PhaseDTO, type PhaseEscalation } from "@powerscape/shared";

/** A scheduled phase of a roadmap project. */
export type DatedPhaseDTO = PhaseDTO & { startDate: ISODate; endDate: ISODate };

const isDated = (p: PhaseDTO): p is DatedPhaseDTO => p.startDate !== null && p.endDate !== null;
import { motion, type Transition } from "motion/react";
import { memo, type KeyboardEvent } from "react";
import { tint } from "../../lib/color";
import { fillWidth, progressText, scheduleStatus } from "../../lib/timelineProgress";
import { PHASE_BAR_H, PHASE_BAR_Y, PHASE_ROW_H, phaseGeometry, phaseLineTop, type RowLayout } from "../../lib/timelineRows";
import { shortDate, type Scale } from "../../lib/timelineScale";
import { ESCALATION_HINT, ESCALATION_LABEL } from "../projects/PhaseEscalationBadge";
import { useWorkingCalendar } from "../../queries/useWorkspaceSettings";
import { UNSCHEDULED_LABEL } from "../../lib/phaseCanvas";
import { NEUTRAL_PROJECT_COLOR } from "../../lib/projectColor";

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
 * An expanded project's phases on the timeline, drawn inside its block: one line per phase, a sub-bar from its
 * start to its end filled to its progress, in a lighter tone of the project colour. Blocked
 * phases are hatched with a lock, complete ones get a check, and behind or overdue phases an
 * escalation badge (icon and text, the same level as the focus view's column header). An
 * unscheduled phase gets its line with "Unscheduled" and no bar. Activating one opens the
 * project's focus view at that phase. Phases can't be moved here: their dates are set together in
 * the project's Schedule dialog.
 */
export const PhaseSubBars = memo(function PhaseSubBars({
  projectName,
  color,
  phases,
  projectStart,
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
  phases: PhaseDTO[] | undefined;
  /** Where an unscheduled phase's line starts: the project's start. */
  projectStart: ISODate;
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
      {phases.map((phase, i) =>
        isDated(phase) ? (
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
        ) : (
          <UnscheduledPhaseLine
            key={phase.id}
            phase={phase}
            top={phaseLineTop(row, i)}
            x={scale.x(projectStart)}
            transition={transition}
            onOpen={() => onOpenPhase(row.projectId, phase.id)}
          />
        ),
      )}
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
  const status = scheduleStatus(phase, phase.progress, today, useWorkingCalendar());
  const dates = `${shortDate(phase.startDate)} to ${shortDate(phase.endDate)}`;
  const label = [
    `Phase ${phase.name}`,
    progressText(phase.progress),
    dates,
    complete ? "complete" : null,
    phase.isBlocked ? `waiting on ${phase.waitingOn.join(", ")}` : null,
    phase.escalation !== "on_track" ? `${ESCALATION_LABEL[phase.escalation].toLowerCase()}${status.reason ? `: ${status.reason}` : ""}` : null,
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
  const level = phase.escalation;
  const keys = [phase.isBlocked && "lock", complete && "done", level !== "on_track" && "escalation"].filter(Boolean) as string[];
  const keyWidth = (key: string) => (key === "escalation" ? escalationPillWidth(level) + 6 : 18);
  const textWidth = (phase.name.length + percentText.length) * 7.2;
  const labelWidth = keys.reduce((w, k) => w + keyWidth(k), 0) + textWidth;
  const inside = geometry.width >= labelWidth + 16;
  const start = inside ? geometry.x + 8 : end + 16;
  let cursor = start;
  const icons: { key: string; x: number }[] = [];
  for (const key of keys) {
    icons.push({ key, x: cursor });
    cursor += keyWidth(key);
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
        key === "escalation" ? (
          <EscalationPill key={key} x={x} y={PHASE_ROW_H / 2} level={level} reason={status.reason} />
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

/** A phase with no dates yet: its name and "Unscheduled" from the project's start, with no bar. */
function UnscheduledPhaseLine({
  phase,
  top,
  x,
  transition,
  onOpen,
}: {
  phase: PhaseDTO;
  top: number;
  x: number;
  transition: Transition;
  onOpen: () => void;
}) {
  const label = `Phase ${phase.name}, ${progressText(phase.progress)}, ${UNSCHEDULED_LABEL.toLowerCase()}`;
  const textWidth = (phase.name.length + UNSCHEDULED_LABEL.length + 3) * 7.2;
  return (
    <motion.g
      initial={{ opacity: 0, y: top }}
      animate={{ opacity: 1, y: top }}
      transition={transition}
      role="button"
      tabIndex={0}
      data-unscheduled-phase={phase.id}
      aria-label={`${label}. Open in the project view.`}
      onClick={onOpen}
      onKeyDown={(e: KeyboardEvent<SVGGElement>) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      className="cursor-pointer outline-none [&:focus-visible_.phase-shape]:stroke-indigo-300 [&:hover_.phase-shape]:stroke-zinc-400"
    >
      <title>{label}</title>
      <rect
        className="phase-shape"
        x={x}
        y={PHASE_BAR_Y}
        width={textWidth + 16}
        height={PHASE_BAR_H}
        rx={4}
        fill="none"
        // The same neutral dotted outline an untagged project's bar wears.
        stroke={NEUTRAL_PROJECT_COLOR}
        strokeOpacity={0.9}
        strokeWidth={1.5}
        strokeDasharray="2 3"
      />
      <text x={x + 8} y={PHASE_ROW_H / 2 + 5} className="pointer-events-none fill-zinc-300 text-[13px]">
        <tspan className="font-medium">{phase.name}</tspan>
        <tspan className="fill-zinc-500"> · {UNSCHEDULED_LABEL}</tspan>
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

/** Width of an escalation pill: glyph, gap and its word at the 11px badge size. */
function escalationPillWidth(level: PhaseEscalation): number {
  return 26 + ESCALATION_LABEL[level].length * 6.2;
}

/**
 * Escalation badge on a phase line: an icon and the level's word on an amber (Behind) or red
 * (Overdue) pill, never colour alone. The tooltip says why. Decorative for screen readers (the
 * phase's own label says it).
 */
function EscalationPill({ x, y, level, reason }: { x: number; y: number; level: PhaseEscalation; reason: string | null }) {
  if (level === "on_track") return null;
  const overdue = level === "overdue";
  const width = escalationPillWidth(level);
  return (
    <g transform={`translate(${x} ${y - 9})`} className="pointer-events-auto" aria-hidden>
      <title>{`${ESCALATION_HINT[level]}${reason ? ` (${reason})` : ""}`}</title>
      <rect width={width} height={18} rx={9} className={overdue ? "fill-red-500" : "fill-amber-400"} />
      <g
        transform="translate(6 3)"
        fill="none"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={overdue ? "stroke-white" : "stroke-stone-900"}
      >
        {overdue ? (
          <path d="M4.1 0.5 H7.9 L11.5 4.1 V7.9 L7.9 11.5 H4.1 L0.5 7.9 V4.1 Z" />
        ) : (
          <path d="M6 0.8 L11.4 11 H0.6 Z" />
        )}
        <path d={overdue ? "M6 3.4 V6.4 M6 8.6 V8.7" : "M6 4.4 V7.2 M6 9.2 V9.3"} />
      </g>
      <text x={21} y={13} className={`text-[11px] font-semibold ${overdue ? "fill-white" : "fill-stone-900"}`}>
        {ESCALATION_LABEL[level]}
      </text>
    </g>
  );
}
