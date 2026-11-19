import { addDays, todayISO, type ISODate } from "@powerscape/shared";
import { CalendarRange, Flag, Play } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { barSpring } from "../../lib/animations";
import { useWorkingCalendar } from "../../queries/useWorkspaceSettings";
import { monthGrid, monthLabel, rangeLabel } from "../../lib/dateRange";
import { calendarMonths, phasesOnDay, pinDay, workingDaysOf, type PinMode, type ScheduleRow } from "../../lib/phaseSchedule";
import { ESC_LOCAL } from "../shared/Menu";
import { formatDate, Button } from "../shared/ui";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
/** One colour per phase, in order, so each can be told apart where phases overlap. */
const PALETTE = ["#818cf8", "#34d399", "#fbbf24", "#f472b6", "#38bdf8", "#a78bfa", "#fb923c", "#2dd4bf"];
export const colorOf = (index: number) => PALETTE[index % PALETTE.length]!;

/** Which end of the target the next click on the calendar pins. */
export function PinModeToggle({ mode, onChange }: { mode: PinMode; onChange: (mode: PinMode) => void }) {
  const pill = useId();
  return (
    <div role="group" aria-label="Pin" className="flex overflow-hidden rounded-md border border-zinc-700 text-xs">
      {(["start", "end"] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          onClick={() => onChange(m)}
          className={`relative flex items-center gap-1 px-2.5 py-1 capitalize ${mode === m ? "text-white" : "text-zinc-300 hover:bg-zinc-800"}`}
        >
          {mode === m && <motion.span layoutId={pill} className="absolute inset-0 bg-indigo-500" transition={barSpring} />}
          <span className="relative flex items-center gap-1">
            {m === "start" ? <Play size={11} aria-hidden /> : <Flag size={11} aria-hidden />} {m}
          </span>
        </button>
      ))}
    </div>
  );
}

/**
 * The scheduling calendar: whole months in one scrolling list from the project's start to its end,
 * with every phase drawn as a coloured band and the project's and the selected phase's start and
 * end marked. Renders the list and its "show more months" buttons as siblings, so the parent can
 * lay them out; `className` sizes the list. Clicks go to `onPin`, unless `readOnly`.
 */
export function ScheduleCalendar({
  className = "",
  rows,
  selected,
  projectSelected,
  projectRange,
  onPin,
  scrollTo,
  scrollKey,
  readOnly = false,
}: {
  className?: string;
  rows: readonly ScheduleRow[];
  /** The phase being pinned, if it is a phase. */
  selected: ScheduleRow | null;
  /** The project's own dates are being pinned, so days before its start can be picked too. */
  projectSelected: boolean;
  projectRange: { startDate: ISODate; endDate: ISODate };
  onPin: (day: ISODate) => void;
  /** The list scrolls to this date's month when this or `scrollKey` changes. */
  scrollTo?: ISODate | undefined;
  scrollKey?: unknown;
  /** Days can be browsed but not pinned (the viewer can't reschedule). */
  readOnly?: boolean;
}) {
  const [laterMonths, setLaterMonths] = useState(3);
  const [earlierMonths, setEarlierMonths] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const months = calendarMonths(rows, { startDate: projectRange.startDate, predictedEndDate: projectRange.endDate }, laterMonths, earlierMonths);
  const today = todayISO();

  useEffect(() => {
    const list = scroller.current;
    const month = scrollTo ? list?.querySelector(`[data-month="${scrollTo.slice(0, 7)}"]`) : null;
    // Only the list scrolls: scrollIntoView would also move whatever surrounds it.
    if (list && month instanceof HTMLElement) list.scrollTop = month.offsetTop;
  }, [scrollTo, scrollKey]);

  return (
    <>
      <div ref={scroller} className={`relative overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-900/40 ${className}`} role="application" aria-label="Project calendar">
        {months.map((month) => (
          <MonthBlock
            key={month}
            month={month}
            rows={rows}
            selected={selected}
            projectSelected={projectSelected}
            allowBeforeProject={projectSelected}
            projectRange={projectRange}
            today={today}
            onPin={onPin}
            readOnly={readOnly}
          />
        ))}
      </div>
      <div className="grid shrink-0 grid-cols-2 gap-2">
        <Button onClick={() => setEarlierMonths((n) => n + 3)} className="w-full !px-2 text-xs whitespace-nowrap">
          Show 3 earlier months
        </Button>
        <Button onClick={() => setLaterMonths((n) => n + 3)} className="w-full !px-2 text-xs whitespace-nowrap">
          Show 3 more months
        </Button>
      </div>
    </>
  );
}

/**
 * A project's start and end on the scheduling calendar, as a form field: the range, and under it
 * the calendar. It expands from the range on demand, or stays open with `alwaysOpen`.
 */
export function ProjectDatesField({
  value,
  onChange,
  rows = [],
  scrollTo,
  alwaysOpen = false,
  calendarClassName = "max-h-96",
}: {
  value: { startDate: ISODate; endDate: ISODate };
  onChange: (value: { startDate: ISODate; endDate: ISODate }) => void;
  /** Phases to draw on the calendar for context. */
  rows?: readonly ScheduleRow[];
  /** The month the calendar opens on; a saved date, so pinning a day doesn't move it. */
  scrollTo: ISODate;
  alwaysOpen?: boolean;
  calendarClassName?: string;
}) {
  const cal = useWorkingCalendar();
  const calendarId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [mode, setMode] = useState<PinMode>("start");
  const open = alwaysOpen || expanded;
  const collapsible = open && !alwaysOpen;

  function pin(day: ISODate) {
    const { row, next } = pinDay({ id: 0, name: "Project", ...value }, mode, day);
    onChange({ startDate: row.startDate, endDate: row.endDate });
    setMode(next);
  }

  const range = (
    <>
      <CalendarRange size={16} className="shrink-0 text-zinc-400" aria-hidden />
      <span className="min-w-0 flex-1 truncate tabular-nums">{rangeLabel({ start: value.startDate, end: value.endDate })}</span>
    </>
  );

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      {...(collapsible ? ESC_LOCAL : {})}
      onKeyDown={(e) => {
        if (collapsible && e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setExpanded(false);
          trigger.current?.focus();
        }
      }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="label">Dates</span>
        <span className="text-xs text-zinc-500 tabular-nums">{workingDaysOf(value, cal)} working days</span>
      </div>
      {alwaysOpen ? (
        <div className="input flex items-center gap-2">{range}</div>
      ) : (
        <button
          ref={trigger}
          type="button"
          aria-expanded={open}
          aria-controls={calendarId}
          onClick={() => {
            setMode("start");
            setExpanded((o) => !o);
          }}
          className="input flex items-center gap-2 text-left"
        >
          {range}
        </button>
      )}
      {open && (
        <div id={calendarId} className="mt-3 flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-zinc-300" aria-live="polite">
              Click to pin the <strong>{mode}</strong>.
            </p>
            <PinModeToggle mode={mode} onChange={setMode} />
          </div>
          <ScheduleCalendar
            className={`min-h-0 flex-1 ${calendarClassName}`}
            rows={rows}
            selected={null}
            projectSelected
            projectRange={value}
            onPin={pin}
            scrollTo={scrollTo}
          />
        </div>
      )}
    </div>
  );
}

function MonthBlock({
  month,
  rows,
  selected,
  projectSelected,
  allowBeforeProject,
  projectRange,
  today,
  onPin,
  readOnly,
}: {
  month: ISODate;
  rows: readonly ScheduleRow[];
  selected: ScheduleRow | null;
  projectSelected: boolean;
  /** The project is the target, so days before its start can be pinned (moving it earlier). */
  allowBeforeProject: boolean;
  projectRange: { startDate: ISODate; endDate: ISODate };
  today: ISODate;
  onPin: (day: ISODate) => void;
  readOnly: boolean;
}) {
  const cal = useWorkingCalendar();
  const [focusDay, setFocusDay] = useState<ISODate | null>(null);

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, day: ISODate) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const list = e.currentTarget.closest("[role=application]");
    // Left and right step over a weekend that can't be pinned, to the next day that can.
    for (let target = addDays(day, step), tries = 0; tries < 3; target = addDays(target, step), tries++) {
      const el = list?.querySelector<HTMLButtonElement>(`[data-day="${target}"]`);
      if (!el) return;
      if (!el.disabled) {
        setFocusDay(target);
        el.focus();
        return;
      }
      if (Math.abs(step) !== 1) return;
    }
  }

  return (
    <section data-month={month.slice(0, 7)} aria-label={monthLabel(month)}>
      <h3 className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-900/95 px-3 py-2 text-sm font-semibold backdrop-blur">{monthLabel(month)}</h3>
      <div className="grid grid-cols-7 gap-0.5 px-2 pt-2 pb-1 text-center text-[10px] font-medium uppercase tracking-wide text-zinc-500" aria-hidden>
        {WEEKDAYS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="space-y-0.5 px-2 pb-3">
        {monthGrid(month).map((week) => (
          <div key={week[0]} className="grid grid-cols-7 gap-0.5">
            {week.map((day) => {
              if (day.slice(0, 7) !== month.slice(0, 7)) return <span key={day} />;
              const covering = phasesOnDay(rows, day);
              const beforeProject = day < projectRange.startDate;
              const outside = beforeProject && !allowBeforeProject;
              const afterEnd = day > projectRange.endDate;
              // Without working weekends a phase or project can't start or end on one, so it can't be pinned.
              const weekend = !cal.isWorkingDay(day);
              const isStart = selected?.startDate === day;
              const isEnd = selected?.endDate === day;
              const inSelected = selected !== null && selected.startDate <= day && day <= selected.endDate;
              const isProjectStart = day === projectRange.startDate;
              const isProjectEnd = day === projectRange.endDate;
              const inProject = projectSelected && day >= projectRange.startDate && day <= projectRange.endDate;
              const label = [
                formatDate(day) +
                  (weekend ? " (weekend)" : beforeProject ? " (before the project's start)" : afterEnd ? " (after the project's end)" : ""),
                ...(isProjectStart ? ["project starts"] : []),
                ...(isProjectEnd ? ["project ends"] : []),
                ...covering.map((r) => r.name + (r.startDate === day ? " starts" : "") + (r.endDate === day ? " ends" : "")),
              ].join(", ");
              return (
                <button
                  key={day}
                  type="button"
                  data-day={day}
                  disabled={outside || weekend}
                  tabIndex={day === (focusDay ?? selected?.startDate ?? projectRange.startDate) ? 0 : -1}
                  aria-label={label}
                  aria-current={day === today ? "date" : undefined}
                  onClick={() => {
                    setFocusDay(day);
                    if (!readOnly) onPin(day);
                  }}
                  onKeyDown={(e) => onKeyDown(e, day)}
                  className={`relative flex h-12 items-center justify-center rounded-md text-xs tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 disabled:cursor-not-allowed ${
                    outside ? "opacity-25" : weekend || readOnly ? "cursor-default" : "hover:bg-zinc-700/60"
                  } ${weekend ? "bg-zinc-800/40 text-zinc-500" : "text-zinc-200"} ${afterEnd ? "border border-dashed border-amber-400/30" : ""} ${
                    inSelected ? "!bg-indigo-500/20" : inProject ? "bg-emerald-500/10" : ""
                  } ${isProjectStart || isProjectEnd ? "ring-1 ring-inset ring-emerald-400/70" : ""} ${day === today ? "ring-1 ring-inset ring-zinc-400" : ""}`}
                >
                  {/* Markers above the centred number and phase bars below it, so neither ever touches it. */}
                  {(isProjectStart || isProjectEnd) && (
                    <span className="absolute left-1 top-1 flex h-3 items-center rounded-full bg-emerald-500/25 px-1 text-[8px] font-bold leading-none tracking-wide text-emerald-300 ring-1 ring-inset ring-emerald-400/50" aria-hidden>
                      {isProjectStart && isProjectEnd ? "P" : isProjectStart ? "PS" : "PE"}
                    </span>
                  )}
                  {(isStart || isEnd) && (
                    <span className="absolute right-1 top-1 flex items-center gap-px" aria-hidden>
                      {isStart && <span className="flex size-3 items-center justify-center rounded-full bg-indigo-500 text-[8px] font-bold leading-none text-white">S</span>}
                      {isEnd && <span className="flex size-3 items-center justify-center rounded-full bg-indigo-500 text-[8px] font-bold leading-none text-white">E</span>}
                    </span>
                  )}
                  <span className={`leading-none ${isStart || isEnd ? "font-bold text-white" : ""}`}>{Number(day.slice(8, 10))}</span>
                  <span className="absolute inset-x-1 bottom-0.5 flex flex-col gap-px" aria-hidden>
                    {covering.slice(0, 3).map((r) => (
                      <span
                        key={r.id}
                        className={`block rounded-full ${r.id === selected?.id ? "h-1.5" : "h-1 opacity-60"}`}
                        style={{ backgroundColor: colorOf(rows.indexOf(r)) }}
                      />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
