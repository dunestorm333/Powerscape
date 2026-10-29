/*
 * View model of the "this will move N phases" confirmation (PROJECT_PLAN.md §2.4, §5.2): which
 * phases a change moves, from and to which dates, whether any would end after the project
 * (offering to extend it), and whether the change needs confirming at all. Pure, so it is
 * unit-tested; the dialog only renders it.
 */
import { effectivePhaseEnd, type ISODate, type PhaseDateChange, type PhaseDTO } from "@powerscape/shared";

/** What a preview (server or client-side) says a change would do. */
export interface ShiftPreview {
  /** Phases moved by the change: for a phase move, the moved phase first. */
  phaseChanges: readonly PhaseDateChange[];
  /** Phases the change touches as they would be afterwards (e.g. a task's phase with its new end). */
  phases?: readonly Pick<PhaseDTO, "id" | "startDate" | "endDate">[];
}

/**
 * phaseMove: a phase's start; taskDates: a saved task edit; taskMove: a task dragged or sent to
 * another phase; taskCreate: a new task; dependency: a new phase dependency.
 */
export type ShiftKind = "phaseMove" | "taskDates" | "taskMove" | "taskCreate" | "dependency";

export interface ShiftRow {
  phaseId: number;
  name: string;
  oldStart: ISODate;
  oldEnd: ISODate | null;
  newStart: ISODate;
  newEnd: ISODate | null;
  /** The phase the user moved directly (a phase move), as opposed to a dependent. */
  isSubject: boolean;
  /** Ends after the project's current end once moved. */
  pastProjectEnd: boolean;
}

export interface ShiftConfirmation {
  rows: ShiftRow[];
  /** Phases moved, including a directly moved phase. */
  movedCount: number;
  /** Phases moved only because they depend on the change. */
  dependentCount: number;
  /** "This will move 3 phases." and, when it applies, the project end. */
  summary: string;
  /** Set when a phase would end after the project: the end the project would need. */
  extension: { from: ISODate; to: ISODate } | null;
  /** False when nothing but the change itself moves and the project stays long enough. */
  needsConfirmation: boolean;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Latest effective end over phases (an empty phase ends on its start). */
function latestEnd(phases: Iterable<Pick<PhaseDTO, "startDate" | "endDate">>): ISODate | null {
  let latest: ISODate | null = null;
  for (const p of phases) {
    const end = effectivePhaseEnd(p.startDate, p.endDate);
    if (latest === null || end > latest) latest = end;
  }
  return latest;
}

export function shiftConfirmation(input: {
  kind: ShiftKind;
  preview: ShiftPreview;
  /** The project's phases as they are now. */
  phases: readonly Pick<PhaseDTO, "id" | "name" | "startDate" | "endDate">[];
  projectEnd: ISODate;
  /** For a phase move: the phase being moved. */
  subjectPhaseId?: number;
}): ShiftConfirmation {
  const { kind, preview, phases, projectEnd, subjectPhaseId } = input;
  const names = new Map(phases.map((p) => [p.id, p.name]));

  // Every phase as it would be afterwards: now, then touched phases, then moves.
  const after = new Map<number, Pick<PhaseDTO, "startDate" | "endDate">>(
    phases.map((p) => [p.id, { startDate: p.startDate, endDate: p.endDate }]),
  );
  for (const p of preview.phases ?? []) after.set(p.id, { startDate: p.startDate, endDate: p.endDate });
  for (const c of preview.phaseChanges) after.set(c.phaseId, { startDate: c.newStart, endDate: c.newEnd });

  const rows: ShiftRow[] = preview.phaseChanges.map((c) => ({
    phaseId: c.phaseId,
    name: names.get(c.phaseId) ?? "Phase",
    oldStart: c.oldStart,
    oldEnd: c.oldEnd,
    newStart: c.newStart,
    newEnd: c.newEnd,
    isSubject: kind === "phaseMove" && c.phaseId === subjectPhaseId,
    pastProjectEnd: effectivePhaseEnd(c.newStart, c.newEnd) > projectEnd,
  }));

  const before = latestEnd(phases) ?? projectEnd;
  const needed = latestEnd(after.values()) ?? projectEnd;
  // Offer an extension when a phase would end after the project, and the change makes the
  // overrun new or longer (a phase that already ran past the end isn't re-asked on every edit).
  const extension = needed > projectEnd && needed > (before > projectEnd ? before : projectEnd) ? { from: projectEnd, to: needed } : null;

  const movedCount = rows.length;
  const dependentCount = rows.filter((r) => !r.isSubject).length;
  const parts = [movedCount > 0 ? `This will move ${plural(movedCount, "phase")}.` : "No other phases move."];
  if (extension) parts.push("A phase would end after the project.");

  return {
    rows,
    movedCount,
    dependentCount,
    summary: parts.join(" "),
    extension,
    needsConfirmation: dependentCount > 0 || extension !== null,
  };
}

const VERB: Record<Exclude<ShiftKind, "phaseMove" | "taskMove">, string> = {
  taskDates: "Save",
  taskCreate: "Add task",
  dependency: "Link",
};

/** The confirm button's label: "Move 3 phases", "Save and move 2 phases", "Link and move 1 phase". */
export function confirmLabel(kind: ShiftKind, confirmation: Pick<ShiftConfirmation, "movedCount">): string {
  const n = confirmation.movedCount;
  if (kind === "phaseMove") return n > 0 ? `Move ${plural(n, "phase")}` : "Move phase";
  if (kind === "taskMove") return n > 0 ? `Move task and ${plural(n, "phase")}` : "Move task";
  const verb = VERB[kind];
  return n > 0 ? `${verb} and move ${plural(n, "phase")}` : verb;
}
