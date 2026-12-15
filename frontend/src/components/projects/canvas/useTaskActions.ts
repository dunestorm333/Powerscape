import { useQueryClient } from "@tanstack/react-query";
import { TASK_PRIORITY_LABEL, type PhaseDTO, type TaskDTO, type TaskUpdateInput } from "@powerscape/shared";
import type { RefObject } from "react";
import { endpoints } from "../../../api/endpoints";
import { confirmBlockedMove } from "../../../lib/blockers";
import { celebrate } from "../../../lib/confetti";
import { toFullIndex } from "../../../lib/kanbanFilters";
import { canNestInto } from "../../../lib/nestTask";
import { unlinkedMessage } from "../../../lib/linkSubtasks";
import { completesPhase, subtaskPosition, toggledStatus } from "../../../lib/phaseCanvas";
import { useMoveToBacklog } from "../../../queries/useBacklog";
import { useMoveToBoard, useMoveToTeamBoard } from "../../../queries/usePersonalBoard";
import {
  invalidateProject,
  useCreateTask,
  useDeleteTask,
  useDuplicateTask,
  useNestTask,
  usePromoteTask,
  useTeamBoardMove,
  useUpdateTask,
  useWriteToast,
} from "../../../queries/usePhases";
import { useSetTaskTags } from "../../../queries/useTags";
import type { CanvasApi } from "../canvasContext";

export type TaskActions = Pick<CanvasApi, "removeTag" | "assign" | "tick" | "setStatus" | "setPriority" | "renameTask" | "cardPosition" | "moveSubtask" | "moveTask" | "setPinned" | "moveToBacklog" | "archive" | "eliminate" | "duplicateTask" | "promoteTask" | "nestTask" | "unlinkSubtasks" | "moveToBoard" | "moveToTeamBoard" | "deleteTask" | "createTask">;

/**
 * What the canvas can do to its tasks: tick, set status or priority, move, pin, archive, delete,
 * duplicate, promote, nest, move to other boards, create and tag. Each write shows a toast with
 * Undo; failures show as an error toast.
 */
export function useTaskActions({
  projectId,
  phases,
  tasks,
  groups,
  shown,
  phaseName,
  owners,
  names,
  meId,
  sheetTaskId,
  closeTask,
  scrollRef,
  burstColor,
  writeToast,
  fail,
}: {
  projectId: number;
  phases: PhaseDTO[];
  tasks: TaskDTO[];
  groups: Map<number, TaskDTO[]>;
  shown: { visible: Map<number, TaskDTO[]>; hidden: Map<number, number> };
  phaseName: (id: number) => string;
  owners: { id: number; name: string }[];
  names: Map<number, string>;
  meId: number;
  sheetTaskId: number | null;
  closeTask: () => void;
  scrollRef: RefObject<HTMLDivElement | null>;
  /** The done burst's colour (none: the shared palette). */
  burstColor: string | undefined;
  writeToast: ReturnType<typeof useWriteToast>;
  fail: (err: unknown) => void;
}) {
  const qc = useQueryClient();
  const updateTask = useUpdateTask(projectId);
  const teamMove = useTeamBoardMove(projectId);
  const setTags = useSetTaskTags(projectId);
  const createTask = useCreateTask(projectId);
  const deleteTask = useDeleteTask(projectId);
  const duplicateTask = useDuplicateTask(projectId);
  const promote = usePromoteTask(projectId);
  const nest = useNestTask(projectId);
  const moveToTeam = useMoveToTeamBoard();
  const moveToMine = useMoveToBoard();
  const moveToBacklogTask = useMoveToBacklog();

  /** Saves a task from its sheet (one undoable batch); a failure is shown in the sheet. */
  function saveTask(task: TaskDTO, changes: TaskUpdateInput) {
    return updateTask.mutateAsync({ id: task.id, input: changes }).then((result) => {
      if (completesPhase(tasks, task, changes)) celebrate(undefined, burstColor);
      writeToast(`Saved “${result.task.title}”`, result);
    });
  }

  function patch(task: TaskDTO, input: TaskUpdateInput, message: string | null) {
    updateTask.mutate(
      { id: task.id, input },
      {
        onSuccess: (result) => {
          if (completesPhase(tasks, task, input)) celebrate(undefined, burstColor);
          if (message || result.phaseChanges.length > 0 || result.exceedsProjectEnd || result.projectStartChange) writeToast(message ?? "Saved", result);
        },
        onError: fail,
      },
    );
  }

  const actions: TaskActions = {
    removeTag: (task, tagId) =>
      setTags.mutate(
        { taskId: task.id, tagIds: task.tagIds.filter((t) => t !== tagId) },
        { onSuccess: (r) => r.batchId && writeToast("Tags updated", { batchId: r.batchId }), onError: fail },
      ),
    assign: (task, what, id) => {
      if (what === "member") {
        if (id !== task.ownerId) patch(task, { ownerId: id }, `Assigned “${task.title}” to ${names.get(id) ?? owners.find((o) => o.id === id)?.name ?? "Unknown"}`);
      } else if (!task.tagIds.includes(id)) {
        setTags.mutate({ taskId: task.id, tagIds: [...task.tagIds, id] }, { onSuccess: (r) => r.batchId && writeToast("Tags updated", { batchId: r.batchId }), onError: fail });
      }
    },
    // The To-do gate is the server's: a blocked phase's task comes back as a 409, shown as a toast.
    // Starting or finishing a task that still waits on a blocker asks first.
    tick: (task) => {
      const status = toggledStatus(task.status);
      if (confirmBlockedMove(task, status)) patch(task, { status }, null);
    },
    setStatus: (task, status) => {
      if (status !== task.status && confirmBlockedMove(task, status)) patch(task, { status }, null);
    },
    // Through the same optimistic update as the sheet's title field: the card shows the new title
    // straight away, and the write records the change in the activity and reaches other viewers live.
    renameTask: (task, title) => {
      if (title === task.title) return;
      patch(task, { title }, `Renamed “${task.title}” to “${title}”`);
    },
    setPriority: (task, priority) => {
      if (task.parentId !== null || priority === task.priority) return;
      patch(task, { priority }, priority ? `Set “${task.title}” to ${TASK_PRIORITY_LABEL[priority]} priority` : `Cleared the priority of “${task.title}”`);
    },
    cardPosition: (task) => {
      const cards = shown.visible.get(task.phaseId) ?? [];
      return { index: cards.findIndex((t) => t.id === task.id), count: cards.length };
    },
    moveSubtask: (task, index) => {
      if (task.parentId === null || subtaskPosition(tasks, task).index === index) return;
      patch(task, { orderIndex: index }, null);
    },
    moveTask: (task, phaseId, index) => {
      // `index` counts the cards on screen; with filters on, translate it to the full card order
      // (the API's `orderIndex` among the phase's other tasks).
      const mine = (t: TaskDTO) => t.id === task.id;
      const all = groups.get(phaseId) ?? [];
      const siblings = all.filter((t) => !mine(t));
      const visibleSiblings = (shown.visible.get(phaseId) ?? []).filter((t) => !mine(t));
      const at = toFullIndex(siblings, visibleSiblings, index);
      const target = phases.find((p) => p.id === phaseId);
      if (phaseId === task.phaseId) {
        if (all.findIndex(mine) === at) return;
        patch(task, { orderIndex: at }, null);
      } else if (target && target.projectId !== task.projectId) {
        // Team Board: the task moves into another project's phase (or the board's own).
        const where = target.board?.project ? `${target.name} (${target.board.project.name})` : target.name;
        teamMove.mutate(
          { id: task.id, phaseId, orderIndex: at },
          { onSuccess: (result) => writeToast(`Moved “${task.title}” to ${where}`, result), onError: fail },
        );
      } else {
        patch(task, { phaseId, orderIndex: at }, `Moved “${task.title}” to ${phaseName(phaseId)}`);
      }
    },
    setPinned: (task, pinned) => {
      if (pinned) {
        // Pin always takes the task over, so it isn't a no-op for a task pinned for someone else.
        patch(task, { isPinned: true, ownerId: meId }, `Pinned “${task.title}”`);
      } else {
        if (!task.isPinned) return;
        patch(task, { isPinned: false }, `Unpinned “${task.title}”`);
      }
    },
    // Moves run straight away: the toast that follows offers Undo, so there is nothing to confirm.
    moveToBacklog: (task) =>
      moveToBacklogTask.mutate({ id: task.id }, { onSuccess: () => sheetTaskId === task.id && closeTask(), onError: fail }),
    archive: (task, opts) =>
      endpoints
        .archiveTask(task.id)
        .then((result) => {
          writeToast(`Archived “${task.title}”`, result);
          opts?.onArchived?.();
        })
        .catch(fail)
        .finally(() => void invalidateProject(qc, projectId)),
    eliminate: (task, opts) => {
      const children = tasks.filter((t) => t.parentId === task.id).length;
      const sub = children > 0 ? ` and its ${children} sub-task${children === 1 ? "" : "s"}` : "";
      if (opts?.confirm !== false && !window.confirm(`Eliminate “${task.title}”${sub}? You can undo this afterwards.`)) return;
      deleteTask.mutate(task.id, {
        onSuccess: (result) => {
          writeToast(`Eliminated “${task.title}”${sub}`, result);
          opts?.onDeleted?.();
          if (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected ||
            document.activeElement.getAttribute("role") === "dialog") {
            scrollRef.current
              ?.querySelector<HTMLElement>(`[data-phase-col="${task.phaseId}"] [data-add-task]`)
              ?.focus();
          }
        },
        onError: fail,
      });
    },
    // Confirmed first: the row (and focus with it) goes away, so the Undo toast may be a long
    // Tab away for keyboard users.
    duplicateTask: (task) =>
      duplicateTask.mutate(task.id, {
        onSuccess: (result) => writeToast(`Duplicated “${task.title}”`, result),
        onError: fail,
      }),
    promoteTask: (task, place) => {
      // `place.index` counts the cards on screen; translate it to the phase's full card order.
      const at = place
        ? toFullIndex(groups.get(place.phaseId) ?? [], shown.visible.get(place.phaseId) ?? [], place.index)
        : undefined;
      promote.mutate(
        { id: task.id, place: place ? { phaseId: place.phaseId, orderIndex: at } : undefined },
        {
          onSuccess: (result) =>
            writeToast(
              place && place.phaseId !== task.phaseId
                ? `“${task.title}” is now a task in ${phaseName(place.phaseId)}`
                : `“${task.title}” promoted to a task`,
              result,
            ),
          onError: fail,
        },
      );
    },
    nestTask: (task, parent, index) => {
      if (!canNestInto(task, parent, tasks)) return;
      nest.mutate(
        { id: task.id, parentId: parent.id, orderIndex: index },
        {
          onSuccess: (result) => writeToast(`“${task.title}” is now a sub-task of “${parent.title}”`, result),
          onError: fail,
        },
      );
    },
    unlinkSubtasks: (task) =>
      endpoints
        .unlinkSubtasks(task.id)
        .then((result) => writeToast(unlinkedMessage(task, result.partners), result))
        .catch(fail)
        .finally(() => void invalidateProject(qc, projectId)),
    moveToBoard: (task) => moveToMine.mutate({ id: task.id }, { onSuccess: () => sheetTaskId === task.id && closeTask(), onError: fail }),
    moveToTeamBoard: (task) => moveToTeam.mutate({ id: task.id }, { onSuccess: () => sheetTaskId === task.id && closeTask() }),
    deleteTask: (task, opts) => {
      if (!opts?.confirmed && !window.confirm(`Delete “${task.title}”? You can undo this afterwards.`)) return;
      deleteTask.mutate(task.id, {
        onSuccess: (result) => {
          writeToast(`Deleted “${task.title}”`, result);
          opts?.onDeleted?.();
          // The row (and its focused menu button) is gone: keep focus in its phase, not on the panel.
          if (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected ||
            document.activeElement.getAttribute("role") === "dialog") {
            scrollRef.current
              ?.querySelector<HTMLElement>(`[data-phase-col="${task.phaseId}"] [data-add-task]`)
              ?.focus();
          }
        },
        onError: (error) => {
          opts?.onFailed?.();
          fail(error);
        },
      });
    },
    // Tasks have no dates of their own, so adding one never moves a phase.
    createTask: async (input, atStart = false) => {
      const result = await createTask.mutateAsync(input);
      if (atStart) actions.moveTask(result.task, input.phaseId, 0);
      if (input.parentId === undefined) writeToast(`Added “${result.task.title}”`, result);
      return "applied" as const;
    },
  };

  return { actions, saveTask, patch };
}
