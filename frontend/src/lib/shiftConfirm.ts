/*
 * View model of the "this will move N phases" confirmation (PROJECT_PLAN.md §2.4, §5.2): which
 * phases a change moves, from and to which dates, whether any would end after the project
 * (offering to extend it), and whether the change needs confirming at all. Pure, so it is
 * unit-tested; the dialog only renders it.
 */
import type { ISODate, PhaseDateChange, PhaseDTO, ProjectChangeDTO } from "@powerscape/shared";

/** What a preview (server or client-side) says a change would do. */
export interface ShiftPreview {
  /** Phases moved by the change: for a phase move, the moved phase first. */
  phaseChanges: readonly PhaseDateChange[];
  /** Phases the change touches as they would be afterwards. */
  phases?: readonly Pick<PhaseDTO, "id" | "startDate" | "endDate">[];
  /** Dependent projects the change also moves (the Schedule dialog can set the project's dates too). */
  projectChanges?: readonly ProjectChangeDTO[];
}

/**
 * phaseMove: one phase's start and/or end set directly; schedule: several phases' dates set
 * together in the Schedule dialog; dependency: a new phase dependency.
 */
export type ShiftKind = "phaseMove" | "schedule" | "dependency";

export interface ShiftRow {
  phaseId: number;
  name: string;
  oldStart: ISODate;
  oldEnd: ISODate;
  newStart: ISODate;
  newEnd: ISODate;
  /** The phase the user moved directly (a phase move), as opposed to a dependent. */
  isSubject: boolean;
  /** Ends after the project's current end once moved. */
  pastProjectEnd: boolean;
}

export interface ShiftProjectRow {
  projectId: number;
  name: string;
  oldStart: ISODate;
  oldEnd: ISODate;
  newStart: ISODate;
  newEnd: ISODate;
}

export interface ShiftConfirmation {
  rows: ShiftRow[];
  /** Dependent projects the change also moves, in schedule order. */
  projectRows: ShiftProjectRow[];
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

/** Latest end over phases that have dates. */
function latestEnd(phases: Iterable<Pick<PhaseDTO, "startDate" | "endDate">>): ISODate | null {
  let latest: ISODate | null = null;
  for (const p of phases) {
    if (p.endDate !== null && (latest === null || p.endDate > latest)) latest = p.endDate;
  }
  return latest;
}

export function shiftConfirmation(input: {
  kind: ShiftKind;
  preview: ShiftPreview;
  /** The project's phases as they are now. */
  phases: readonly Pick<PhaseDTO, "id" | "name" | "startDate" | "endDate">[];
  projectEnd: ISODate;
  /** The project whose phases are being changed: its own date change is the user's, not a shift. */
  projectId?: number;
  /** Names for the dependent projects the change moves. */
  projectNameOf?: (id: number) => string;
  /** For a phase move: the phase being moved. */
  subjectPhaseId?: number;
  /** For a schedule: the phases whose dates were set directly; the others only move because they wait on them. */
  editedPhaseIds?: readonly number[];
}): ShiftConfirmation {
  const { kind, preview, phases, projectEnd, projectId, projectNameOf, subjectPhaseId, editedPhaseIds = [] } = input;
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
    isSubject: kind === "schedule" ? editedPhaseIds.includes(c.phaseId) : kind === "phaseMove" && c.phaseId === subjectPhaseId,
    pastProjectEnd: c.newEnd > projectEnd,
  }));

  const before = latestEnd(phases) ?? projectEnd;
  const needed = latestEnd(after.values()) ?? projectEnd;
  // Offer an extension when a phase would end after the project, and the change makes the
  // overrun new or longer (a phase that already ran past the end isn't re-asked on every edit).
  const extension = needed > projectEnd && needed > (before > projectEnd ? before : projectEnd) ? { from: projectEnd, to: needed } : null;

  const movedCount = rows.length;
  const dependentCount = rows.filter((r) => !r.isSubject).length;
  // The user's own project date change is not a shift; only other projects that move are listed.
  const projectRows: ShiftProjectRow[] = (preview.projectChanges ?? [])
    .filter((c) => c.projectId !== projectId)
    .map((c) => ({
      projectId: c.projectId,
      name: projectNameOf?.(c.projectId) ?? `Project #${c.projectId}`,
      oldStart: c.oldStart,
      oldEnd: c.oldEnd,
      newStart: c.newStart,
      newEnd: c.newEnd,
    }));
  const parts =
    kind === "schedule"
      ? [dependentCount > 0 ? `This also pushes ${plural(dependentCount, "phase")} waiting on the ones you changed.` : "No other phases move."]
      : [movedCount > 0 ? `This will move ${plural(movedCount, "phase")}.` : "No other phases move."];
  if (projectRows.length > 0) parts.push(`This also moves ${plural(projectRows.length, "dependent project")}.`);
  if (extension) parts.push("A phase would end after the project.");

  return {
    rows,
    projectRows,
    movedCount,
    dependentCount,
    summary: parts.join(" "),
    extension,
    needsConfirmation: dependentCount > 0 || projectRows.length > 0 || extension !== null,
  };
}

/** The confirm button's label: "Move 3 phases", "Link and move 1 phase". */
export function confirmLabel(kind: ShiftKind, confirmation: Pick<ShiftConfirmation, "movedCount" | "dependentCount">): string {
  const n = confirmation.movedCount;
  if (kind === "schedule") return confirmation.dependentCount > 0 ? `Save and push ${plural(confirmation.dependentCount, "phase")}` : "Save dates";
  if (kind === "phaseMove") return n > 0 ? `Move ${plural(n, "phase")}` : "Move phase";
  return n > 0 ? `Link and move ${plural(n, "phase")}` : "Link";
}
