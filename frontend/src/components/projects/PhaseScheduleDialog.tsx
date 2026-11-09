import { addDays, defaultCalendar, todayISO, type ISODate, type PhaseDateEdit, type PhaseDTO, type ProjectDTO } from "@powerscape/shared";
import { CalendarRange, Flag, Info, Play, Rows3, StretchHorizontal, TriangleAlert } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { barSpring } from "../../lib/animations";
import type { ShiftOutcome } from "../../hooks/usePhaseShift";
import { monthGrid, monthLabel, rangeLabel } from "../../lib/dateRange";
import { calendarMonths, changedRows, compactRows, expandRows, neededProjectEnd, phasesOnDay, pinDay, rowErrors, workingDaysOf, type PinMode, type ScheduleRow } from "../../lib/phaseSchedule";
import { Button, ErrorText, formatDate, Modal } from "../shared/ui";

const cal = defaultCalendar;
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
/** One colour per phase, in order, so each can be told apart where phases overlap. */
const PALETTE = ["#818cf8", "#34d399", "#fbbf24", "#f472b6", "#38bdf8", "#a78bfa", "#fb923c", "#2dd4bf"];
const colorOf = (index: number) => PALETTE[index % PALETTE.length]!;

/**
 * The project's Schedule dialog (PROJECT_PLAN.md Phase 4.6): one calendar spanning the whole
 * project with every phase drawn on it as a coloured band. Pick a phase, then click days to pin
 * its start and its end. Nothing is saved until Save dates, which applies every pin as one step
 * (through the shift confirmation when phases waiting on the edited ones are pushed).
 */
export function PhaseScheduleDialog({
  open,
  onClose,
  project,
  phases,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  project: ProjectDTO;
  phases: readonly PhaseDTO[];
  onSave: (edits: PhaseDateEdit[]) => Promise<ShiftOutcome>;
}) {
  const rows = phases.flatMap((p) => (p.startDate && p.endDate ? [{ id: p.id, name: p.name, startDate: p.startDate, endDate: p.endDate }] : []));
  // Remount (dropping unsaved pins) when the saved dates change underneath, e.g. after an undo.
  const key = `${project.startDate}|${project.predictedEndDate}|${rows.map((r) => `${r.id}:${r.startDate}:${r.endDate}`).join(",")}`;
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Schedule of ${project.name}`}
      description="Pin each phase's start and end on the calendar. Phases that wait on a phase you change are pushed later if needed; their reminders move with them."
      wide
    >
      {open && <ScheduleForm key={key} project={project} saved={rows} onClose={onClose} onSave={onSave} />}
    </Modal>
  );
}

function ScheduleForm({
  project,
  saved,
  onClose,
  onSave,
}: {
  project: ProjectDTO;
  saved: ScheduleRow[];
  onClose: () => void;
  onSave: (edits: PhaseDateEdit[]) => Promise<ShiftOutcome>;
}) {
  const [draft, setDraft] = useState<ScheduleRow[]>(saved);
  const [selectedId, setSelectedId] = useState<number | null>(saved[0]?.id ?? null);
  const [mode, setMode] = useState<PinMode>("start");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [laterMonths, setLaterMonths] = useState(3);
  const scroller = useRef<HTMLDivElement>(null);

  const selected = draft.find((r) => r.id === selectedId) ?? null;
  const edits = changedRows(saved, draft);
  const errors = rowErrors(draft, project);
  const months = calendarMonths(draft, project, laterMonths);
  const extendTo = neededProjectEnd(draft, project);
  const today = todayISO();

  // Bring the selected phase's start month into view when it is picked.
  useEffect(() => {
    const start = saved.find((r) => r.id === selectedId)?.startDate;
    if (start) scroller.current?.querySelector(`[data-month="${start.slice(0, 7)}"]`)?.scrollIntoView({ block: "start" });
  }, [selectedId, saved]);

  function pin(day: ISODate) {
    if (!selected) return;
    const { row, next } = pinDay(selected, mode, day);
    setDraft((rows) => rows.map((r) => (r.id === row.id ? row : r)));
    setMode(next);
  }

  function compact() {
    setDraft((rows) => compactRows(rows, cal));
  }

  function expand() {
    setDraft((rows) => expandRows(rows, project));
  }

  function select(id: number) {
    setSelectedId(id);
    setMode("start");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (edits.length === 0 || errors.size > 0) return;
    setBusy(true);
    setError(null);
    try {
      // Backing out of the shift confirmation keeps the dialog and its pins.
      if ((await onSave(edits)) !== "cancelled") onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-[17rem_1fr]">
        <div className="space-y-2">
        <div className="grid gap-2">
          <Button disabled={draft.length < 2} onClick={compact} className="w-full">
            <Rows3 size={14} aria-hidden /> Compact phases
          </Button>
          <Button disabled={draft.length === 0} onClick={expand} className="w-full">
            <StretchHorizontal size={14} aria-hidden /> Expand phases
          </Button>
        </div>
        <div role="note" className="flex items-start gap-1.5 rounded-md border border-zinc-700/70 bg-zinc-800/50 px-3 py-2 text-xs text-zinc-400">
          <Info size={13} className="mt-0.5 shrink-0" aria-hidden />
          <div className="space-y-2">
            <p>Compact starts each phase the working day after the previous one ends, keeping its length.</p>
            <div className="h-px bg-zinc-700/70" aria-hidden />
            <p>Expand splits the project's dates evenly between the phases, from its start to its end.</p>
          </div>
        </div>
        <ul className="space-y-1.5" aria-label="Phases">
          {draft.map((r, i) => {
            const was = saved.find((s) => s.id === r.id);
            const changed = was !== undefined && (was.startDate !== r.startDate || was.endDate !== r.endDate);
            const problem = errors.get(r.id);
            const active = r.id === selectedId;
            return (
              <li key={r.id}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => select(r.id)}
                  className={`w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                    active ? "border-indigo-400 bg-zinc-800" : "border-zinc-800 hover:bg-zinc-800/60"
                  }`}
                >
                  <span className="flex items-center gap-2 font-medium">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: colorOf(i) }} aria-hidden />
                    <span className="truncate">{r.name}</span>
                    {changed && <span className="ml-auto text-xs font-normal text-indigo-300">edited</span>}
                  </span>
                  <span className="mt-0.5 block text-xs text-zinc-400 tabular-nums">
                    {rangeLabel({ start: r.startDate, end: r.endDate })} · {workingDaysOf(r, cal)} working days
                  </span>
                  {problem && <span className="mt-0.5 block text-xs text-rose-300">{problem}</span>}
                </button>
              </li>
            );
          })}
          {draft.length === 0 && <li className="text-sm text-zinc-500">This project has no phases yet.</li>}
        </ul>
        </div>

        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-zinc-300" aria-live="polite">
              {selected ? (
                <>
                  Click a day to pin <strong>{selected.name}</strong>'s <strong>{mode}</strong>.
                </>
              ) : (
                "Pick a phase to pin its dates."
              )}
            </p>
            <div role="group" aria-label="Pin" className="flex overflow-hidden rounded-md border border-zinc-700 text-xs">
              {(["start", "end"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  disabled={!selected}
                  onClick={() => setMode(m)}
                  className={`relative flex items-center gap-1 px-2.5 py-1 capitalize disabled:opacity-50 ${mode === m ? "text-white" : "text-zinc-300 hover:bg-zinc-800"}`}
                >
                  {mode === m && <motion.span layoutId="pin-mode-pill" className="absolute inset-0 bg-indigo-500" transition={barSpring} />}
                  <span className="relative flex items-center gap-1">
                    {m === "start" ? <Play size={11} aria-hidden /> : <Flag size={11} aria-hidden />} {m}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div ref={scroller} className="max-h-[55vh] overflow-y-auto rounded-lg border border-zinc-800" role="application" aria-label="Project calendar">
            {months.map((month) => (
              <MonthBlock key={month} month={month} rows={draft} selected={selected} project={project} today={today} onPin={pin} />
            ))}
          </div>
          <Button onClick={() => setLaterMonths((n) => n + 3)} className="w-full">
            Show 3 more months
          </Button>
          {extendTo && (
            <p role="status" className="flex items-start gap-1.5 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
              <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden />
              <span>
                A phase ends after the project ({formatDate(project.predictedEndDate)}). Saving will extend the project to {formatDate(extendTo)}.
              </span>
            </p>
          )}
          <p className="text-xs text-zinc-500">
            Days before the project starts ({formatDate(project.startDate)}) can't be pinned. Days after it ends ({formatDate(project.predictedEndDate)}) can, which extends the project. Weekends are shaded.
          </p>
        </div>
      </div>

      <ErrorText error={error} />
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs text-zinc-500">
          <CalendarRange size={13} aria-hidden /> {edits.length === 0 ? "No changes" : `${edits.length} phase${edits.length === 1 ? "" : "s"} changed`}
        </span>
        <div className="flex gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={edits.length === 0 || errors.size > 0 || busy}>
            {busy ? "Checking…" : "Save dates"}
          </Button>
        </div>
      </div>
    </form>
  );
}

function MonthBlock({
  month,
  rows,
  selected,
  project,
  today,
  onPin,
}: {
  month: ISODate;
  rows: readonly ScheduleRow[];
  selected: ScheduleRow | null;
  project: ProjectDTO;
  today: ISODate;
  onPin: (day: ISODate) => void;
}) {
  const [focusDay, setFocusDay] = useState<ISODate | null>(null);

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, day: ISODate) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const target = addDays(day, step);
    const el = e.currentTarget.closest("[role=application]")?.querySelector<HTMLElement>(`[data-day="${target}"]`);
    if (el && !(el as HTMLButtonElement).disabled) {
      setFocusDay(target);
      el.focus();
    }
  }

  return (
    <section data-month={month.slice(0, 7)} aria-label={monthLabel(month)}>
      <h3 className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm font-semibold">{monthLabel(month)}</h3>
      <div className="grid grid-cols-7 px-2 pt-1 text-center text-[11px] text-zinc-500" aria-hidden>
        {WEEKDAYS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="px-2 pb-3">
        {monthGrid(month).map((week) => (
          <div key={week[0]} className="grid grid-cols-7">
            {week.map((day) => {
              if (day.slice(0, 7) !== month.slice(0, 7)) return <span key={day} />;
              const covering = phasesOnDay(rows, day);
              const outside = day < project.startDate;
              const afterEnd = day > project.predictedEndDate;
              const weekend = !cal.isWorkingDay(day);
              const isStart = selected?.startDate === day;
              const isEnd = selected?.endDate === day;
              const inSelected = selected !== null && selected.startDate <= day && day <= selected.endDate;
              const label = [
                formatDate(day) + (afterEnd ? " (after the project's end)" : ""),
                ...covering.map((r) => r.name + (r.startDate === day ? " starts" : "") + (r.endDate === day ? " ends" : "")),
              ].join(", ");
              return (
                <button
                  key={day}
                  type="button"
                  data-day={day}
                  disabled={outside || selected === null}
                  tabIndex={day === (focusDay ?? selected?.startDate) || (focusDay === null && selected === null) ? 0 : -1}
                  aria-label={label}
                  aria-current={day === today ? "date" : undefined}
                  onClick={() => {
                    setFocusDay(day);
                    onPin(day);
                  }}
                  onKeyDown={(e) => onKeyDown(e, day)}
                  className={`relative flex h-11 flex-col items-center justify-start rounded-md pt-0.5 text-xs tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 disabled:cursor-not-allowed ${
                    outside ? "opacity-25" : "hover:bg-zinc-700/60"
                  } ${weekend ? "bg-zinc-800/50" : ""} ${afterEnd ? "border border-dashed border-amber-400/30" : ""} ${inSelected ? "bg-indigo-500/20" : ""} ${day === today ? "ring-1 ring-inset ring-zinc-500" : ""}`}
                >
                  <span className={isStart || isEnd ? "font-bold text-white" : "text-zinc-200"}>{Number(day.slice(8, 10))}</span>
                  <span className="mt-auto mb-0.5 flex w-full flex-col gap-px px-0.5" aria-hidden>
                    {covering.slice(0, 3).map((r) => (
                      <span
                        key={r.id}
                        className={`block rounded-sm ${r.id === selected?.id ? "h-1.5" : "h-1 opacity-70"}`}
                        style={{ backgroundColor: colorOf(rows.indexOf(r)) }}
                      />
                    ))}
                  </span>
                  {(isStart || isEnd) && (
                    <span className="absolute right-0.5 top-0.5 text-[9px] font-bold leading-none text-indigo-200" aria-hidden>
                      {isStart && isEnd ? "S·E" : isStart ? "S" : "E"}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
