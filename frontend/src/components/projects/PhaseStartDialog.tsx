import { defaultCalendar, earliestPhaseStart, type PhaseDTO } from "@powerscape/shared";
import { useState, type FormEvent } from "react";
import { ApiError } from "../../api/client";
import type { ShiftOutcome } from "../../hooks/usePhaseShift";
import { Button, ErrorText, Field, formatDate, Modal } from "../shared/ui";
import { useCanvas } from "./canvasContext";

/**
 * Change a phase's start (§2.4 "Shifting a phase"): the phase and all its tasks move by the same
 * working days, and dependents are pushed later. It can't start before its predecessors end, so
 * the date is clamped to the earliest start they allow (the server enforces the same with a 409).
 */
export function PhaseStartDialog({
  phase,
  onClose,
  onMove,
}: {
  phase: PhaseDTO | null;
  onClose: () => void;
  /** Resolves once applied or cancelled at the confirmation step; rejects with the server's refusal. */
  onMove: (phase: PhaseDTO, startDate: string) => Promise<ShiftOutcome>;
}) {
  // Opened from the phase's menu, whose item is gone by now: return to the menu button.
  const [last, setLast] = useState<PhaseDTO | null>(phase);
  if (phase && phase !== last) setLast(phase);
  return (
    <Modal
      returnFocus={() =>
        last ? document.querySelector<HTMLElement>(`[data-phase-col="${last.id}"] button[aria-label^="Actions for phase"]`) : null
      }
      open={phase !== null}
      onOpenChange={(open) => !open && onClose()}
      title={phase ? `Change when “${phase.name}” starts` : "Change start"}
      description="The phase and all its tasks move by the same number of working days. Phases that depend on it move later if they need to."
    >
      {phase && <PhaseStartForm key={phase.id} phase={phase} onClose={onClose} onMove={onMove} />}
    </Modal>
  );
}

function PhaseStartForm({
  phase,
  onClose,
  onMove,
}: {
  phase: PhaseDTO;
  onClose: () => void;
  onMove: (phase: PhaseDTO, startDate: string) => Promise<ShiftOutcome>;
}) {
  const c = useCanvas();
  const [startDate, setStartDate] = useState(phase.startDate);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const earliest = earliestPhaseStart(phase.id, c.phases, c.dependencies, defaultCalendar);
  const tooEarly = earliest !== null && startDate < earliest;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (startDate === phase.startDate || tooEarly) return;
    setBusy(true);
    setError(null);
    try {
      // Cancelled at the confirmation: stay here to pick another date.
      if ((await onMove(phase, startDate)) === "applied") onClose();
    } catch (err) {
      // The server's earliest start wins if ours was stale.
      const serverEarliest =
        err instanceof ApiError && err.status === 409 ? (err.details as { earliestStart?: string } | undefined)?.earliestStart : undefined;
      if (serverEarliest) setStartDate(serverEarliest);
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field
        label="Start"
        hint={earliest ? `It depends on other phases, so it can start ${formatDate(earliest)} at the earliest.` : undefined}
      >
        <input
          type="date"
          className="input"
          required
          min={earliest ?? undefined}
          value={startDate}
          aria-invalid={tooEarly}
          onChange={(e) => setStartDate(e.target.value)}
        />
      </Field>
      {tooEarly && <ErrorText error={new Error(`Choose ${formatDate(earliest!)} or later.`)} />}
      <ErrorText error={error} />
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy || tooEarly || !startDate || startDate === phase.startDate}>
          {busy ? "Checking…" : "Move phase"}
        </Button>
      </div>
    </form>
  );
}
