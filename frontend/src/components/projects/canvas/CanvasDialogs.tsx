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

/** Which of the canvas's dialogs is open, and on what; `openers` are the canvas API's ways in. */
export function useCanvasDialogs() {
  const [delegating, setDelegating] = useState<TaskDTO | null>(null);
  const [linking, setLinking] = useState<TaskDTO | null>(null);
  const [parenting, setParenting] = useState<TaskDTO | null>(null);
  /** The Schedule dialog: closed, or open on a phase (null: the first phase). */
  const [scheduling, setScheduling] = useState<{ phaseId: number | null } | null>(null);
  const [roadmapping, setRoadmapping] = useState<TaskDTO | null>(null);
  const [deleting, setDeleting] = useState<PhaseDTO | null>(null);
  const [linkingPhase, setLinkingPhase] = useState<PhaseDTO | null>(null);

  const openers: Pick<CanvasApi, "delegate" | "pickParent" | "linkSubtasks" | "moveToRoadmap" | "openSchedule" | "deletePhase" | "linkPhase"> = {
    delegate: (task) => setDelegating(task),
    pickParent: setParenting,
    linkSubtasks: setLinking,
    moveToRoadmap: setRoadmapping,
    openSchedule: (phaseId) => setScheduling({ phaseId }),
    deletePhase: setDeleting,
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
    linkingPhase,
    setLinkingPhase,
    openers,
    openSchedule,
  };
}

/** The canvas's dialogs: delegate, nest, link sub-tasks, link or delete a phase, schedule, move to the roadmap. */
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
  saveSchedule,
  writeToast,
}: {
  dialogs: ReturnType<typeof useCanvasDialogs>;
  projectId: number;
  project: ProjectDTO;
  teamBoard: boolean;
  /** My board and Unscheduled have no dates, so no Schedule dialog. */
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
  saveSchedule: (change: ScheduleSaveInput) => Promise<ShiftOutcome>;
  writeToast: ReturnType<typeof useWriteToast>;
}) {
  const qc = useQueryClient();
  const { delegating, linking, parenting, scheduling, roadmapping, deleting, linkingPhase } = dialogs;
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
