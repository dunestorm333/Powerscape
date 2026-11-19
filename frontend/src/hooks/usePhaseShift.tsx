import type { ISODate, PhaseDTO, ProjectDTO } from "@powerscape/shared";
import { useRef, useState } from "react";
import { ShiftConfirmDialog } from "../components/projects/ShiftConfirmDialog";
import { canReschedule } from "../lib/reschedule";
import { shiftConfirmation, type ShiftConfirmation, type ShiftKind, type ShiftPreview } from "../lib/shiftConfirm";
import { useProjects } from "../queries/useProjects";
import { useMoveProject } from "./useMoveProject";

export interface ShiftRequest<R> {
  kind: ShiftKind;
  /** For a phase move: the phase being moved. */
  subjectPhaseId?: number;
  /** For a schedule: the phases whose dates were set directly. */
  editedPhaseIds?: readonly number[];
  /** For a change made outside a project's own view (the roadmap): the project and its phases. Defaults to the hook's. */
  scope?: { project: ProjectDTO; phases: readonly PhaseDTO[] };
  /** Dialog title, e.g. "Move Design to start 16 Nov?". */
  title: string;
  /** The project end the change is measured against, if it is set by the change itself (the Schedule dialog). */
  projectEnd?: ISODate;
  /** What the change would do: the server's preview endpoint, or the shared scheduler. */
  preview: () => Promise<ShiftPreview>;
  /** Applies the change (the endpoint the preview mirrors). */
  apply: () => Promise<R>;
  /** After it applied: typically the undo toast. */
  onApplied: (result: R) => void;
}

export type ShiftOutcome = "applied" | "cancelled";

interface Pending {
  request: ShiftRequest<unknown>;
  project: ProjectDTO;
  confirmation: ShiftConfirmation;
  resolve: (outcome: ShiftOutcome) => void;
}

/**
 * Preview -> (confirm when other phases move or the project would be too short) -> apply ->
 * undo toast, for phase moves (dates set in the dialog or by dragging its block) and new phase
 * dependencies. The same pattern as useMoveProject; an accepted project extension then
 * runs as a normal project move.
 *
 * `request` resolves once the change applied or was cancelled, and rejects with the preview's
 * or apply's error when there was no dialog to show it in.
 */
export function usePhaseShift(defaultProject?: ProjectDTO, defaultPhases: readonly PhaseDTO[] = []) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [extend, setExtend] = useState(true);
  // Kept past `pending`: focus is restored after the dialog's exit animation.
  const lastOpener = useRef<HTMLElement | null>(null);
  const moveProject = useMoveProject();
  const { data: projectList } = useProjects();
  const projectNameOf = (id: number) => projectList?.projects.find((p) => p.id === id)?.name ?? `Project #${id}`;

  async function request<R>(req: ShiftRequest<R>): Promise<ShiftOutcome> {
    // What had focus when the change was asked for, to return to after the dialog.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const project = req.scope?.project ?? defaultProject;
    const phases = req.scope?.phases ?? defaultPhases;
    if (!project) throw new Error("No project to shift phases in");
    setChecking(true);
    let confirmation: ShiftConfirmation;
    try {
      const preview = await req.preview();
      confirmation = shiftConfirmation({
        kind: req.kind,
        subjectPhaseId: req.subjectPhaseId,
        editedPhaseIds: req.editedPhaseIds,
        preview,
        phases,
        projectEnd: req.projectEnd ?? project.predictedEndDate,
        projectId: project.id,
        projectNameOf,
      });
    } finally {
      setChecking(false);
    }
    if (!confirmation.needsConfirmation) {
      setApplying(true);
      try {
        req.onApplied(await req.apply());
        return "applied";
      } finally {
        setApplying(false);
      }
    }
    return new Promise<ShiftOutcome>((resolve) => {
      setError(null);
      setExtend(true);
      lastOpener.current = opener;
      setPending({ request: req as ShiftRequest<unknown>, project, confirmation, resolve });
    });
  }

  async function confirm() {
    if (!pending) return;
    setApplying(true);
    setError(null);
    try {
      const result = await pending.request.apply();
      const extension = pending.confirmation.extension;
      setPending(null);
      pending.request.onApplied(result);
      pending.resolve("applied");
      if (extension && extend && canReschedule(pending.project)) void moveProject.requestMove(pending.project, pending.project.startDate, extension.to);
    } catch (err) {
      setError(err);
    } finally {
      setApplying(false);
    }
  }

  function cancel() {
    if (!pending || applying) return;
    pending.resolve("cancelled");
    setPending(null);
  }

  const dialog = (
    <>
      <ShiftConfirmDialog
        open={pending !== null}
        title={pending?.request.title ?? ""}
        kind={pending?.request.kind ?? "phaseMove"}
        confirmation={pending?.confirmation ?? null}
        extend={extend}
        onExtendChange={setExtend}
        canExtend={pending ? canReschedule(pending.project) : true}
        busy={applying}
        error={error}
        onConfirm={() => void confirm()}
        onCancel={cancel}
        returnFocus={() => (lastOpener.current?.isConnected ? lastOpener.current : null)}
      />
      {moveProject.dialog}
    </>
  );

  return { request, dialog, busy: checking || applying };
}
