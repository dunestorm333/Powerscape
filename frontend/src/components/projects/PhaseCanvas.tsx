import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { defaultCalendar, QUADRANT_LABELS, type PhaseDTO, type ProjectDetailDTO, type Quadrant, type TaskDTO, type TaskUpdateInput } from "@powerscape/shared";
import { Plus } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "../../api/client";
import { endpoints } from "../../api/endpoints";
import { usePhaseShift, type ShiftOutcome } from "../../hooks/usePhaseShift";
import { splitHidden, toFullIndex, type KanbanFilterState } from "../../lib/kanbanFilters";
import { defaultOwnerId, moveIdTo, isCardScoped, ownerOptions, statusFor, tasksByPhase, toggledStatus } from "../../lib/phaseCanvas";
import { chainTargets, previewDependencyAdd } from "../../lib/phaseDependencies";
import { previewTaskPlacement, type TaskPlacement } from "../../lib/taskShift";
import { shortDate } from "../../lib/timelineScale";
import { useMe } from "../../queries/useAuth";
import { MoveToBoardDialog } from "../board/MoveToBoardButton";
import { KanbanFilters } from "../board/KanbanFilters";
import { MoveToRoadmapDialog } from "../board/MoveToRoadmapDialog";
import {
  useAddPhaseDependency,
  useCreatePhase,
  useCreateTask,
  useDeletePhase,
  useDeleteTask,
  useDuplicateTask,
  useLinkedDuplicateTask,
  useUnlinkTask,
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
import { LinkedDuplicateDialog } from "./LinkedDuplicateDialog";
import { CanvasContext, type CanvasApi, type ChainDragState, type DragItem, type DropTarget } from "./canvasContext";
import { AddPhaseColumn, DeletePhaseDialog, DelegateDialog } from "./PhaseDialogs";
import { PhaseLane } from "./PhaseLane";
import { PhaseRuler } from "./PhaseRuler";
import { QuadrantDock } from "./QuadrantDock";
import { TaskSheet } from "./TaskSheet";
import { centreOf, CardChains, ChainDrag, ChainLinks, idUnder, type ChainTargeting } from "./chain";

/**
 * The focus view's main area (§5.5): a date ruler, then the project's phases in order as columns,
 * each a checklist of its tasks. Tasks can be ticked, added, edited, reordered, moved between
 * phases and reclassified (drag, or the row's menu), and opened in a detail sheet; phases can be
 * added, renamed, reordered, moved (start date), linked by dependencies and deleted. Changes that
 * shift other phases or outgrow the project are confirmed first (usePhaseShift). Every write
 * updates the shared cache, so the roadmap behind stays in sync.
 */
export function PhaseCanvas({
  detail,
  personal = false,
  filters,
  onFiltersChange,
}: {
  detail: ProjectDetailDTO;
  /**
   * The user's personal board (/board): the same canvas without phase dependencies, the date
   * ruler or the subscribers/project inspector; the task sheet follows `?task=` instead of the project URL.
   */
  personal?: boolean;
  /** Held by the caller so they survive switching tabs in the focus view. */
  filters: KanbanFilterState;
  onFiltersChange: (next: KanbanFilterState) => void;
}) {
  const { project } = detail;
  const projectId = project.id;
  const me = useMe();
  const { data: list, error, isLoading } = usePhaseList(projectId);
  const { data: subscribers = [] } = useProjectSubscribers(projectId, !personal);
  const { data: users = [] } = useUsers();
  const toast = useUiStore((s) => s.toast);
  const writeToast = useWriteToast(projectId);

  const updateTask = useUpdateTask(projectId);
  const createTask = useCreateTask(projectId);
  const deleteTask = useDeleteTask(projectId);
  const duplicateTask = useDuplicateTask(projectId);
  const linkedDuplicate = useLinkedDuplicateTask(projectId);
  const unlink = useUnlinkTask(projectId);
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
  const [boarding, setBoarding] = useState<TaskDTO | null>(null);
  const [linking, setLinking] = useState<TaskDTO | null>(null);
  const [roadmapping, setRoadmapping] = useState<TaskDTO | null>(null);
  const [deleting, setDeleting] = useState<PhaseDTO | null>(null);
  const [addingPhase, setAddingPhase] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  // A chain dragged from a phase handle (§3.6): `chain` while it's held, `chainRun` until its
  // retract or connect animation ends.
  const [chain, setChain] = useState<ChainDragState | null>(null);
  const [chainRun, setChainRun] = useState<{ key: number; sourceId: number; start: { x: number; y: number } } | null>(null);
  // The task sheet follows the URL (/projects/:id/tasks/:taskId); focus returns to what opened it.
  const { taskId: taskParam } = useParams({ strict: false }) as { taskId?: string };
  const { task: taskSearch } = useSearch({ strict: false }) as { task?: number };
  const sheetTaskId = personal ? (taskSearch ?? null) : taskParam ? Number(taskParam) : null;
  // The card a shared sub-task was opened from, for its per-card status.
  const [sheetCard, setSheetCard] = useState<{ taskId: number; cardId: number } | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  const canEdit = project.myRole !== "viewer" && project.status !== "archived";
  const phases = useMemo(() => list?.phases ?? [], [list]);
  const tasks = useMemo(() => list?.tasks ?? [], [list]);
  const groups = useMemo(() => tasksByPhase(phases, tasks), [phases, tasks]);
  // The filters hide top-level tasks (with their sub-tasks); phases stay and count what is hidden.
  const shown = useMemo(() => {
    const visible = new Map<number, TaskDTO[]>();
    const hidden = new Map<number, number>();
    for (const [phaseId, list] of groups) {
      const split = splitHidden(list, filters);
      visible.set(phaseId, split.visible);
      hidden.set(phaseId, split.hidden);
    }
    return { visible, hidden };
  }, [groups, filters]);
  const owners = useMemo(() => {
    const options = ownerOptions(detail.members, subscribers);
    // A personal board belongs to its owner alone.
    return personal && options.length === 0 ? [{ id: me.id, name: me.displayName }] : options;
  }, [detail.members, subscribers, personal, me.id, me.displayName]);
  const names = useMemo(() => new Map(users.map((u) => [u.id, u.displayName])), [users]);
  const dependencies = useMemo(() => (personal ? [] : (list?.dependencies ?? [])), [list, personal]);
  const phaseName = (id: number) => phases.find((p) => p.id === id)?.name ?? "another phase";
  const fail = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  const shift = usePhaseShift(project, phases);
  const chainSourceId = chain?.sourceId ?? null;
  const linkTargets = useMemo(
    () => (chainSourceId === null ? null : chainTargets(chainSourceId, phases, dependencies)),
    [chainSourceId, phases, dependencies],
  );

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

  function openTask(task: TaskDTO, cardId?: number) {
    setSheetCard(cardId === undefined ? null : { taskId: task.id, cardId });
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (personal) void navigate({ to: "/board", search: (prev) => ({ ...prev, task: task.id }) });
    else void navigate({ to: "/projects/$projectId/tasks/$taskId", params: { projectId: String(projectId), taskId: String(task.id) } });
  }

  function closeTask() {
    const taskId = sheetTaskId;
    const closed = personal
      ? navigate({ to: "/board", search: ({ task: _task, ...rest }) => rest })
      : navigate({ to: "/projects/$projectId", params: { projectId: String(projectId) } });
    void closed.then(() =>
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

  /** A shared sub-task's status belongs to the card it is shown under. */
  const scope = (task: TaskDTO, cardId: number | undefined): { forCardId?: number } =>
    cardId !== undefined && isCardScoped(task) ? { forCardId: cardId } : {};

  function patch(task: TaskDTO, input: TaskUpdateInput, message: string | null) {
    updateTask.mutate(
      { id: task.id, input },
      {
        onSuccess: (result) => {
          if (message || result.phaseChanges.length > 0 || result.exceedsProjectEnd || result.projectStartChange) writeToast(message ?? "Saved", result);
        },
        onError: fail,
      },
    );
  }

  const api: CanvasApi = {
    canEdit,
    personal,
    hiddenCount: (phaseId) => shown.hidden.get(phaseId) ?? 0,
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
    chain,
    chainTargets: linkTargets,
    startChain: (phaseId, pointer) => {
      setChain({ sourceId: phaseId, overId: null });
      setChainRun({ key: Date.now(), sourceId: phaseId, start: pointer });
    },
    scroller: () => scrollRef.current,
    // The To-do gate is the server's: a blocked phase's task comes back as a 409, shown as a toast.
    tick: (task, cardId) => {
      const current = statusFor(task, cardId);
      patch(task, { status: toggledStatus(current), ...scope(task, cardId) }, null);
    },
    setStatus: (task, status, cardId) => {
      if (status !== statusFor(task, cardId)) patch(task, { status, ...scope(task, cardId) }, null);
    },
    sheetCardId: sheetCard && sheetCard.taskId === sheetTaskId ? sheetCard.cardId : null,
    moveTask: (task, phaseId, index) => {
      // `index` counts the tasks on screen; with filters on, translate it to the full order.
      const siblings = (groups.get(phaseId) ?? []).filter((t) => t.id !== task.id);
      const visibleSiblings = (shown.visible.get(phaseId) ?? []).filter((t) => t.id !== task.id);
      const at = toFullIndex(siblings, visibleSiblings, index);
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
      else if (quadrant === "do") patch(task, { quadrant }, `Pinned “${task.title}”`);
      else patch(task, { quadrant }, `“${task.title}” is now ${QUADRANT_LABELS[quadrant]}`);
    },
    openTask,
    // Confirmed first: the row (and focus with it) goes away, so the Undo toast may be a long
    // Tab away for keyboard users.
    duplicateTask: (task) =>
      duplicateTask.mutate(task.id, {
        onSuccess: (result) => writeToast(`Duplicated “${task.title}”`, result),
        onError: fail,
      }),
    linkedDuplicateTask: setLinking,
    unlinkTask: (task) => {
      if (!window.confirm(`Unlink “${task.title}”? This card gets its own copies of the sub-tasks; the other cards keep theirs.`)) return;
      unlink.mutate(task.id, {
        onSuccess: (result) => writeToast(`Unlinked “${task.title}”`, result),
        onError: fail,
      });
    },
    moveToBoard: setBoarding,
    moveToRoadmap: setRoadmapping,
    deleteTask: (task, opts) => {
      if (!opts?.confirmed && !window.confirm(`Delete “${task.title}”? You can undo this from the notification.`)) return;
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
        onError: (error) => {
          opts?.onFailed?.();
          fail(error);
        },
      });
    },
    // A task past its phase's end moves that end (§2.4): confirm first if that shifts others.
    createTask: (input) =>
      shift.request({
        kind: "taskCreate",
        title: `Add “${input.title}” to ${phaseName(input.phaseId)}?`,
        // A sub-task shares its parent's dates, so it never shifts anything.
        preview:
          input.startDate === undefined || input.dueDate === undefined
            ? async () => ({ phaseChanges: [], taskChanges: [], exceedsProjectEnd: false })
            : placementPreview({ taskId: null, phaseId: input.phaseId, startDate: input.startDate, dueDate: input.dueDate }),
        apply: () => createTask.mutateAsync(input),
        onApplied: (result) => {
          if (result.phaseChanges.length > 0 || result.exceedsProjectEnd || result.projectStartChange) writeToast(`Added “${result.task.title}”`, result);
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
    addDependency: (phase, predecessor) =>
      shift
        .request({
          kind: "dependency",
          title: `Make “${phase.name}” depend on “${predecessor.name}”?`,
          preview: async () => previewDependencyAdd(phase.id, predecessor.id, phases, tasks, dependencies, defaultCalendar),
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

  if (!list) {
    return isLoading ? <p className="p-6 text-zinc-400">Loading phases…</p> : <div className="p-6"><ErrorText error={error} /></div>;
  }

  // A dragged chain hangs from the phase's handle and snaps to a header's title row, on the side
  // facing the handle.
  const phaseTargeting: ChainTargeting = {
    anchor: () => (chainRun ? centreOf(`[data-chain-handle="${chainRun.sourceId}"]`) : null),
    targetAt: (p) => idUnder(p, "data-phase-col"),
    snapPoint: (id, from) => {
      const header = document.querySelector(`[data-phase-col="${id}"] header`);
      if (!header) return null;
      const r = header.getBoundingClientRect();
      return { x: r.left + r.width / 2 >= from.x ? r.left : r.right, y: r.top + 22 };
    },
    canLink: (id) => linkTargets?.get(id) === null,
    scroller: () => scrollRef.current,
  };

  // Columns sit far enough apart to show the chain between neighbours. Links that skip columns
  // are routed over them, which needs a little room above.
  const orderOf = new Map(phases.map((p, i) => [p.id, i]));
  const skipsColumns = dependencies.some((d) => orderOf.get(d.targetPhaseId) !== (orderOf.get(d.sourcePhaseId) ?? -2) + 1);

  const phaseDrop = drag?.kind === "phase" && drop?.kind === "phase" ? drop.index : null;
  const others = drag?.kind === "phase" ? phases.filter((p) => p.id !== drag.phaseId) : phases;

  return (
    <CanvasContext.Provider value={api}>
      <div className="relative h-full min-h-0">
      <div
        inert={sheetTaskId !== null}
        className={`relative flex h-full min-h-0 flex-col transition-[opacity,filter] duration-300 motion-reduce:transition-none ${
          sheetTaskId !== null ? "opacity-50 saturate-50" : ""
        }`}
      >
        <div className="shrink-0 space-y-3 px-6 pt-4 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <KanbanFilters value={filters} onChange={onFiltersChange} members={personal ? undefined : owners} />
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
          {!personal && (
            <PhaseRuler
              phases={phases}
              projectStart={project.startDate}
              projectEnd={project.predictedEndDate}
              onSelect={focusPhase}
            />
          )}
        </div>

        <div
          ref={(el) => {
            scrollRef.current = el;
            setScroller(el);
          }}
          className={`relative flex min-h-0 flex-1 items-start gap-9 overflow-x-auto px-6 pb-28 ${skipsColumns ? "pt-8" : ""}`}
        >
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
                tasks={shown.visible.get(phase.id) ?? []}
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
          <ChainLinks container={scroller} />
          <CardChains container={scroller} />
        </div>
        <QuadrantDock tasks={tasks} />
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

      {chainRun && (
        <ChainDrag
          key={chainRun.key}
          sourceId={chainRun.sourceId}
          targeting={phaseTargeting}
          start={chainRun.start}
          onOver={(overId) => setChain((ch) => (ch && ch.overId !== overId ? { ...ch, overId } : ch))}
          onDrop={(targetId) => {
            setChain(null);
            const source = phases.find((p) => p.id === chainRun.sourceId);
            const target = phases.find((p) => p.id === targetId);
            return source && target ? api.addDependency(target, source) : Promise.resolve("cancelled");
          }}
          onDone={() => {
            setChain(null);
            setChainRun(null);
          }}
        />
      )}
      {shift.dialog}
      <DelegateDialog
        task={delegating}
        onClose={() => setDelegating(null)}
        onConfirm={(task, ownerId) => {
          setDelegating(null);
          patch(task, { quadrant: "delegate", ownerId }, `Delegated “${task.title}” to ${names.get(ownerId) ?? "them"}`);
        }}
      />
      <DeletePhaseDialog
        phase={deleting}
        taskCount={deleting ? tasks.filter((t) => t.phaseId === deleting.id).length : 0}
        onClose={() => setDeleting(null)}
        onDelete={(phase, moveTasksTo) =>
          deletePhase
            .mutateAsync({ id: phase.id, moveTasksTo })
            .then((result) => writeToast(`Deleted phase ${phase.name}`, result))
        }
      />
      <LinkedDuplicateDialog
        task={linking}
        phases={phases}
        onClose={() => setLinking(null)}
        onConfirm={(task, phaseId) => {
          setLinking(null);
          linkedDuplicate.mutate(
            { id: task.id, phaseId },
            { onSuccess: (result) => writeToast(`Linked duplicate of “${task.title}” created`, result), onError: fail },
          );
        }}
      />
      <MoveToRoadmapDialog task={roadmapping} onClose={() => setRoadmapping(null)} onMoved={() => sheetTaskId === roadmapping?.id && closeTask()} />
      {boarding && (
        <MoveToBoardDialog
          task={boarding}
          ownerName={api.ownerName(boarding.ownerId)}
          isOwner={boarding.ownerId === me.id}
          subtaskCount={tasks.filter((t) => t.parentId === boarding.subtaskHolderId).length}
          open
          onOpenChange={(o) => !o && setBoarding(null)}
          onMoved={() => sheetTaskId === boarding.id && closeTask()}
        />
      )}
    </CanvasContext.Provider>
  );
}
