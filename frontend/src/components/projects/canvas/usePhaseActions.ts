import { useQueryClient } from "@tanstack/react-query";
import type { PhaseDTO, PhaseDependencyDTO, TaskDTO } from "@powerscape/shared";
import { endpoints, type PhaseDeleteChoice } from "../../../api/endpoints";
import type { ShiftOutcome, usePhaseShift } from "../../../hooks/usePhaseShift";
import { datedPhases, moveIdTo } from "../../../lib/phaseCanvas";
import { previewDependencyAdd } from "../../../lib/phaseDependencies";
import type { ScheduleSaveInput } from "../../../lib/phaseSchedule";
import {
  invalidateProject,
  useAddPhaseDependency,
  useCreatePhase,
  useDeletePhase,
  useLinkPhase,
  useRemovePhaseDependency,
  useReorderPhases,
  useSchedulePhases,
  useUnlinkPhase,
  useUpdatePhase,
  useWriteToast,
} from "../../../queries/usePhases";
import type { useWorkingCalendar } from "../../../queries/useWorkspaceSettings";
import type { CanvasApi } from "../canvasContext";

export type PhaseActions = Pick<CanvasApi, "renamePhase" | "placePhase" | "unlinkPhase" | "addDependency" | "removeDependency">;

/**
 * What the canvas can do to its phases: add, rename, reorder (on Team Board, also moving them in
 * and out of projects), link and unlink, archive, delete, schedule and chain them. Changes that would shift
 * other phases or projects are confirmed first (usePhaseShift).
 */
export function usePhaseActions({
  projectId,
  teamBoard,
  phases,
  tasks,
  dependencies,
  phaseName,
  projectName,
  shift,
  cal,
  writeToast,
  fail,
}: {
  projectId: number;
  teamBoard: boolean;
  phases: PhaseDTO[];
  tasks: TaskDTO[];
  dependencies: PhaseDependencyDTO[];
  phaseName: (id: number) => string;
  projectName: (id: number) => string;
  shift: ReturnType<typeof usePhaseShift>;
  cal: ReturnType<typeof useWorkingCalendar>;
  writeToast: ReturnType<typeof useWriteToast>;
  fail: (err: unknown) => void;
}) {
  const qc = useQueryClient();
  const linkPhase = useLinkPhase(projectId);
  const unlinkPhase = useUnlinkPhase(projectId);
  const createPhase = useCreatePhase(projectId);
  const updatePhase = useUpdatePhase(projectId);
  const reorderPhases = useReorderPhases(projectId);
  const deletePhase = useDeletePhase(projectId);
  const schedulePhases = useSchedulePhases(projectId);
  const addDependency = useAddPhaseDependency(projectId);
  const removeDependency = useRemovePhaseDependency(projectId);

  /**
   * Saves the Schedule dialog: the phases whose dates were edited and, when it changed them, the
   * project's own dates, all as entered. Phases that wait on them and would be pushed, or other
   * projects that would move, are confirmed first (usePhaseShift); a refusal because the edits
   * break a dependency is shown in the dialog.
   */
  function saveSchedule(change: ScheduleSaveInput): Promise<ShiftOutcome> {
    const edited = new Set(change.phases.map((e) => e.id));
    const project = change.project;
    const count = change.phases.length;
    const cleared = change.unschedule?.length ?? 0;
    const phases = (n: number) => `${n} phase${n === 1 ? "" : "s"}`;
    // "the project's dates", "new dates for 2 phases", "the schedule of 1 phase", joined.
    const parts = [
      project ? "the project's dates" : null,
      count > 0 ? (project ? phases(count) : `new dates for ${phases(count)}`) : null,
      cleared > 0 ? `${count > 0 || project ? "remove " : ""}the schedule of ${phases(cleared)}` : null,
    ].filter((part): part is string => part !== null);
    const title = cleared > 0 && count === 0 && !project ? `Remove the schedule of ${phases(cleared)}?` : `Save ${parts.join(" and ")}?`;
    return shift.request({
      kind: "schedule",
      editedPhaseIds: [...edited],
      projectEnd: project?.predictedEndDate,
      title,
      preview: () => endpoints.previewPhaseSchedule(projectId, change),
      apply: () => schedulePhases.mutateAsync(change),
      onApplied: (result) => {
        const moved = result.projectChanges?.filter((c) => c.projectId !== projectId).length ?? 0;
        const what = [
          project ? "Updated the project's dates" : null,
          count > 0 ? (project ? `and ${phases(count)}` : `Updated the dates of ${phases(count)}`) : null,
          cleared > 0 ? `${project || count > 0 ? "and removed" : "Removed"} the schedule of ${phases(cleared)}` : null,
        ]
          .filter((part): part is string => part !== null)
          .join(" ");
        const message = [what, moved > 0 ? `${moved} dependent project${moved === 1 ? "" : "s"} moved` : null]
          .filter((part): part is string => part !== null)
          .join(" · ");
        writeToast(message, {
          ...result,
          phaseChanges: result.phaseChanges.filter((c) => !edited.has(c.phaseId)),
        });
      },
    });
  }

  const projectOf = (id: number | undefined) => phases.find((p) => p.id === id)?.board?.project ?? null;

  /**
   * Team Board: `next` is the board's phase order after a move, and `group` the project whose
   * column it was dropped on (null: a phase with no project; undefined: moved from its menu, so it
   * stays in its group). A phase with no project moves among the others, or, dropped in a project's
   * group, is linked to that project at that place. A project's phase moves within its group, which
   * reorders it in its project (its scheduled phases keep their places), or, dropped among the
   * phases with no project, leaves its project.
   */
  function placeOnBoard(phaseId: number, next: number[], group: number | null | undefined) {
    const from = projectOf(phaseId);
    const at = next.indexOf(phaseId);
    if (from === null) {
      const into = group == null ? null : phases.find((p) => p.board?.project?.id === group)?.board?.project ?? null;
      if (into === null) {
        const own = next.filter((id) => projectOf(id) === null);
        reorderPhases.mutate(own, { onSuccess: (result) => writeToast(`Moved ${phaseName(phaseId)}`, result), onError: fail });
        return;
      }
      const after = next[at + 1];
      const beforePhaseId = after !== undefined && projectOf(after)?.id === into.id ? after : undefined;
      linkPhase.mutate(
        { id: phaseId, projectId: into.id, beforePhaseId },
        { onSuccess: (result) => writeToast(`Linked ${phaseName(phaseId)} to ${into.name}`, result), onError: fail },
      );
      return;
    }
    if (group === null) {
      // Dropped among the phases with no project: it leaves its project and lands there.
      const after = next[at + 1];
      unlinkPhase.mutate(
        { id: phaseId, beforePhaseId: after !== undefined && projectOf(after) === null ? after : undefined },
        { onSuccess: (result) => writeToast(`Took ${phaseName(phaseId)} out of ${from.name}`, result), onError: fail },
      );
      return;
    }
    const order = next.filter((id) => projectOf(id)?.id === from.id);
    void endpoints
      .phases(from.id)
      .then((list) => {
        // The project's scheduled phases keep their places; its unscheduled ones take the new order.
        const queue = [...order];
        const mine = new Set(order);
        const all = list.phases.map((p) => (mine.has(p.id) ? queue.shift()! : p.id));
        if (all.every((id, i) => id === list.phases[i]!.id)) return;
        return endpoints.reorderPhases(from.id, all).then((result) => writeToast(`Moved ${phaseName(phaseId)} in ${from.name}`, result));
      })
      .catch(fail)
      .finally(() => void invalidateProject(qc, projectId));
  }

  const actions: PhaseActions = {
    renamePhase: (phase, name) => updatePhase.mutate({ id: phase.id, name }, { onError: fail }),
    placePhase: (phaseId, index, group) => {
      const ids = phases.map((p) => p.id);
      const next = moveIdTo(ids, phaseId, index);
      if (next.every((id, i) => id === ids[i])) return;
      if (!teamBoard) {
        reorderPhases.mutate(next, {
          onSuccess: (result) => writeToast(`Moved ${phaseName(phaseId)}`, result),
          onError: fail,
        });
        return;
      }
      placeOnBoard(phaseId, next, group);
    },
    unlinkPhase: (phase) => {
      const from = phase.board?.project;
      if (!from) return;
      unlinkPhase.mutate(
        { id: phase.id },
        { onSuccess: (result) => writeToast(`Took ${phase.name} out of ${from.name}`, result), onError: fail },
      );
    },
    addDependency: (phase, predecessor) =>
      shift
        .request({
          kind: "dependency",
          title: `Make “${phase.name}” depend on “${predecessor.name}”?`,
          preview: async () => previewDependencyAdd(phase.id, predecessor.id, datedPhases(phases), tasks, dependencies, cal),
          apply: () => addDependency.mutateAsync({ phaseId: phase.id, predecessorId: predecessor.id }),
          onApplied: (result) => writeToast(`${phase.name} now waits for ${predecessor.name}`, result),
        })
        .catch((err: unknown) => {
          fail(err);
          return "cancelled" as const;
        }),
    removeDependency: (phase, dependencyId, other) =>
      removeDependency.mutate(
        { phaseId: phase.id, dependencyId },
        { onSuccess: (result) => writeToast(`${phase.name} no longer waits for ${other.name}`, result), onError: fail },
      ),
  };

  /** The new-phase form: added to this board, or (Team Board) straight to the end of a project. */
  async function addPhase(name: string, linkTo: number | null) {
    if (linkTo === null) {
      writeToast(`Added phase ${name}`, await createPhase.mutateAsync({ name }));
      return;
    }
    // Linked straight away: the phase is added, unscheduled, to the end of that project.
    const created = await endpoints.createPhase(linkTo, { name }).finally(() => void invalidateProject(qc, projectId));
    writeToast(`Added phase ${name} to ${projectName(linkTo)}`, created);
  }

  /** The Link dialog on Team Board: links a phase to the end of a project. */
  const linkPhaseTo = (phase: PhaseDTO, target: number) =>
    linkPhase.mutateAsync({ id: phase.id, projectId: target }).then((result) => writeToast(`Linked ${phase.name} to ${projectName(target)}`, result));

  /** The Delete phase dialog: deletes the phase, moving or archiving its tasks as chosen. */
  const removePhase = (phase: PhaseDTO, choice: PhaseDeleteChoice) =>
    deletePhase
      .mutateAsync({ id: phase.id, ...choice })
      .then((result) => writeToast(choice.archiveTasks ? `Deleted phase ${phase.name} and archived its tasks` : `Deleted phase ${phase.name}`, result));

  /**
   * The Archive phase confirmation: archives the phase with all its tasks. The toast offers undo;
   * otherwise it comes back from the Archived page. A refusal (Personal Board's last column) is shown.
   */
  const archivePhase = (phase: PhaseDTO) =>
    endpoints
      .archivePhase(phase.id)
      .then((result) => writeToast(`Archived phase ${phase.name}`, result))
      .catch(fail)
      // Its tasks leave the board, and the Archived page gains it.
      .finally(() => void qc.invalidateQueries());

  return { actions, saveSchedule, projectOf, addPhase, linkPhaseTo, removePhase, archivePhase };
}
