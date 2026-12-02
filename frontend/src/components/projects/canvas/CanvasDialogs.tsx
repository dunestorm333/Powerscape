import { useQueryClient } from "@tanstack/react-query";
import type { PhaseDTO, ProjectDTO, TaskDTO, TaskUpdateInput } from "@powerscape/shared";
import { useState } from "react";
import type { ShiftOutcome } from "../../../hooks/usePhaseShift";
import type { ScheduleSaveInput } from "../../../lib/phaseSchedule";
import { invalidateProject, type useWriteToast } from "../../../queries/usePhases";
import { MoveToRoadmapDialog } from "../../board/MoveToRoadmapDialog";
import type { CanvasApi } from "../canvasContext";
import { LinkSubtasksDialog } from "../LinkSubtasksDialog";
import { NestTaskDialog } from "../NestTaskDialog";
import { DeletePhaseDialog, DelegateDialog, LinkPhaseDialog } from "../PhaseDialogs";
import { PhaseScheduleDialog } from "../PhaseScheduleDialog";
import { ConfirmDialog } from "../../shared/ui";

/** Which of the canvas's dialogs is open, and on what; `openers` are the canvas API's ways in. */
export function useCanvasDialogs() {
  const [delegating, setDelegating] = useState<TaskDTO | null>(null);
  const [linking, setLinking] = useState<TaskDTO | null>(null);
  const [parenting, setParenting] = useState<TaskDTO | null>(null);
  /** The Schedule dialog: closed, or open on a phase (null: the first phase). */
  const [scheduling, setScheduling] = useState<{ phaseId: number | null } | null>(null);
  const [roadmapping, setRoadmapping] = useState<TaskDTO | null>(null);
  const [deleting, setDeleting] = useState<PhaseDTO | null>(null);
  const [archiving, setArchiving] = useState<PhaseDTO | null>(null);
  const [linkingPhase, setLinkingPhase] = useState<PhaseDTO | null>(null);

  const openers: Pick<CanvasApi, "delegate" | "pickParent" | "linkSubtasks" | "moveToRoadmap" | "openSchedule" | "deletePhase" | "archivePhase" | "linkPhase"> = {
    delegate: (task) => setDelegating(task),
    pickParent: setParenting,
    linkSubtasks: setLinking,
    moveToRoadmap: setRoadmapping,
    openSchedule: (phaseId) => setScheduling({ phaseId }),
    deletePhase: setDeleting,
    archivePhase: setArchiving,
    linkPhase: setLinkingPhase,
  };
  /** Opens the Schedule dialog on a phase, or (null) on the first phase. */
  const openSchedule = (phaseId: number | null) => setScheduling({ phaseId });
  return {
    delegating,
    setDelegating,
    linking,
    setLinking,
    parenting,
    setParenting,
    scheduling,
    setScheduling,
    roadmapping,
    setRoadmapping,
    deleting,
    setDeleting,
    archiving,
    setArchiving,
    linkingPhase,
    setLinkingPhase,
    openers,
    openSchedule,
  };
}

/** The canvas's dialogs: delegate, nest, link sub-tasks, link, archive or delete a phase, schedule, move to the roadmap. */
export function CanvasDialogs({
  dialogs,
  projectId,
  project,
  teamBoard,
  dateless,
  phases,
  tasks,
  names,
  phaseName,
  sheetTaskId,
  closeTask,
  patch,
  nestTask,
  linkPhaseTo,
  removePhase,
  archivePhase,
  saveSchedule,
  writeToast,
}: {
  dialogs: ReturnType<typeof useCanvasDialogs>;
  projectId: number;
  project: ProjectDTO;
  teamBoard: boolean;
  /** Personal Board and Team Board have no dates, so no Schedule dialog. */
  dateless: boolean;
  phases: PhaseDTO[];
  tasks: TaskDTO[];
  names: Map<number, string>;
  phaseName: (id: number) => string;
  sheetTaskId: number | null;
  closeTask: () => void;
  patch: (task: TaskDTO, input: TaskUpdateInput, message: string | null) => void;
  nestTask: CanvasApi["nestTask"];
  linkPhaseTo: (phase: PhaseDTO, projectId: number) => Promise<unknown>;
  removePhase: Parameters<typeof DeletePhaseDialog>[0]["onDelete"];
  archivePhase: (phase: PhaseDTO) => Promise<unknown>;
  saveSchedule: (change: ScheduleSaveInput) => Promise<ShiftOutcome>;
  writeToast: ReturnType<typeof useWriteToast>;
}) {
  const qc = useQueryClient();
  const { delegating, linking, parenting, scheduling, roadmapping, deleting, archiving, linkingPhase } = dialogs;
  const [archiveBusy, setArchiveBusy] = useState(false);
  // Top-level tasks, as the Delete dialog counts them; their sub-tasks go with them.
  const archiveCount = archiving ? tasks.filter((t) => t.phaseId === archiving.id && t.parentId === null).length : 0;
  return (
    <>
      <DelegateDialog
        task={delegating}
        onClose={() => dialogs.setDelegating(null)}
        onConfirm={(task, ownerId) => {
          dialogs.setDelegating(null);
          patch(task, { ownerId }, `Delegated “${task.title}” to ${names.get(ownerId) ?? "them"}`);
        }}
      />
      <NestTaskDialog task={parenting} tasks={tasks} phaseName={phaseName} onClose={() => dialogs.setParenting(null)} onPick={(task, parent) => nestTask(task, parent)} />
      <LinkSubtasksDialog
        task={linking}
        onClose={() => dialogs.setLinking(null)}
        onLinked={(task, partner, result) => {
          writeToast(`Linked sub-tasks of “${task.title}” and “${partner.title}”`, result);
          void invalidateProject(qc, projectId);
        }}
      />
      {teamBoard && (
        <LinkPhaseDialog
          phase={linkingPhase}
          onClose={() => dialogs.setLinkingPhase(null)}
          onLink={linkPhaseTo}
        />
      )}
      <DeletePhaseDialog
        phase={deleting}
        taskCount={deleting ? tasks.filter((t) => t.phaseId === deleting.id).length : 0}
        onClose={() => dialogs.setDeleting(null)}
        onDelete={removePhase}
      />
      {/* Archiving is undoable and restorable, so a plain confirmation (not a danger one) is enough. */}
      <ConfirmDialog
        open={archiving !== null}
        title={archiving ? `Archive “${archiving.name}”?` : "Archive phase"}
        message={`The phase${archiveCount > 0 ? ` and its ${archiveCount} task${archiveCount === 1 ? "" : "s"}` : ""} will leave every view, kept as ${archiveCount === 1 ? "it is" : "they are"}. Restore it from Archived, or undo this afterwards.`}
        confirmLabel="Archive phase"
        busy={archiveBusy}
        onCancel={() => dialogs.setArchiving(null)}
        onConfirm={() => {
          if (!archiving) return;
          setArchiveBusy(true);
          void archivePhase(archiving).finally(() => {
            setArchiveBusy(false);
            dialogs.setArchiving(null);
          });
        }}
      />
      {!dateless && (
        <PhaseScheduleDialog
          open={scheduling !== null}
          initialPhaseId={scheduling?.phaseId ?? null}
          onClose={() => dialogs.setScheduling(null)}
          project={project}
          phases={phases}
          onSave={saveSchedule}
        />
      )}
      <MoveToRoadmapDialog task={roadmapping} onClose={() => dialogs.setRoadmapping(null)} onMoved={() => sheetTaskId === roadmapping?.id && closeTask()} />
    </>
  );
}
