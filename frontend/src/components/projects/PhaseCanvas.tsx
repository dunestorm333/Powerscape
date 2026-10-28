import { defaultCalendar, QUADRANT_LABELS, type PhaseDTO, type ProjectDetailDTO, type Quadrant, type TaskDTO, type TaskUpdateInput } from "@powerscape/shared";
import { Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { errorMessage } from "../../api/client";
import { datesForPhaseMove, defaultOwnerId, moveIdTo, ownerOptions, tasksByPhase, toggledStatus } from "../../lib/phaseCanvas";
import { shortDate } from "../../lib/timelineScale";
import { useMe } from "../../queries/useAuth";
import {
  useCreatePhase,
  useCreateTask,
  useDeletePhase,
  useDeleteTask,
  usePhaseList,
  useProjectStakeholders,
  useReorderPhases,
  useUpdatePhase,
  useUpdateTask,
  useWriteToast,
} from "../../queries/usePhases";
import { useUsers } from "../../queries/useTeam";
import { useUiStore } from "../../stores/uiStore";
import { Button, ErrorText } from "../shared/ui";
import { CanvasContext, type CanvasApi, type DragItem, type DropTarget } from "./canvasContext";
import { AddPhaseColumn, DeletePhaseDialog, DelegateDialog } from "./PhaseDialogs";
import { PhaseLane } from "./PhaseLane";
import { PhaseRuler } from "./PhaseRuler";
import { QuadrantDock } from "./QuadrantDock";
import { EditTaskDialog } from "./TaskForm";

/**
 * The focus view's main area (§5.5): a date ruler, then the project's phases in order as columns,
 * each a checklist of its tasks. Tasks can be ticked, added, edited, reordered, moved between
 * phases and reclassified (drag, or the row's menu); phases can be added, renamed, reordered and
 * deleted. Every write updates the shared cache, so the roadmap behind stays in sync.
 */
export function PhaseCanvas({ detail }: { detail: ProjectDetailDTO }) {
  const { project } = detail;
  const projectId = project.id;
  const me = useMe();
  const { data: list, error, isLoading } = usePhaseList(projectId);
  const { data: stakeholders = [] } = useProjectStakeholders(projectId);
  const { data: users = [] } = useUsers();
  const toast = useUiStore((s) => s.toast);
  const writeToast = useWriteToast(projectId);

  const updateTask = useUpdateTask(projectId);
  const createTask = useCreateTask(projectId);
  const deleteTask = useDeleteTask(projectId);
  const createPhase = useCreatePhase(projectId);
  const updatePhase = useUpdatePhase(projectId);
  const reorderPhases = useReorderPhases(projectId);
  const deletePhase = useDeletePhase(projectId);

  const [drag, setDrag] = useState<DragItem | null>(null);
  const [drop, setDrop] = useState<DropTarget>(null);
  const [editing, setEditing] = useState<TaskDTO | null>(null);
  const [delegating, setDelegating] = useState<TaskDTO | null>(null);
  const [deleting, setDeleting] = useState<PhaseDTO | null>(null);
  const [addingPhase, setAddingPhase] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const canEdit = project.myRole !== "viewer" && project.status !== "archived";
  const phases = useMemo(() => list?.phases ?? [], [list]);
  const tasks = useMemo(() => list?.tasks ?? [], [list]);
  const groups = useMemo(() => tasksByPhase(phases, tasks), [phases, tasks]);
  const owners = useMemo(() => ownerOptions(detail.members, stakeholders), [detail.members, stakeholders]);
  const names = useMemo(() => new Map(users.map((u) => [u.id, u.displayName])), [users]);
  const phaseName = (id: number) => phases.find((p) => p.id === id)?.name ?? "another phase";
  const fail = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });

  function patch(task: TaskDTO, input: TaskUpdateInput, message: string | null) {
    updateTask.mutate(
      { id: task.id, input },
      {
        onSuccess: (result) => {
          if (message || result.phaseChanges.length > 0 || result.exceedsProjectEnd) writeToast(message ?? "Saved", result);
        },
        onError: fail,
      },
    );
  }

  const api: CanvasApi = {
    canEdit,
    phases,
    owners,
    defaultOwnerId: defaultOwnerId(owners, me.id, project.ownerId),
    ownerName: (id) => names.get(id) ?? owners.find((o) => o.id === id)?.name ?? "Unknown",
    drag,
    setDrag,
    drop,
    setDrop,
    endDrag: () => {
      setDrag(null);
      setDrop(null);
    },
    findTask: (id) => tasks.find((t) => t.id === id),
    // The To-do gate is the server's: a blocked phase's task comes back as a 409, shown as a toast.
    tick: (task) => patch(task, { status: toggledStatus(task.status) }, null),
    moveTask: (task, phaseId, index) => {
      const siblings = (groups.get(phaseId) ?? []).filter((t) => t.id !== task.id);
      const at = Math.max(0, Math.min(index, siblings.length));
      if (phaseId === task.phaseId) {
        if ((groups.get(phaseId) ?? []).findIndex((t) => t.id === task.id) === at) return;
        patch(task, { orderIndex: at }, null);
      } else {
        const target = phases.find((p) => p.id === phaseId);
        const dates = target ? datesForPhaseMove(task, target, defaultCalendar) : null;
        patch(
          task,
          { phaseId, orderIndex: at, ...dates },
          `Moved “${task.title}” to ${phaseName(phaseId)}${dates ? `, now ${shortDate(dates.startDate)} – ${shortDate(dates.dueDate)}` : ""}`,
        );
      }
    },
    reclassify: (task, quadrant: Quadrant) => {
      if (quadrant === task.quadrant) return;
      if (quadrant === "delegate") setDelegating(task);
      else patch(task, { quadrant }, `“${task.title}” is now ${QUADRANT_LABELS[quadrant]}`);
    },
    editTask: setEditing,
    // Confirmed first: the row (and focus with it) goes away, so the Undo toast may be a long
    // Tab away for keyboard users.
    deleteTask: (task) => {
      if (!window.confirm(`Delete “${task.title}”? You can undo this from the notification.`)) return;
      deleteTask.mutate(task.id, {
        onSuccess: (result) => {
          writeToast(`Deleted “${task.title}”`, result);
          // The row (and its focused menu button) is gone: keep focus in its phase, not on the panel.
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
    createTask: (input) =>
      createTask.mutateAsync(input).then((result) => {
        if (result.phaseChanges.length > 0 || result.exceedsProjectEnd) writeToast(`Added “${result.task.title}”`, result);
        return result;
      }),
    renamePhase: (phase, name) => updatePhase.mutate({ id: phase.id, name }, { onError: fail }),
    placePhase: (phaseId, index) => {
      const ids = phases.map((p) => p.id);
      const next = moveIdTo(ids, phaseId, index);
      if (next.every((id, i) => id === ids[i])) return;
      reorderPhases.mutate(next, {
        onSuccess: (result) => writeToast(`Moved ${phaseName(phaseId)}`, result),
        onError: fail,
      });
    },
    deletePhase: setDeleting,
  };

  if (!list) {
    return isLoading ? <p className="p-6 text-zinc-400">Loading phases…</p> : <div className="p-6"><ErrorText error={error} /></div>;
  }

  const scrollToPhase = (phaseId: number) => {
    const col = scrollRef.current?.querySelector<HTMLElement>(`[data-phase-col="${phaseId}"]`);
    col?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    col?.querySelector<HTMLElement>("button, [tabindex]")?.focus({ preventScroll: true });
  };

  const phaseDrop = drag?.kind === "phase" && drop?.kind === "phase" ? drop.index : null;
  const others = drag?.kind === "phase" ? phases.filter((p) => p.id !== drag.phaseId) : phases;

  return (
    <CanvasContext.Provider value={api}>
      <div className="flex h-full min-h-0 flex-col">
        <div className="shrink-0 space-y-3 px-6 pt-4 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <QuadrantDock tasks={tasks} />
            {canEdit && (
              <Button
                variant="ghost"
                onClick={() => {
                  setAddingPhase(true);
                  requestAnimationFrame(() =>
                    scrollRef.current?.scrollTo({ left: scrollRef.current.scrollWidth, behavior: "smooth" }),
                  );
                }}
              >
                <Plus size={14} /> Add phase
              </Button>
            )}
          </div>
          <PhaseRuler
            phases={phases}
            projectStart={project.startDate}
            projectEnd={project.predictedEndDate}
            onSelect={scrollToPhase}
          />
        </div>

        <div ref={scrollRef} className="flex min-h-0 flex-1 items-start gap-4 overflow-x-auto px-6 pb-6">
          {phases.map((phase, i) => {
            const slot = others.indexOf(phase);
            const edge =
              phaseDrop === null || slot === -1
                ? null
                : phaseDrop === slot
                  ? "before"
                  : slot === others.length - 1 && phaseDrop === others.length
                    ? "after"
                    : null;
            return (
              <PhaseLane
                key={phase.id}
                phase={phase}
                tasks={groups.get(phase.id) ?? []}
                position={{ index: i, count: phases.length }}
                phaseDropEdge={edge}
                index={i}
              />
            );
          })}
          <AddPhaseColumn
            projectStart={project.startDate}
            open={addingPhase}
            onOpenChange={setAddingPhase}
            onCreate={(name, startDate) => createPhase.mutateAsync({ name, startDate })}
          />
        </div>
      </div>

      <EditTaskDialog
        task={editing}
        onClose={() => setEditing(null)}
        onSave={(task, input) =>
          updateTask.mutateAsync({ id: task.id, input }).then((result) => writeToast(`Saved “${result.task.title}”`, result))
        }
      />
      <DelegateDialog
        task={delegating}
        onClose={() => setDelegating(null)}
        onConfirm={(task, ownerId) => {
          setDelegating(null);
          const reassigned = ownerId !== task.ownerId;
          patch(
            task,
            reassigned ? { quadrant: "delegate", ownerId } : { quadrant: "delegate" },
            reassigned ? `Delegated “${task.title}” to ${names.get(ownerId) ?? "them"}` : `“${task.title}” is now Delegate`,
          );
        }}
      />
      <DeletePhaseDialog
        phase={deleting}
        taskCount={deleting ? (groups.get(deleting.id)?.length ?? 0) : 0}
        onClose={() => setDeleting(null)}
        onDelete={(phase, moveTasksTo) =>
          deletePhase
            .mutateAsync({ id: phase.id, moveTasksTo })
            .then((result) => writeToast(`Deleted phase ${phase.name}`, result))
        }
      />
    </CanvasContext.Provider>
  );
}
