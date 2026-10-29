import { addDays, todayISO, type ISODate } from "@powerscape/shared";
import { CalendarRange, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { addMonths, monthGrid, monthLabel, monthStart, pickDay, previewRange, rangeDays, rangeLabel, shiftMonth, type DateRange } from "../../lib/dateRange";
import { ESC_LOCAL } from "./Menu";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/**
 * One control for a start and an end date: a button showing the range that opens a month
 * calendar below it. The first click on a day sets the start, the second the end (hover shows
 * the range being built); clicking the same day twice makes a one-day range. Days before `min`
 * can't be picked. The calendar expands in place rather than floating, so a scrolling panel
 * can't clip it. Arrow keys move between days, PageUp/PageDown between months, Esc closes it.
 */
export function DateRangePicker({
  label,
  startLabel = "start",
  endLabel = "end",
  value,
  onChange,
  min,
  hint,
}: {
  label: string;
  /** Names for the two ends, used in the calendar's prompts ("Pick the start"). */
  startLabel?: string;
  endLabel?: string;
  value: DateRange;
  onChange: (range: DateRange) => void;
  min?: ISODate;
  hint?: ReactNode;
}) {
  const id = useId();
  const today = todayISO();
  const hasValue = value.start !== "" && value.end !== "";
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<ISODate | null>(null);
  const [hover, setHover] = useState<ISODate | null>(null);
  const [month, setMonth] = useState<ISODate>(monthStart(hasValue ? value.start : today));
  const [focusDay, setFocusDay] = useState<ISODate>(hasValue ? value.start : today);
  const trigger = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  // Keep keyboard focus on the focused day after it moves (including into another month).
  useEffect(() => {
    if (open && moved.current) grid.current?.querySelector<HTMLElement>(`[data-day="${focusDay}"]`)?.focus();
  }, [open, focusDay, month]);

  function toggle() {
    if (open) return close(false);
    const start = hasValue ? value.start : today;
    setMonth(monthStart(start));
    setFocusDay(start);
    setAnchor(null);
    moved.current = false;
    setOpen(true);
  }

  function close(refocus = true) {
    setOpen(false);
    setAnchor(null);
    setHover(null);
    if (refocus) trigger.current?.focus();
  }

  function goTo(day: ISODate) {
    moved.current = true;
    setFocusDay(day);
    setMonth(monthStart(day));
  }

  function pick(day: ISODate) {
    if (min !== undefined && day < min) return;
    const next = pickDay(anchor, day);
    setAnchor(next.anchor);
    setFocusDay(day);
    if (next.range) {
      onChange(next.range);
      close();
    }
  }

  function onDayKeyDown(e: KeyboardEvent, day: ISODate) {
    const step: Record<string, ISODate | undefined> = {
      ArrowLeft: addDays(day, -1),
      ArrowRight: addDays(day, 1),
      ArrowUp: addDays(day, -7),
      ArrowDown: addDays(day, 7),
      PageUp: shiftMonth(day, -1),
      PageDown: shiftMonth(day, 1),
    };
    const target = step[e.key];
    if (!target) return;
    e.preventDefault();
    goTo(target);
  }

  const shown = previewRange(hasValue ? value : { start: "", end: "" }, anchor, hover);
  const inShownRange = (d: ISODate) => shown.start !== "" && d >= shown.start && d <= shown.end;

  return (
    <div
      {...(open ? ESC_LOCAL : {})}
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      <span id={`${id}-label`} className="label">
        {label}
      </span>
      <button
        ref={trigger}
        type="button"
        aria-labelledby={`${id}-label ${id}-value`}
        aria-expanded={open}
        aria-controls={`${id}-calendar`}
        onClick={toggle}
        className="input flex items-center gap-2 text-left"
      >
        <CalendarRange size={16} className="shrink-0 text-zinc-400" aria-hidden />
        <span id={`${id}-value`} className="min-w-0 flex-1 truncate tabular-nums">
          {hasValue ? rangeLabel(value) : "Pick dates"}
        </span>
        {hasValue && <span className="shrink-0 text-xs text-zinc-500">{rangeDays(value)}d</span>}
      </button>
      {hint && <p className="mt-1 text-xs text-zinc-500">{hint}</p>}
      {open && (
        <div id={`${id}-calendar`} role="group" aria-label={`${label} calendar`} className="mt-2 rounded-lg border border-zinc-700 bg-zinc-900 p-2">
          <div className="mb-1 flex items-center justify-between">
            <button
              type="button"
              aria-label="Previous month"
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              onClick={() => setMonth(addMonths(month, -1))}
            >
              <ChevronLeft size={16} />
            </button>
            <span className="text-sm font-medium" aria-live="polite">
              {monthLabel(month)}
            </span>
            <button
              type="button"
              aria-label="Next month"
              className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              onClick={() => setMonth(addMonths(month, 1))}
            >
              <ChevronRight size={16} />
            </button>
          </div>
          <div ref={grid} role="grid" aria-label={monthLabel(month)} onMouseLeave={() => setHover(null)}>
            <div role="row" className="grid grid-cols-7 text-center text-[11px] text-zinc-500">
              {WEEKDAYS.map((d) => (
                <span key={d} role="columnheader" className="py-1">
                  {d}
                </span>
              ))}
            </div>
            {monthGrid(month).map((week) => (
              <div key={week[0]} role="row" className="grid grid-cols-7">
                {week.map((day) => {
                  const outside = day.slice(0, 7) !== month.slice(0, 7);
                  const disabled = min !== undefined && day < min;
                  const isEdge = day === shown.start || day === shown.end;
                  const inRange = inShownRange(day);
                  return (
                    <div key={day} role="gridcell" aria-selected={inRange} className={inRange && !isEdge ? "bg-indigo-500/20" : undefined}>
                      <button
                        type="button"
                        data-day={day}
                        disabled={disabled}
                        tabIndex={day === focusDay ? 0 : -1}
                        aria-label={rangeLabel({ start: day, end: day })}
                        aria-current={day === today ? "date" : undefined}
                        onClick={() => pick(day)}
                        onMouseEnter={() => setHover(day)}
                        onKeyDown={(e) => onDayKeyDown(e, day)}
                        className={`h-8 w-full rounded-md text-xs tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 disabled:cursor-not-allowed disabled:opacity-30 ${
                          isEdge
                            ? "bg-indigo-500 font-semibold text-white"
                            : `${outside ? "text-zinc-600" : "text-zinc-200"} ${disabled ? "" : "hover:bg-zinc-700/70"} ${
                                day === today ? "ring-1 ring-inset ring-zinc-500" : ""
                              }`
                        }`}
                      >
                        {Number(day.slice(8, 10))}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <p className="mt-1 px-1 text-xs text-zinc-500" aria-live="polite">
            {anchor === null ? `Pick the ${startLabel}` : `Now pick the ${endLabel}, or the same day again`}
          </p>
        </div>
      )}
    </div>
  );
}
