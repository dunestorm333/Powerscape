import { ArrowRight, CalendarPlus, TriangleAlert } from "lucide-react";
import { confirmLabel, type ShiftConfirmation, type ShiftKind } from "../../lib/shiftConfirm";
import { shortDate } from "../../lib/timelineScale";
import { RESCHEDULE_NOTE } from "../../lib/reschedule";
import { Button, ErrorText, formatDate, Modal } from "../shared/ui";

function range(start: string, end: string | null): string {
  return end === null || end === start ? shortDate(start) : `${shortDate(start)} – ${shortDate(end)}`;
}

/**
 * "This will move N phases": each phase that moves with its old and new dates,
 * a warning on phases that would end after the project, and the offer to extend the project
 * (a normal project move, with its own confirmation if it shifts other projects).
 */
export function ShiftConfirmDialog({
  open,
  title,
  kind,
  confirmation,
  extend,
  onExtendChange,
  canExtend = true,
  busy,
  error,
  onConfirm,
  onCancel,
  returnFocus,
}: {
  open: boolean;
  title: string;
  kind: ShiftKind;
  confirmation: ShiftConfirmation | null;
  extend: boolean;
  onExtendChange: (extend: boolean) => void;
  /** The viewer may reschedule the project, so the extension is offered; otherwise only noted. */
  canExtend?: boolean;
  busy: boolean;
  error: unknown;
  onConfirm: () => void;
  onCancel: () => void;
  returnFocus?: () => HTMLElement | null;
}) {
  return (
    <Modal open={open} onOpenChange={(o) => !o && !busy && onCancel()} title={title} description={confirmation?.summary} wide returnFocus={returnFocus}>
      {confirmation && (
        <div className="space-y-4">
          {(confirmation.rows.length > 0 || confirmation.projectRows.length > 0) && (
            <ul className="divide-y divide-zinc-800 overflow-hidden rounded-lg border border-zinc-800" aria-label="Phases and projects that move">
              {confirmation.rows.map((r) => (
                <li key={`phase-${r.phaseId}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
                  <span className="min-w-0 truncate font-medium">
                    {r.name}
                    {r.isSubject && <span className="ml-1.5 text-xs font-normal text-zinc-500">({kind === "schedule" ? "set by you" : "the phase you moved"})</span>}
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-xs text-zinc-400 tabular-nums">
                    <span>
                      <span className="sr-only">from </span>
                      {range(r.oldStart, r.oldEnd)}
                    </span>
                    <ArrowRight size={12} aria-hidden />
                    <span className={r.pastProjectEnd ? "font-medium text-amber-300" : "text-zinc-100"}>
                      <span className="sr-only">to </span>
                      {range(r.newStart, r.newEnd)}
                    </span>
                    {r.pastProjectEnd && (
                      <span className="inline-flex items-center gap-1 text-amber-300">
                        <TriangleAlert size={12} aria-hidden /> after project end
                      </span>
                    )}
                  </span>
                </li>
              ))}
              {confirmation.projectRows.map((r) => (
                <li key={`project-${r.projectId}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
                  <span className="min-w-0 truncate font-medium">
                    {r.name}
                    <span className="ml-1.5 text-xs font-normal text-zinc-500">(dependent project)</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-xs text-zinc-400 tabular-nums">
                    <span>
                      <span className="sr-only">from </span>
                      {range(r.oldStart, r.oldEnd)}
                    </span>
                    <ArrowRight size={12} aria-hidden />
                    <span className="text-zinc-100">
                      <span className="sr-only">to </span>
                      {range(r.newStart, r.newEnd)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}

          {confirmation.extension && !canExtend && (
            <p role="note" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
              A phase will end after the project ({formatDate(confirmation.extension.from)}). {RESCHEDULE_NOTE}, so ask one to extend it.
            </p>
          )}
          {confirmation.extension && canExtend && (
            <label className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-amber-200">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={extend}
                onChange={(e) => onExtendChange(e.target.checked)}
              />
              <span>
                <span className="flex items-center gap-1.5 font-medium">
                  <CalendarPlus size={14} aria-hidden /> Extend the project to end {formatDate(confirmation.extension.to)}
                </span>
                <span className="mt-0.5 block text-xs text-amber-300/90">
                  It ends {formatDate(confirmation.extension.from)} now. Extending it is a project move: you'll see first if it
                  shifts other projects.
                </span>
              </span>
            </label>
          )}

          <ErrorText error={error} />
          <div className="flex justify-end gap-2">
            <Button onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={onConfirm} disabled={busy}>
              {busy ? "Applying…" : confirmLabel(kind, confirmation)}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
