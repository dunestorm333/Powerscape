import { type ISODate, type PhaseDTO, type ProjectDTO } from "@powerscape/shared";
import { CalendarOff, CalendarRange, Info, Rows3, StretchHorizontal, TriangleAlert } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { ShiftOutcome } from "../../hooks/usePhaseShift";
import { rangeLabel } from "../../lib/dateRange";
import {
  changedRows,
  compactRows,
  expandAll,
  neededProjectEnd,
  pinDay,
  rowErrors,
  scheduleRowsOf,
  shiftRows,
  unscheduledOf,
  workingDaysOf,
  type PinMode,
  type ScheduleRow,
  type ScheduleSaveInput,
} from "../../lib/phaseSchedule";
import { canReschedule, RESCHEDULE_NOTE } from "../../lib/reschedule";
import { UNSCHEDULED_LABEL } from "../../lib/phaseCanvas";
import { Button, ErrorText, formatDate, Modal } from "../shared/ui";
import { useWorkingCalendar, useWorkingWeekends } from "../../queries/useWorkspaceSettings";
import { colorOf, PinModeToggle, ScheduleCalendar } from "./ScheduleCalendar";

/** What the dialog pins: a phase, or the project's own dates. */
type Target = number | "project";

/**
 * The project's Schedule dialog: one calendar spanning the whole
 * project with every phase drawn on it as a coloured band. Pick a phase or the project's own
 * dates, then click days to pin its start and its end. Moving the project's start carries its
 * phases with it. Nothing is saved until Save dates, which applies every pin (and the project's
 * dates) as one step, through the shift confirmation when phases or other projects move. A viewer
 * who can't reschedule sees the same calendar read-only.
 */
export function PhaseScheduleDialog({
  open,
  onClose,
  project,
  phases,
  onSave,
  initialPhaseId = null,
}: {
  open: boolean;
  onClose: () => void;
  /** The phase to open on, when the dialog was opened from that phase. */
  initialPhaseId?: number | null;
  project: ProjectDTO;
  phases: readonly PhaseDTO[];
  onSave: (change: ScheduleSaveInput) => Promise<ShiftOutcome>;
}) {
  const rows = scheduleRowsOf(phases);
  const unscheduled = unscheduledOf(phases);
  const order = phases.map((p) => ({ id: p.id, name: p.name }));
  // Remount (dropping unsaved pins) when the saved dates change underneath, e.g. after an undo.
  // Also when reopened on another phase before the closing animation has finished with this form.
  const readOnly = !canReschedule(project);
  const key = `${initialPhaseId}|${project.startDate}|${project.predictedEndDate}|${rows.map((r) => `${r.id}:${r.startDate}:${r.endDate}`).join(",")}|${unscheduled.map((p) => p.id).join(",")}`;
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Schedule of ${project.name}`}
      description={
        readOnly
          ? "Each phase's dates and the project's own dates on the calendar."
          : "Pin each phase's start and end on the calendar, or the project's own dates. Phases that wait on a phase you change are pushed later if needed; their reminders move with them."
      }
      fill
    >
      {open && (
        <ScheduleForm
          key={key}
          project={project}
          saved={rows}
          unscheduled={unscheduled}
          order={order}
          initialPhaseId={initialPhaseId}
          readOnly={readOnly}
          onClose={onClose}
          onSave={onSave}
        />
      )}
    </Modal>
  );
}

function ScheduleForm({
  project,
  saved,
  unscheduled,
  order,
  initialPhaseId,
  readOnly,
  onClose,
  onSave,
}: {
  project: ProjectDTO;
  saved: ScheduleRow[];
  /** Phases with no dates yet: pinning a day gives one its first dates. */
  unscheduled: { id: number; name: string }[];
  /** Every phase, in phase order (for Expand). */
  order: { id: number; name: string }[];
  initialPhaseId: number | null;
  readOnly: boolean;
  onClose: () => void;
  onSave: (change: ScheduleSaveInput) => Promise<ShiftOutcome>;
}) {
  const cal = useWorkingCalendar();
  const workingWeekends = useWorkingWeekends();
  const [draft, setDraft] = useState<ScheduleRow[]>(saved);
  const [projectDraft, setProjectDraft] = useState({ startDate: project.startDate, endDate: project.predictedEndDate });
  const [selectedId, setSelectedId] = useState<Target>(
    [...saved, ...unscheduled].find((r) => r.id === initialPhaseId)?.id ?? saved[0]?.id ?? unscheduled[0]?.id ?? "project",
  );
  const [mode, setMode] = useState<PinMode>("start");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // Scheduled phases whose dates are removed on save. Pinning a day gives one dates again.
  const [cleared, setCleared] = useState<number[]>([]);

  const selected = typeof selectedId === "number" ? (draft.find((r) => r.id === selectedId) ?? null) : null;
  const removed = saved.filter((r) => cleared.includes(r.id) && !draft.some((d) => d.id === r.id));
  // A selected phase that still has no dates in the draft: the next pin gives it its first ones.
  const placing =
    typeof selectedId === "number" && !selected ? ([...unscheduled, ...removed].find((p) => p.id === selectedId) ?? null) : null;
  const stillUnscheduled = unscheduled.filter((p) => !draft.some((r) => r.id === p.id));
  const edits = changedRows(saved, draft);
  const errors = rowErrors(draft, { startDate: projectDraft.startDate, predictedEndDate: projectDraft.endDate });
  // A phase ending after the project's pinned end extends it on save; the phase wins, as elsewhere.
  const extension = neededProjectEnd(draft, { predictedEndDate: projectDraft.endDate });
  const projectPinned = projectDraft.startDate !== project.startDate || projectDraft.endDate !== project.predictedEndDate;
  const projectEnd = extension !== null && (edits.length > 0 || projectPinned) ? extension : projectDraft.endDate;
  const projectChanged = projectDraft.startDate !== project.startDate || projectEnd !== project.predictedEndDate;
  const dirty = edits.length > 0 || projectChanged || removed.length > 0;
  // The calendar opens on the target's saved start, so pinning a day doesn't move it.
  const focusStart = selectedId === "project" ? project.startDate : saved.find((r) => r.id === selectedId)?.startDate;

  function pin(day: ISODate) {
    if (readOnly) return;
    if (selectedId === "project") {
      const { row, next } = pinDay({ id: 0, name: "Project", startDate: projectDraft.startDate, endDate: projectDraft.endDate }, mode, day);
      const days = cal.workingDaysBetween(projectDraft.startDate, row.startDate);
      setProjectDraft({ startDate: row.startDate, endDate: row.endDate });
      // The project's phases go with it, keeping their relative spacing.
      if (days !== 0) setDraft((rows) => shiftRows(rows, days, cal));
      setMode(next);
      return;
    }
    if (placing) {
      setDraft((rows) => [...rows, { id: placing.id, name: placing.name, startDate: day, endDate: day }]);
      setCleared((ids) => ids.filter((id) => id !== placing.id));
      setMode("end");
      return;
    }
    if (!selected) return;
    const { row, next } = pinDay(selected, mode, day);
    setDraft((rows) => rows.map((r) => (r.id === row.id ? row : r)));
    setMode(next);
  }

  /** Takes the selected phase's dates away; it is saved as unscheduled unless a day is pinned for it again. */
  function removeSchedule() {
    if (readOnly || !selected) return;
    setDraft((rows) => rows.filter((r) => r.id !== selected.id));
    if (saved.some((r) => r.id === selected.id)) setCleared((ids) => [...ids, selected.id]);
    setMode("start");
  }

  function compact() {
    setDraft((rows) => compactRows(rows, cal));
  }

  function expand() {
    // Unscheduled phases are included: Expand gives every phase dates.
    setDraft((rows) => expandAll(order, rows, { startDate: projectDraft.startDate, predictedEndDate: projectEnd }, cal));
  }

  function select(id: Target) {
    setSelectedId(id);
    setMode("start");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (readOnly || !dirty || errors.size > 0) return;
    setBusy(true);
    setError(null);
    try {
      const change: ScheduleSaveInput = {
        phases: edits,
        ...(projectChanged ? { project: { startDate: projectDraft.startDate, predictedEndDate: projectEnd } } : {}),
        ...(removed.length > 0 ? { unschedule: removed.map((r) => r.id) } : {}),
      };
      // Backing out of the shift confirmation keeps the dialog and its pins.
      if ((await onSave(change)) !== "cancelled") onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-[17rem_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]">
        <div className="flex min-h-0 flex-col gap-3">
        {readOnly ? (
          <p role="note" className="flex items-start gap-2 rounded-lg bg-zinc-800/40 px-3 py-2 text-xs text-zinc-400">
            <Info size={13} className="mt-0.5 shrink-0 text-zinc-500" aria-hidden />
            {RESCHEDULE_NOTE}.
          </p>
        ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <Button disabled={draft.length < 2} onClick={compact} className="w-full !px-2 text-xs whitespace-nowrap">
              <Rows3 size={14} aria-hidden /> Compact phases
            </Button>
            <Button disabled={order.length === 0} onClick={expand} className="w-full !px-2 text-xs whitespace-nowrap">
              <StretchHorizontal size={14} aria-hidden /> Expand phases
            </Button>
          </div>
          <div role="note" className="flex items-start gap-2 rounded-lg bg-zinc-800/40 px-3 py-2 text-[11px] leading-relaxed text-zinc-400">
            <Info size={13} className="mt-0.5 shrink-0 text-zinc-500" aria-hidden />
            <div className="space-y-1">
              <p><strong className="font-medium text-zinc-300">Compact</strong> starts each phase the working day after the previous one ends, keeping its length.</p>
              <p><strong className="font-medium text-zinc-300">Expand</strong> splits the project's dates evenly between the phases, unscheduled ones included.</p>
            </div>
          </div>
        </div>
        )}
        <ul className="min-h-0 flex-1 space-y-2 md:overflow-y-auto" aria-label="Phases and the project">
          <li>
            <button
              type="button"
              aria-pressed={selectedId === "project"}
              onClick={() => select("project")}
              className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors ${
                selectedId === "project" ? "border-emerald-400/70 bg-emerald-400/10" : "border-zinc-800 hover:border-zinc-700 hover:bg-zinc-800/60"
              }`}
            >
              <span className="flex items-center gap-2 font-medium">
                <CalendarRange size={13} className="shrink-0 text-emerald-300" aria-hidden />
                <span className="truncate">Project dates</span>
                {projectChanged && <span className="ml-auto text-xs font-normal text-emerald-300">edited</span>}
              </span>
              <span className="mt-0.5 block text-xs text-zinc-400 tabular-nums">
                {rangeLabel({ start: projectDraft.startDate, end: projectEnd })} · {workingDaysOf({ startDate: projectDraft.startDate, endDate: projectEnd }, cal)} working days
              </span>
            </button>
          </li>
          {draft.map((r, i) => {
            const was = saved.find((s) => s.id === r.id);
            const changed = was === undefined || was.startDate !== r.startDate || was.endDate !== r.endDate;
            const problem = errors.get(r.id);
            const active = r.id === selectedId;
            return (
              <li key={r.id}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => select(r.id)}
                  className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors ${
                    active ? "border-indigo-400/70 bg-indigo-400/10" : "border-zinc-800 hover:border-zinc-700 hover:bg-zinc-800/60"
                  }`}
                >
                  <span className="flex items-center gap-2 font-medium">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: colorOf(i) }} aria-hidden />
                    <span className="truncate">{r.name}</span>
                    {changed && <span className="ml-auto text-xs font-normal text-indigo-300">{was === undefined ? "scheduled" : "edited"}</span>}
                  </span>
                  <span className="mt-0.5 block text-xs text-zinc-400 tabular-nums">
                    {rangeLabel({ start: r.startDate, end: r.endDate })} · {workingDaysOf(r, cal)} working days
                  </span>
                  {problem && <span className="mt-0.5 block text-xs text-rose-300">{problem}</span>}
                </button>
              </li>
            );
          })}
          {stillUnscheduled.map((p) => {
            const active = p.id === selectedId;
            return (
              <li key={p.id} data-unscheduled-phase={p.id}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => select(p.id)}
                  className={`w-full rounded-lg border border-dashed px-3 py-2.5 text-left transition-colors ${
                    active ? "border-indigo-400/70 bg-indigo-400/10" : "border-zinc-700 hover:border-zinc-600 hover:bg-zinc-800/60"
                  }`}
                >
                  <span className="flex items-center gap-2 font-medium">
                    <span className="size-2.5 shrink-0 rounded-full border border-dashed border-zinc-500" aria-hidden />
                    <span className="truncate" title={p.name}>{p.name}</span>
                  </span>
                  <span className="mt-0.5 block text-xs text-zinc-500">{UNSCHEDULED_LABEL}</span>
                </button>
              </li>
            );
          })}
          {removed.map((p) => {
            const active = p.id === selectedId;
            return (
              <li key={p.id} data-unscheduled-phase={p.id}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => select(p.id)}
                  className={`w-full rounded-lg border border-dashed px-3 py-2.5 text-left transition-colors ${
                    active ? "border-indigo-400/70 bg-indigo-400/10" : "border-zinc-700 hover:border-zinc-600 hover:bg-zinc-800/60"
                  }`}
                >
                  <span className="flex items-center gap-2 font-medium">
                    <span className="size-2.5 shrink-0 rounded-full border border-dashed border-zinc-500" aria-hidden />
                    <span className="truncate" title={p.name}>{p.name}</span>
                    <span className="ml-auto shrink-0 text-xs font-normal text-indigo-300">unscheduled</span>
                  </span>
                  <span className="mt-0.5 block text-xs text-zinc-500">
                    Was {rangeLabel({ start: p.startDate, end: p.endDate })}. Phases waiting on it stop waiting.
                  </span>
                </button>
              </li>
            );
          })}
          {order.length === 0 && <li className="text-sm text-zinc-500">This project has no phases yet.</li>}
        </ul>
        </div>

        <div className="flex min-h-0 min-w-0 flex-col gap-3">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-zinc-300" aria-live="polite">
              {readOnly ? (
                selectedId === "project" ? (
                  <>The <strong>project</strong>'s dates.</>
                ) : selected ? (
                  <>
                    <strong>{selected.name}</strong>'s dates.
                  </>
                ) : (
                  "Pick a phase to see its dates."
                )
              ) : selectedId === "project" ? (
                <>
                  Click a day to pin the <strong>project</strong>'s <strong>{mode}</strong>.
                </>
              ) : selected ? (
                <>
                  Click a day to pin <strong>{selected.name}</strong>'s <strong>{mode}</strong>.
                </>
              ) : placing ? (
                <>
                  <strong>{placing.name}</strong> is unscheduled. Click a day to pin its <strong>start</strong>.
                </>
              ) : (
                "Pick a phase to pin its dates."
              )}
            </p>
            {!readOnly && (
              <div className="flex flex-wrap items-center gap-2">
                {selected && (
                  <Button onClick={removeSchedule} className="!px-2.5 text-xs" title={`Remove ${selected.name}'s dates: it goes back to Unscheduled`}>
                    <CalendarOff size={14} aria-hidden /> Remove schedule
                  </Button>
                )}
                <PinModeToggle mode={mode} onChange={setMode} />
              </div>
            )}
          </div>
          <ScheduleCalendar
            className="min-h-0 flex-1 max-md:max-h-[55vh]"
            rows={draft}
            selected={selected}
            projectSelected={selectedId === "project"}
            projectRange={{ startDate: projectDraft.startDate, endDate: projectEnd }}
            onPin={pin}
            scrollTo={focusStart}
            scrollKey={selectedId}
            readOnly={readOnly}
          />
          {extension && (
            <p role="status" className="flex shrink-0 items-start gap-1.5 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
              <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden />
              <span>
                A phase ends after the project ({formatDate(projectDraft.endDate)}). Saving will extend the project to {formatDate(extension)}.
              </span>
            </p>
          )}
          {!readOnly && (
          <p className="shrink-0 text-xs text-zinc-500">
            Phases can't be pinned before the project starts ({formatDate(projectDraft.startDate)}). Pinning the project's own
            start moves its phases by the same working days.
            {workingWeekends ? " Weekends are working days." : " Weekends are shaded and can't be a start or an end."}
          </p>
          )}
        </div>
      </div>

      <ErrorText error={error} />
      {readOnly ? (
        <div className="flex shrink-0 justify-end">
          <Button onClick={onClose}>Close</Button>
        </div>
      ) : (
      <div className="flex shrink-0 items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs text-zinc-500">
          <CalendarRange size={13} aria-hidden />{" "}
          {!dirty
            ? "No changes"
            : [
                edits.length > 0 ? `${edits.length} phase${edits.length === 1 ? "" : "s"} changed` : null,
                removed.length > 0 ? `${removed.length} unscheduled` : null,
                projectChanged ? "project dates changed" : null,
              ]
                .filter(Boolean)
                .join(" · ")}
        </span>
        <div className="flex gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!dirty || errors.size > 0 || busy}>
            {busy ? "Checking…" : "Save dates"}
          </Button>
        </div>
      </div>
      )}
    </form>
  );
}
