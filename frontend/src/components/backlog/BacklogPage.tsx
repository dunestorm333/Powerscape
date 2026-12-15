import { useNavigate, useSearch } from "@tanstack/react-router";
import { TASK_PRIORITY_LABEL, viewFilterKey, type BacklogTaskCreateInput, type PhaseDTO, type TaskDTO, type TaskStatus, type PhaseDependencyDTO } from "@powerscape/shared";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useMemo, useRef, useState, type DragEvent, type FormEvent, type ReactNode, useEffect } from "react";
import type { ShiftOutcome } from "../../hooks/usePhaseShift";
import { moveSubtaskInList, subtaskPosition, subtasksByParent, type OwnerOption } from "../../lib/phaseCanvas";
import { splitHidden, toFullIndex } from "../../lib/kanbanFilters";
import { useViewFilters } from "../../queries/useViewFilters";
import { readSheetWidth, sheetInsetStyle, useSheetInset, writeSheetWidth } from "../../lib/sheetWidth";
import { browserStorage } from "../../lib/expandedProjects";
import { useMe } from "../../queries/useAuth";
import { useMoveToBoard, useMoveToTeamBoard } from "../../queries/usePersonalBoard";
import { backlogKey, invalidateBacklog, useBacklog, useBacklogToast, useCreateBacklogTask, useMoveToBacklog, useReorderBacklog } from "../../queries/useBacklog";
import { useUsers } from "../../queries/useTeam";
import { useUiStore } from "../../stores/uiStore";
import { endpoints } from "../../api/endpoints";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useFollowWorkspace, useHasNoWorkspace } from "../../queries/useWorkspaces";
import { KanbanFilters } from "../board/KanbanFilters";
import { MoveToRoadmapDialog } from "../board/MoveToRoadmapDialog";
import { CanvasContext, sheetSearch, type CanvasApi, type DragItem, type FlyoutControl } from "../projects/canvasContext";
import { DelegateDialog } from "../projects/PhaseDialogs";
import { LinkSubtasksDialog } from "../projects/LinkSubtasksDialog";
import { NestTaskDialog } from "../projects/NestTaskDialog";
import { canNestInto, isMirrored } from "../../lib/nestTask";
import { unlinkedMessage } from "../../lib/linkSubtasks";
import { TaskDock } from "../projects/TaskDock";
import { SHEET_STACK, SHEET_STACK_CELL, TaskSheet } from "../projects/TaskSheet";
import { TaskRow } from "../projects/TaskRow";
import { Button, ErrorText, PILL_GROUP } from "../shared/ui";
import { ESC_LOCAL } from "../shared/Menu";
import { AddTaskButton } from "../projects/TaskForm";
import { crossFade, pageIn } from "../../lib/animations";
import { NoWorkspaceState } from "../workspaces/NoWorkspaceState";
import { confirmBlockedMove } from "../../lib/blockers";
import { errorMessage } from "../../api/client";

const NO_PHASE: PhaseDTO = {
  id: 0,
  projectId: 0,
  name: "Backlog",
  description: "",
  orderIndex: 0,
  startDate: null,
  endDate: null,
  unblockedAt: null,
  progress: { done: 0, total: 0, percent: null },
  isBlocked: false,
  waitingOn: [],
  waitingOnIds: [],
  waitingOnIndirectIds: [],
  escalation: "on_track",
  createdAt: "",
  updatedAt: "",
};

/** The workspace's backlog at /backlog: an unscheduled grid of everyone's backlog tasks. */
export function BacklogPage() {
  if (useHasNoWorkspace()) return <NoWorkspaceState page="backlog" />;
  return <Backlog />;
}

/**
 * A backlog task in the sidebar's Pinned fly-in: the backlog's task panel and its dialogs, without
 * the grid, following `flyout` instead of the URL.
 */
export function BacklogTaskFlyout({ flyout }: { flyout: FlyoutControl }) {
  return <Backlog flyout={flyout} />;
}

function Backlog({ flyout }: { flyout?: FlyoutControl }) {
  const { task: searchTask } = useSearch({ strict: false }) as { task?: number };
  const task = flyout ? flyout.taskId : searchTask;
  const navigate = useNavigate();
  const { data, isLoading, error } = useBacklog();
  const { data: users = [] } = useUsers();
  const me = useMe();
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  const backlogToast = useBacklogToast();
  const createTask = useCreateBacklogTask();
  const reorder = useReorderBacklog();
  // The view's own filters, remembered for the user: the search bar never touches them.
  const [filters, setFilters] = useViewFilters(me.currentWorkspaceId === null ? null : viewFilterKey.backlog(me.currentWorkspaceId), "kanban");
  const [sheetWidth, setSheetWidth] = useState(() => readSheetWidth(browserStorage()));
  const [collapsedSubtasks, setCollapsedSubtasks] = useState<ReadonlySet<number>>(new Set());
  const [descriptionsOpen, setDescriptionsOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  function closeAdding() {
    setAdding(false);
    requestAnimationFrame(() => addButton.current?.focus());
  }
  // The `n` shortcut opens the backlog's new-task dialog.
  const newTaskRequest = useUiStore((s) => s.newTaskRequest);
  const requestNewTask = useUiStore((s) => s.requestNewTask);
  useEffect(() => {
    // The fly-in has no grid to add to: the backlog page (if open behind it) takes the request.
    if (flyout || newTaskRequest?.target !== "backlog") return;
    requestNewTask(null);
    setAdding(true);
  }, [flyout, newTaskRequest, requestNewTask]);
  const [delegating, setDelegating] = useState<TaskDTO | null>(null);
  const [linking, setLinking] = useState<TaskDTO | null>(null);
  const moveToMine = useMoveToBoard();
  const moveToBacklogTask = useMoveToBacklog();
  const moveToTeam = useMoveToTeamBoard();
  const [roadmapping, setRoadmapping] = useState<TaskDTO | null>(null);
  // Any drag on the grid: a task being reordered, or a tag/member chip from the filter bar.
  const [drag, setDrag] = useState<DragItem | null>(null);
  const dragging = drag?.kind === "task" ? drag.taskId : null;
  // A sub-task dragged out of its card onto the grid becomes a backlog task there (not a mirrored one).
  const lifting = drag?.kind === "subtask" && !isMirrored({ parentId: drag.parentId }, data?.tasks ?? []) ? drag.taskId : null;
  const [parenting, setParenting] = useState<TaskDTO | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);

  const tasks = useMemo(() => data?.tasks ?? [], [data]);
  const phase: PhaseDTO = data ? { ...NO_PHASE, ...data.phase, startDate: null, endDate: null } : NO_PHASE;
  const owners: OwnerOption[] = useMemo(
    () => users.filter((u) => u.isActive).map((u) => ({ id: u.id, name: u.displayName })).sort((a, b) => a.name.localeCompare(b.name)),
    [users],
  );
  const names = useMemo(() => new Map(users.map((u) => [u.id, u.displayName])), [users]);
  const top = useMemo(() => tasks.filter((t) => t.parentId === null), [tasks]);
  const parentIds = useMemo(() => [...new Set(tasks.filter((t) => t.parentId !== null).map((t) => t.parentId!))], [tasks]);
  const subtasks = useMemo(() => subtasksByParent(tasks), [tasks]);
  // Cards keep the backlog's order: priority is shown on each card, never used to sort them.
  const shown = useMemo(() => splitHidden(top, filters, subtasks).visible, [top, filters, subtasks]);
  const selected = task === undefined ? undefined : tasks.find((t) => t.id === task);
  // A link to a backlog task that isn't in this workspace's backlog: look the task up, and when it
  // lives in another of the user's workspaces, switch there (the backlog then shows it).
  // Not from the fly-in, which only opens tasks of the current workspace and never switches.
  const missing = !flyout && task !== undefined && data !== undefined && selected === undefined ? task : null;
  const { data: missingTask } = useQuery({
    queryKey: ["tasks", "lookup", missing],
    queryFn: () => endpoints.task(missing!),
    enabled: missing !== null,
    retry: false,
  });
  useFollowWorkspace(missing !== null && missingTask?.isBacklog ? missingTask.workspaceId : null);
  const selectedTaskId = selected?.id ?? null;
  // How much of the grid the docked panel lies over (0 when closed or full screen). The grid keeps its
  // width, so its columns never re-flow as the panel opens; this only adds the scroll room and scroll
  // padding that keep cards reachable from under the panel.
  const sheetInset = useSheetInset(!flyout && selected !== undefined, sheetWidth);

  // The sheet lies over the grid's right side. Bring the selected row into view left of it (the
  // grid's scroll padding there is the panel's width) when it is under the panel or out of sight.
  useEffect(() => {
    if (selectedTaskId === null) return;
    const frame = requestAnimationFrame(() => {
      gridRef.current
        ?.querySelector<HTMLElement>(`[data-task-row="${selectedTaskId}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedTaskId]);

  const ownerName = (id: number | null) => (id === null ? "Unassigned" : names.get(id) ?? "Unknown");
  const patch = (target: TaskDTO, input: Record<string, unknown>, message?: string) =>
    endpoints
      .updateTask(target.id, input)
      .then((result) => {
        if (message) backlogToast(message, result.batchId);
        return result;
      })
      .catch((err) => {
        toast({ message: errorMessage(err), tone: "error" });
        throw err;
      })
      .finally(() => void invalidateBacklog(qc));
  const remove = (target: TaskDTO, message: string) =>
    endpoints
      .deleteTask(target.id)
      .then((result) => backlogToast(message, result.batchId))
      .catch((err) => toast({ message: errorMessage(err), tone: "error" }))
      .finally(() => void invalidateBacklog(qc));

  const api: CanvasApi = {
    canEdit: true,
    // Every member edits the backlog, so all may comment; it has no phases to link.
    canComment: true,
    canLinkPhases: false,
    personal: false,
    teamBoard: false,
    backlog: true,
    // No single project: the cards come from many projects, so their headers stay neutral.
    projectColor: null,
    layout: "columns",
    phases: [phase],
    tasks,
    dependencies: [] as PhaseDependencyDTO[],
    owners,
    defaultOwnerId: me.id,
    ownerName,
    hiddenCount: () => 0,
    drag,
    setDrag,
    drop: null,
    setDrop: () => {},
    endDrag: () => setDrag(null),
    findTask: (id) => tasks.find((t) => t.id === id),
    selectedTaskId,
    // Starting or finishing a task that still waits on a blocker asks first.
    tick: (target) => {
      const status = target.status === "done" ? "todo" : "done";
      if (confirmBlockedMove(target, status)) void patch(target, { status });
    },
    setStatus: (target, status: TaskStatus) => {
      if (status !== target.status && confirmBlockedMove(target, status)) void patch(target, { status });
    },
    renameTask: (target, title) => {
      if (title === target.title) return;
      // Shown straight away, as on a project's board; the refetch after the write settles it (or
      // puts the old title back on an error).
      const previous = qc.getQueryData<{ tasks: TaskDTO[] }>(backlogKey);
      if (previous) qc.setQueryData(backlogKey, { ...previous, tasks: previous.tasks.map((t) => (t.id === target.id ? { ...t, title } : t)) });
      void patch(target, { title }, `Renamed “${target.title}” to “${title}”`).catch(() => {});
    },
    setPriority: (target, priority) => {
      if (target.parentId !== null || priority === target.priority) return;
      void patch(target, { priority }, priority ? `Set “${target.title}” to ${TASK_PRIORITY_LABEL[priority]} priority` : `Cleared the priority of “${target.title}”`);
    },
    moveSubtask: (target, index) => {
      if (target.parentId === null || subtaskPosition(tasks, target).index === index) return;
      // Shown straight away; the refetch after the write settles it (or puts it back on an error).
      const previous = qc.getQueryData<{ tasks: TaskDTO[] }>(backlogKey);
      if (previous) qc.setQueryData(backlogKey, moveSubtaskInList(previous, target.id, index));
      void patch(target, { orderIndex: index }).catch(() => {});
    },
    moveTask: () => {},
    cardPosition: (target) => ({ index: shown.findIndex((t) => t.id === target.id), count: shown.length }),
    setPinned: (target, pinned) => {
      void patch(
        target,
        pinned ? { isPinned: true, ownerId: me.id } : { isPinned: false },
        pinned ? `Pinned “${target.title}”` : `Unpinned “${target.title}”`,
      );
    },
    delegate: setDelegating,
    // Moves run straight away: the toast that follows offers Undo, so there is nothing to confirm.
    moveToBacklog: (target) => moveToBacklogTask.mutate({ id: target.id }, { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) }),
    archive: (target, opts) => {
      endpoints
        .archiveTask(target.id)
        .then((r) => {
          backlogToast(`Archived “${target.title}”`, r.batchId);
          opts?.onArchived?.();
        })
        .catch((err) => toast({ message: errorMessage(err), tone: "error" }))
        .finally(() => void invalidateBacklog(qc));
    },
    eliminate: (target, opts) => {
      if (opts?.confirm !== false && !window.confirm(`Eliminate “${target.title}”? You can undo this afterwards.`)) return;
      void remove(target, `Eliminated “${target.title}”`).then(() => opts?.onDeleted?.());
    },
    moveToBoard: (target) => moveToMine.mutate({ id: target.id }, { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) }),
    moveToTeamBoard: (target) => moveToTeam.mutate({ id: target.id }),
    moveToRoadmap: setRoadmapping,
    duplicateTask: (target) => {
      endpoints.duplicateTask(target.id).then((r) => backlogToast(`Duplicated “${target.title}”`, r.batchId)).catch((err) => toast({ message: errorMessage(err), tone: "error" })).finally(() => void invalidateBacklog(qc));
    },
    promoteTask: (target, place) => {
      endpoints
        .promoteTask(target.id, place ? { orderIndex: place.index } : undefined)
        .then((r) => backlogToast(`“${target.title}” promoted to a task`, r.batchId))
        .catch((err) => toast({ message: errorMessage(err), tone: "error" }))
        .finally(() => void invalidateBacklog(qc));
    },
    nestTask: (target, parent, index) => {
      if (!canNestInto(target, parent, tasks)) return;
      endpoints
        .nestTask(target.id, { parentId: parent.id, orderIndex: index })
        .then((r) => backlogToast(`“${target.title}” is now a sub-task of “${parent.title}”`, r.batchId))
        .catch((err) => toast({ message: errorMessage(err), tone: "error" }))
        .finally(() => void invalidateBacklog(qc));
    },
    pickParent: setParenting,
    linkSubtasks: setLinking,
    unlinkSubtasks: (target) => {
      endpoints
        .unlinkSubtasks(target.id)
        .then((r) => backlogToast(unlinkedMessage(target, r.partners), r.batchId))
        .catch((err) => toast({ message: errorMessage(err), tone: "error" }))
        .finally(() => void invalidateBacklog(qc));
    },
    collapsedSubtasks,
    toggleSubtasks: (id) =>
      setCollapsedSubtasks((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    descriptionsOpen,
    // Opening shows every description and unfolds every sub-task list; closing folds them all.
    toggleDescriptions: () => {
      const open = !descriptionsOpen;
      setDescriptionsOpen(open);
      setCollapsedSubtasks(open ? new Set() : new Set(parentIds));
    },
    assign: (target, what, id) => {
      if (what === "member") {
        if (id !== target.ownerId) void patch(target, { ownerId: id }, `Assigned “${target.title}” to ${ownerName(id)}`);
      } else if (!target.tagIds.includes(id)) {
        endpoints.setTaskTags(target.id, [...target.tagIds, id]).then((r) => r.batchId && backlogToast("Tags updated", r.batchId)).catch((err) => toast({ message: errorMessage(err), tone: "error" })).finally(() => void invalidateBacklog(qc));
      }
    },
    removeTag: (target, tagId) => {
      endpoints.setTaskTags(target.id, target.tagIds.filter((t) => t !== tagId)).then((r) => r.batchId && backlogToast("Tags updated", r.batchId)).catch((err) => toast({ message: errorMessage(err), tone: "error" })).finally(() => void invalidateBacklog(qc));
    },
    openTask: (target, at) => {
      if (flyout) {
        flyout.show(target.id);
        return;
      }
      // Jump again even when the sheet is already open at this part (the URL won't change).
      if (at !== undefined) useUiStore.getState().bumpSheetJump();
      // Keep the grid visible: the sheet follows ?task= on this page, and ?comment= or ?section=
      // jumps it to a comment or the description.
      void navigate({ to: "/backlog", search: (prev) => ({ ...prev, task: target.id, ...sheetSearch(at) }) });
    },
    deleteTask: (target, opts) => {
      if (!opts?.confirmed && !window.confirm(`Delete “${target.title}”? You can undo this afterwards.`)) return;
      void remove(target, `Deleted “${target.title}”`).then(() => opts?.onDeleted?.());
    },
    createTask: async (input) => {
      await endpoints.createTask(data?.projectId ?? 0, input);
      await invalidateBacklog(qc);
      return "applied" as ShiftOutcome;
    },
    renamePhase: () => {},
    openSchedule: () => {},
    filters,
    placePhase: () => {},
    deletePhase: () => {},
    archivePhase: () => {},
    openInProject: () => {},
    linkPhase: () => {},
    unlinkPhase: () => {},
    addDependency: async () => "cancelled" as ShiftOutcome,
    removeDependency: () => {},
    focusPhase: () => {},
    chain: null,
    startChain: () => {},
    chainTargets: null,
    scroller: () => listRef.current,
  };

  const backlogDialogs = (
    <>
      <DelegateDialog
        task={delegating}
        onClose={() => setDelegating(null)}
        onConfirm={(target, ownerId) => {
          setDelegating(null);
          void patch(target, { ownerId }, `Delegated “${target.title}” to ${ownerName(ownerId)}`);
        }}
      />
      <NestTaskDialog task={parenting} tasks={tasks} onClose={() => setParenting(null)} onPick={(target, parent) => api.nestTask(target, parent)} />
      <LinkSubtasksDialog
        task={linking}
        onClose={() => setLinking(null)}
        onLinked={(target, partner, r) => {
          backlogToast(`Linked sub-tasks of “${target.title}” and “${partner.title}”`, r.batchId);
          void invalidateBacklog(qc);
        }}
      />
      <MoveToRoadmapDialog task={roadmapping} onClose={() => setRoadmapping(null)} onMoved={() => setRoadmapping(null)} />
    </>
  );

  if (flyout) {
    return (
      <CanvasContext.Provider value={api}>
        {data ? (
          <TaskSheet
            taskId={flyout.taskId}
            width={sheetWidth}
            onWidthChange={setSheetWidth}
            task={selected}
            projectOwnerId={me.id}
            onClose={flyout.close}
            onSave={(target, changes) => patch(target, changes as Record<string, unknown>, `Saved “${target.title}”`)}
            flyout={flyout}
          />
        ) : isLoading ? (
          <p className="p-3 text-zinc-400"><span data-bg-label>Loading…</span></p>
        ) : (
          <div className="p-3">
            <ErrorText error={error} />
          </div>
        )}
        {backlogDialogs}
      </CanvasContext.Provider>
    );
  }

  /** Where a dragged card lands in the wrapping grid, from the pointer against each card's centre. */
  function dropIndex(e: DragEvent): number {
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>(":scope > [data-task-row]") ?? [])].filter(
      (el) => Number(el.dataset.taskRow) !== dragging,
    );
    for (let i = 0; i < items.length; i++) {
      const r = items[i]!.getBoundingClientRect();
      const before = e.clientY < r.top || (e.clientY <= r.bottom && e.clientX < r.left + r.width / 2);
      if (before) return i;
    }
    return items.length;
  }

  function onDrop(e: DragEvent) {
    if (lifting !== null) {
      e.preventDefault();
      const moving = tasks.find((t) => t.id === lifting);
      setDrag(null);
      // The slot among the visible cards, translated to the full order the server keeps.
      const at = toFullIndex(top.map((t) => ({ id: t.id })), shown.map((t) => ({ id: t.id })), dropIndex(e));
      if (moving) api.promoteTask(moving, { phaseId: phase.id, index: at });
      return;
    }
    if (dragging === null) return;
    e.preventDefault();
    // Reorder among every top-level task (the server needs the full order), even when filters
    // hide some cards: translate the slot in the visible grid to its place in the full list.
    const full = top.map((t) => t.id).filter((id) => id !== dragging);
    const visibleCards = shown.filter((t) => t.id !== dragging);
    const at = toFullIndex(
      full.map((id) => ({ id })),
      visibleCards.map((t) => ({ id: t.id })),
      dropIndex(e),
    );
    full.splice(Math.min(at, full.length), 0, dragging);
    setDrag(null);
    reorder.mutate(full);
  }

  return (
    <CanvasContext.Provider value={api}>
      <div className="flex h-full min-h-0 flex-col">
        <h1 className="sr-only">Backlog</h1>
        {/* The filter row stays above the scrolling grid so it is anchored to the top of the view
            while tasks scroll (the header rule in AGENTS.md). The filters get priority for the width;
            the view's CTA sits at the right as the pill's filled item, like the canvas actions pill. */}
        <div data-page-card className="relative mt-2 mr-2 shrink-0 rounded-xl border border-(--island-border) bg-zinc-950 px-4 pt-3 pb-3">
          <div className="flex items-start gap-3">
            <KanbanFilters value={filters} onChange={setFilters} members={owners} />
            <div className="flex h-[34px] shrink-0 items-center">
              {/* The same round "+" as a phase column's header. */}
              <div className={`flex ${PILL_GROUP}`}>
                <AddTaskButton
                  open={adding}
                  onToggle={() => (adding ? closeAdding() : setAdding(true))}
                  label="Add task to the backlog"
                  controls="add-backlog-task"
                  buttonRef={addButton}
                />
              </div>
            </div>
          </div>
        </div>
        {/* The grid floats in its own island like the roadmap's timeline: an 8px gap clear of the filter
            card and the window's edges, frosted over the background (index.css). The task panel lies
            over the grid's right side inside it, as on the phase canvas: the grid keeps its width, so
            its columns don't re-flow when a task is opened. */}
        <div
          data-page-island
          className={`${SHEET_STACK} relative mt-2 mr-2 mb-2 min-h-0 flex-1 rounded-xl border border-(--island-border) bg-zinc-950`}
        >
          <div
            data-canvas-frame
            className={`${SHEET_STACK_CELL} relative isolate flex h-full min-h-0 min-w-0 flex-col`}
            style={sheetInsetStyle(sheetInset)}
          >
            {/* h-scroll: the wrapping grid can still run sideways on very narrow windows (a 280 px
                minimum column), where it gets the same grabbable bar as the other scrollers. With the
                task panel open it also scrolls sideways by the panel's width (the out-of-flow strip
                past its right edge), so the cards under the panel can be brought clear of it. */}
            <div
              ref={gridRef}
              className="h-scroll relative min-h-0 flex-1 overflow-y-auto rounded-[inherit] p-4 pb-28"
              style={sheetInset ? { scrollPaddingRight: sheetInset } : undefined}
            >
              {sheetInset > 0 && (
                <div aria-hidden data-sheet-clearance className="pointer-events-none absolute top-0 left-full h-px" style={{ width: sheetInset }} />
              )}
              {error ? (
                <ErrorText error={error} />
              ) : isLoading ? (
                <p className="text-zinc-400">Loading…</p>
              ) : shown.length === 0 && !adding ? (
                <p className="px-4 py-8 text-center text-sm text-zinc-500">The backlog is empty.</p>
              ) : (
                <ul
                  ref={listRef}
                  aria-label="Backlog tasks"
                  onDragOver={(e) => {
                    if (dragging !== null || lifting !== null) e.preventDefault();
                  }}
                  onDrop={onDrop}
                  className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-6"
                >
                  {shown.map((t, i) => (
                    <TaskRow key={t.id} task={t} index={i} count={shown.length} blocked={false} subtasks={subtasks} />
                  ))}
                  {/* New tasks join the end of the backlog, so the form takes that cell: where the card will appear. */}
                  <AnimatePresence initial={false}>
                    {adding && (
                      <NewBacklogTaskCell key="new-backlog-task">
                        <NewBacklogTaskForm owners={owners} onCancel={closeAdding} onCreate={(input) => createTask.mutateAsync(input).then(() => undefined)} />
                      </NewBacklogTaskCell>
                    )}
                  </AnimatePresence>
                </ul>
              )}
            </div>
            <TaskDock />
          </div>
          <AnimatePresence>
            {selected && (
              <TaskSheet
                key="backlog-task-sheet"
                taskId={selected.id}
                width={sheetWidth}
                onWidthChange={(width) => {
                  setSheetWidth(width);
                  writeSheetWidth(browserStorage(), width);
                }}
                task={selected}
                projectOwnerId={me.id}
                onClose={() => void navigate({ to: "/backlog", search: (prev) => ({ ...prev, task: undefined, comment: undefined, section: undefined }) })}
                onSave={(target, changes) => patch(target, changes as Record<string, unknown>, `Saved “${target.title}”`)}
              />
            )}
          </AnimatePresence>
        </div>
        {backlogDialogs}
      </div>
    </CanvasContext.Provider>
  );
}

/**
 * The grid cell the new-task form sits in: the last one, where the new card will land. It pops in
 * (a plain fade with reduced motion) and scrolls into view, since the end of a long backlog can be
 * far below.
 */
function NewBacklogTaskCell({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion() ?? false;
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }, [reduced]);
  const hidden = reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 };
  const shown = reduced ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 };
  return (
    <motion.li ref={ref} data-new-task-cell initial={hidden} animate={shown} exit={hidden} transition={reduced ? crossFade : pageIn}>
      {children}
    </motion.li>
  );
}

/** The new-task form, in the grid cell the new card will take while the view's CTA is open. */
function NewBacklogTaskForm({ owners, onCreate, onCancel }: { owners: OwnerOption[]; onCreate: (input: BacklogTaskCreateInput) => Promise<void>; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  const [ownerId, setOwnerId] = useState<number | "">("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      await onCreate({ title: title.trim(), ownerId: ownerId === "" ? null : ownerId });
      setTitle("");
      setOwnerId("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      id="add-backlog-task"
      aria-label="New backlog task"
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
      }}
      {...ESC_LOCAL}
      className="space-y-2 rounded-lg border-2 border-dashed border-zinc-700 bg-zinc-900 p-2"
    >
      <input
        autoFocus
        className="input w-full py-1.5"
        placeholder="Task title"
        aria-label="Task title"
        maxLength={300}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <select className="input w-full py-1.5" aria-label="Owner" value={ownerId} onChange={(e) => setOwnerId(e.target.value === "" ? "" : Number(e.target.value))}>
        <option value="">Unassigned</option>
        {owners.map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </select>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!title.trim() || busy}>{busy ? "Adding…" : "Add"}</Button>
      </div>
    </form>
  );
}
