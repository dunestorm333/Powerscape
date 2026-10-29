import { useNavigate, useParams } from "@tanstack/react-router";
import { defaultCalendar, QUADRANT_LABELS, type PhaseDTO, type ProjectDetailDTO, type Quadrant, type TaskDTO, type TaskUpdateInput, wouldCreateCycle } from "@powerscape/shared";
import { Plus } from "lucide-react";
import { AnimatePresence, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "../../api/client";
import { endpoints } from "../../api/endpoints";
import { usePhaseShift, type ShiftOutcome } from "../../hooks/usePhaseShift";
import { defaultOwnerId, moveIdTo, ownerOptions, tasksByPhase, toggledStatus } from "../../lib/phaseCanvas";
import { previewTaskPlacement, type TaskPlacement } from "../../lib/taskShift";
import { previewDependencyAdd } from "../../lib/phaseDependencies";
import { shortDate } from "../../lib/timelineScale";
import { useMe } from "../../queries/useAuth";
import {
  useAddPhaseDependency,
  useCreatePhase,
  useCreateTask,
  useDeletePhase,
  useDeleteTask,
  usePhaseList,
  useProjectSubscribers,
  useRemovePhaseDependency,
  useReorderPhases,
  useUpdatePhase,
  useUpdateTask,
  useWriteToast,
} from "../../queries/usePhases";
import { useUsers } from "../../queries/useTeam";
import { useUiStore } from "../../stores/uiStore";
import { Button, ErrorText } from "../shared/ui";
import { CanvasContext, ChainContext, type CanvasApi, type ChainTarget, type ChainContextValue, type DragItem, type DropTarget } from "./canvasContext";
import { AddPhaseColumn, DeletePhaseDialog, DelegateDialog } from "./PhaseDialogs";
import { PhaseLane } from "./PhaseLane";
import { PhaseRuler } from "./PhaseRuler";
import { QuadrantDock } from "./QuadrantDock";
import { TaskSheet } from "./TaskSheet";
import { ChainOverlay, CompactLink } from "./chain";

/**
 * The focus view's main area (§5.5): a date ruler, then the project's phases in order as columns,
 * each a checklist of its tasks. Tasks can be ticked, added, edited, reordered, moved between
 * phases and reclassified (drag, or the row's menu), and opened in a detail sheet; phases can be
 * added, renamed, reordered, moved (start date), linked by dependencies and deleted. Changes that
 * shift other phases or outgrow the project are confirmed first (usePhaseShift). Every write
 * updates the shared cache, so the roadmap behind stays in sync.
 */
export function PhaseCanvas({ detail }: { detail: ProjectDetailDTO }) {
  const { project } = detail;
  const projectId = project.id;
  const me = useMe();
  const { data: list, error, isLoading } = usePhaseList(projectId);
  const { data: subscribers = [] } = useProjectSubscribers(projectId);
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
  const addDependency = useAddPhaseDependency(projectId);
  const removeDependency = useRemovePhaseDependency(projectId);
  const navigate = useNavigate();
  const phaseToFocus = useUiStore((s) => s.phaseToFocus);
  const setPhaseToFocus = useUiStore((s) => s.setPhaseToFocus);

  const [drag, setDrag] = useState<DragItem | null>(null);
  const [drop, setDrop] = useState<DropTarget>(null);
  const [delegating, setDelegating] = useState<TaskDTO | null>(null);
  const [deleting, setDeleting] = useState<PhaseDTO | null>(null);
  const [addingPhase, setAddingPhase] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  // ---- Chain-link dependency dragging (§3.6) ----
  const [chainSource, setChainSource] = useState<{ phaseId: number; pointerX: number; pointerY: number } | null>(null);
  const [chainTarget, setChainTarget] = useState<ChainTarget | null>(null);
  const [chainPointerX, setChainPointerX] = useState(0);
  const [chainPointerY, setChainPointerY] = useState(0);
  const reduced = useReducedMotion();
  const handleRefs = useRef<Map<number, HTMLButtonElement | null>>(new Map());
  const setChainHandleRef = useCallback((phaseId: number, el: HTMLButtonElement | null) => {
    handleRefs.current.set(phaseId, el);
  }, []);
  // The task sheet follows the URL (/projects/:id/tasks/:taskId); focus returns to what opened it.
  const { taskId: taskParam } = useParams({ strict: false }) as { taskId?: string };
  const sheetTaskId = taskParam ? Number(taskParam) : null;
  const opener = useRef<HTMLElement | null>(null);

  const canEdit = project.myRole !== "viewer" && project.status !== "archived";
  const phases = useMemo(() => list?.phases ?? [], [list]);
  const tasks = useMemo(() => list?.tasks ?? [], [list]);
  const groups = useMemo(() => tasksByPhase(phases, tasks), [phases, tasks]);
  const owners = useMemo(() => ownerOptions(detail.members, subscribers), [detail.members, subscribers]);
  const names = useMemo(() => new Map(users.map((u) => [u.id, u.displayName])), [users]);
  const dependencies = useMemo(() => list?.dependencies ?? [], [list]);
  const phaseName = (id: number) => phases.find((p) => p.id === id)?.name ?? "another phase";
  const fail = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  const shift = usePhaseShift(project, phases);

  function focusPhase(phaseId: number) {
    const col = scrollRef.current?.querySelector<HTMLElement>(`[data-phase-col="${phaseId}"]`);
    col?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    col?.querySelector<HTMLElement>("button, [tabindex]")?.focus({ preventScroll: true });
  }

  // A phase asked for from outside the panel (a notification): bring it into view once loaded.
  useEffect(() => {
    if (phaseToFocus === null || !phases.some((p) => p.id === phaseToFocus)) return;
    setPhaseToFocus(null);
    requestAnimationFrame(() => focusPhase(phaseToFocus));
  }, [phaseToFocus, phases, setPhaseToFocus]);

  function openTask(task: TaskDTO) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    void navigate({ to: "/projects/$projectId/tasks/$taskId", params: { projectId: String(projectId), taskId: String(task.id) } });
  }

  function closeTask() {
    const taskId = sheetTaskId;
    void navigate({ to: "/projects/$projectId", params: { projectId: String(projectId) } }).then(() =>
      // After the canvas stops being inert: back to what opened the sheet, else the task's row.
      requestAnimationFrame(() => {
        const back = opener.current?.isConnected
          ? opener.current
          : scrollRef.current?.querySelector<HTMLElement>(`[data-task-row="${taskId}"] [data-task-open]`);
        back?.focus();
        opener.current = null;
      }),
    );
  }

  /**
   * What placing a task (new, moved to another phase, or re-dated) does to the phase schedule,
   * for actions without a server preview: computed with the shared scheduler, like the server.
   */
  const placementPreview = (placement: TaskPlacement) => async () =>
    previewTaskPlacement({ phases, tasks, dependencies }, placement, defaultCalendar);

  /**
   * Saves a task. A change of dates or phase previews first: if it would move other phases or
   * outgrow the project, the shift confirmation comes up (§2.4). Same-phase date edits use the
   * server's preview; a phase change (two phase ends move) is previewed here.
   */
  function saveTask(task: TaskDTO, changes: TaskUpdateInput): Promise<ShiftOutcome> {
    const apply = () => updateTask.mutateAsync({ id: task.id, input: changes });
    const onApplied = (result: Awaited<ReturnType<typeof apply>>) => writeToast(`Saved “${result.task.title}”`, result);
    const datesChanged = changes.startDate !== undefined || changes.dueDate !== undefined;
    const phaseChanged = changes.phaseId !== undefined && changes.phaseId !== task.phaseId;
    if (!datesChanged && !phaseChanged) {
      return apply().then((result) => {
        onApplied(result);
        return "applied" as const;
      });
    }
    const startDate = changes.startDate ?? task.startDate;
    const dueDate = changes.dueDate ?? task.dueDate;
    return shift.request({
      kind: "taskDates",
      title: `Save “${task.title}”?`,
      preview: phaseChanged
        ? placementPreview({ taskId: task.id, phaseId: changes.phaseId!, startDate, dueDate })
        : () => endpoints.previewTaskDates(task.id, { startDate, dueDate }),
      apply,
      onApplied,
    });
  }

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
    tasks,
    dependencies,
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
    // Chain-link state (§3.6)
    chainSource,
    setChainSource,
    chainTarget,
    setChainTarget,
    chainHandleRef: setChainHandleRef,
    // The To-do gate is the server's: a blocked phase's task comes back as a 409, shown as a toast.
    tick: (task) => patch(task, { status: toggledStatus(task.status) }, null),
    moveTask: (task, phaseId, index) => {
      const siblings = (groups.get(phaseId) ?? []).filter((t) => t.id !== task.id);
      const at = Math.max(0, Math.min(index, siblings.length));
      if (phaseId === task.phaseId) {
        if ((groups.get(phaseId) ?? []).findIndex((t) => t.id === task.id) === at) return;
        patch(task, { orderIndex: at }, null);
      } else {
        const message = `Moved “${task.title}” to ${phaseName(phaseId)}`;
        // Both phases' ends can change (§2.4): confirm first if that shifts others or outgrows the project.
        shift
          .request({
            kind: "taskMove",
            title: `Move “${task.title}” to ${phaseName(phaseId)}?`,
            preview: placementPreview({
              taskId: task.id,
              phaseId,
              startDate: task.startDate,
              dueDate: task.dueDate,
            }),
            apply: () => updateTask.mutateAsync({ id: task.id, input: { phaseId, orderIndex: at } }),
            onApplied: (result) => writeToast(message, result),
          })
          .catch(fail);
      }
    },
    reclassify: (task, quadrant: Quadrant) => {
      if (quadrant === task.quadrant) return;
      if (quadrant === "delegate") setDelegating(task);
      else patch(task, { quadrant }, `“${task.title}” is now ${QUADRANT_LABELS[quadrant]}`);
    },
    openTask,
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
    // A task past its phase's end moves that end (§2.4): confirm first if that shifts others.
    createTask: (input) =>
      shift.request({
        kind: "taskCreate",
        title: `Add “${input.title}” to ${phaseName(input.phaseId)}?`,
        preview: placementPreview({ taskId: null, phaseId: input.phaseId, startDate: input.startDate, dueDate: input.dueDate }),
        apply: () => createTask.mutateAsync(input),
        onApplied: (result) => {
          if (result.phaseChanges.length > 0 || result.exceedsProjectEnd) writeToast(`Added “${result.task.title}”`, result);
        },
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
    focusPhase,
    addDependency: (phase, predecessor) => {
      shift
        .request({
          kind: "dependency",
          title: `Make “${phase.name}” depend on “${predecessor.name}”?`,
          preview: async () => previewDependencyAdd(phase.id, predecessor.id, phases, tasks, dependencies, defaultCalendar),
          apply: () => addDependency.mutateAsync({ phaseId: phase.id, predecessorId: predecessor.id }),
          onApplied: (result) => writeToast(`${phase.name} now waits for ${predecessor.name}`, result),
        })
        .catch(fail);
    },
    removeDependency: (phase, dependencyId, other) =>
      removeDependency.mutate(
        { phaseId: phase.id, dependencyId },
        { onSuccess: (result) => writeToast(`${phase.name} no longer waits for ${other.name}`, result), onError: fail },
      ),
  };

  if (!list) {
    return isLoading ? <p className="p-6 text-zinc-400">Loading phases…</p> : <div className="p-6"><ErrorText error={error} /></div>;
  }

  const phaseDrop = drag?.kind === "phase" && drop?.kind === "phase" ? drop.index : null;
  const others = drag?.kind === "phase" ? phases.filter((p) => p.id !== drag.phaseId) : phases;

  // Chain context value.
  const chainCtx: ChainContextValue = useMemo(
    () => ({ source: chainSource, target: chainTarget, canEdit, reducedMotion: reduced, pointerX: chainPointerX, pointerY: chainPointerY }),
    [chainSource, chainTarget, canEdit, reduced, chainPointerX, chainPointerY],
  );

  // Handle chain-link confirmation (from ChainOverlay when a valid drop is detected).
  useEffect(() => {
    function onConfirm(e: Event) {
      const { sourcePhase, targetPhase } = (e as CustomEvent).detail as {
        sourcePhase: import("@powerscape/shared").PhaseDTO;
        targetPhase: import("@powerscape/shared").PhaseDTO;
      };

      const previewPromise = Promise.resolve(previewDependencyAdd(
        targetPhase.id,
        sourcePhase.id,
        phases,
        tasks,
        dependencies,
        defaultCalendar));

      const onApplied = (result: Awaited<ReturnType<typeof addDependency.mutateAsync>>) => {
        writeToast(`Linked ${sourcePhase.name} → ${targetPhase.name}`, result);
      };

      void shift
        .request({
          kind: "dependency",
          title: `Link ${sourcePhase.name} → ${targetPhase.name}?`,
          preview: () => previewPromise,
          apply: () => addDependency.mutateAsync({ phaseId: targetPhase.id, predecessorId: sourcePhase.id }),
          onApplied,
        })
        .then(() => {
          api.setChainSource(null);
          api.setChainTarget(null);
        })
        .catch(() => {
          api.setChainSource(null);
          api.setChainTarget(null);
        });
    }

    document.addEventListener("chain-link-confirm", onConfirm);
    return () => document.removeEventListener("chain-link-confirm", onConfirm);
  }, [api, phases, tasks, dependencies, shift, writeToast, addDependency]);


  return (
    <CanvasContext.Provider value={api}>
      <ChainContext.Provider value={chainCtx}>
      <div className="relative h-full min-h-0">
      <div
        inert={sheetTaskId !== null}
        className={`flex h-full min-h-0 flex-col transition-[opacity,filter] duration-300 motion-reduce:transition-none ${
          sheetTaskId !== null ? "opacity-50 saturate-50" : ""
        }`}
      >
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
            onSelect={focusPhase}
          />
        </div>

        {/* Chain overlay: renders the animated chain during dragging (§3.6) */}
        <ChainOverlay />
        <svg
          className="pointer-events-none absolute inset-0"
          style={{ width: "100%", height: "100%", overflow: "visible" }}
          aria-hidden
        >
          {dependencies.map((dep) => {
            const sourcePhase = phases.find((p) => p.id === dep.sourcePhaseId);
            const targetPhase = phases.find((p) => p.id === dep.targetPhaseId);
            if (!sourcePhase || !targetPhase) return null;
            return (
              <CompactLink
                key={dep.id}
                dependency={dep}
                sourcePhase={sourcePhase}
                targetPhase={targetPhase}
              />
            );
          })}
        </svg>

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
            open={addingPhase}
            onOpenChange={setAddingPhase}
            onCreate={(name) => createPhase.mutateAsync({ name })}
          />
        </div>
      </div>
      <AnimatePresence>
        {sheetTaskId !== null && (
          <TaskSheet
            key={sheetTaskId}
            taskId={sheetTaskId}
            task={tasks.find((t) => t.id === sheetTaskId)}
            projectOwnerId={project.ownerId}
            onClose={closeTask}
            onSave={saveTask}
          />
        )}
      </AnimatePresence>
      </div>

      {shift.dialog}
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
      </ChainContext.Provider>
    </CanvasContext.Provider>
  );
}
