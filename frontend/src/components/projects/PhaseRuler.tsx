import { todayISO, type PhaseDTO } from "@powerscape/shared";
import { rulerLayout, rulerMonths, rulerOffset } from "../../lib/phaseCanvas";
import { shortDate } from "../../lib/timelineScale";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Slim date ruler across the top of the phase canvas (§5.5): spans the project's dates, so the
 * panel reads as the project bar opened up. Each phase sits under its dates, filled to its
 * progress; overlapping phases stack into lanes. Clicking a phase brings its column into view.
 */
export function PhaseRuler({
  phases,
  projectStart,
  projectEnd,
  onSelect,
}: {
  phases: PhaseDTO[];
  projectStart: string;
  projectEnd: string;
  onSelect: (phaseId: number) => void;
}) {
  const layout = rulerLayout(phases, projectStart, projectEnd);
  const byId = new Map(phases.map((p) => [p.id, p]));
  const today = rulerOffset(layout, todayISO());
  const LANE = 18;

  return (
    <div className="select-none" aria-label="Phase dates" role="group">
      <div className="relative mb-1 h-4 text-[11px] text-zinc-500 tabular-nums">
        <span className="absolute left-0">{shortDate(layout.start)}</span>
        {rulerMonths(layout.start, layout.end).map((m) => (
          <span key={m.date} className="absolute hidden -translate-x-1/2 sm:block" style={{ left: `${m.left}%` }}>
            {MONTHS[Number(m.date.slice(5, 7)) - 1]}
          </span>
        ))}
        <span className="absolute right-0">{shortDate(layout.end)}</span>
      </div>
      <div className="relative rounded-md bg-zinc-800/50" style={{ height: layout.lanes * LANE + 6 }}>
        {rulerMonths(layout.start, layout.end).map((m) => (
          <div key={m.date} className="absolute inset-y-0 w-px bg-zinc-700/60" style={{ left: `${m.left}%` }} />
        ))}
        {layout.bars.map((bar) => {
          const p = byId.get(bar.phaseId)!;
          const pct = p.progress.percent ?? 0;
          return (
            <button
              key={bar.phaseId}
              type="button"
              tabIndex={-1}
              title={`${p.name}: ${p.endDate ? `${shortDate(p.startDate)} – ${shortDate(p.endDate)}` : `starts ${shortDate(p.startDate)}`}`}
              onClick={() => onSelect(bar.phaseId)}
              className="absolute overflow-hidden rounded-[4px] bg-indigo-500/25 text-left ring-1 ring-indigo-500/40 ring-inset hover:bg-indigo-500/35"
              style={{
                left: `${bar.left}%`,
                width: `max(${bar.width}%, 6px)`,
                top: 3 + bar.lane * LANE,
                height: LANE - 4,
              }}
            >
              <span className="absolute inset-y-0 left-0 bg-indigo-500/50" style={{ width: `${pct}%` }} />
              <span className="relative block truncate px-1.5 text-[10px] leading-[14px] font-medium text-zinc-100">{p.name}</span>
            </button>
          );
        })}
        {today !== null && (
          <div className="pointer-events-none absolute -inset-y-1 w-0.5 rounded-full bg-rose-400" style={{ left: `${today}%` }} title="Today" />
        )}
      </div>
    </div>
  );
}
