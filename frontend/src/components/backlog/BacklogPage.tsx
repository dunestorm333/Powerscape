import { useNavigate, useSearch } from "@tanstack/react-router";
import type { BacklogTaskCreateInput, PhaseDTO, TaskDTO, TaskStatus, PhaseDependencyDTO } from "@powerscape/shared";
import { Plus } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { useMemo, useRef, useState, type DragEvent, type FormEvent, useEffect } from "react";
import type { ShiftOutcome } from "../../hooks/usePhaseShift";
import { cardsOf, moveSubtaskInList, subtaskPosition, subtasksByParent, type Card, type OwnerOption } from "../../lib/phaseCanvas";
import { splitHidden, toFullIndex, type KanbanFilterState, initialFilters } from "../../lib/kanbanFilters";
import { readSheetWidth, writeSheetWidth } from "../../lib/sheetWidth";
import { browserStorage } from "../../lib/expandedProjects";
import { useMe } from "../../queries/useAuth";
import { backlogKey, invalidateBacklog, useBacklog, useBacklogToast, useCreateBacklogTask, useReorderBacklog } from "../../queries/useBacklog";
import { useUsers } from "../../queries/useTeam";
import { useUiStore } from "../../stores/uiStore";
import { endpoints } from "../../api/endpoints";
import { useQueryClient } from "@tanstack/react-query";
import { KanbanFilters } from "../board/KanbanFilters";
import { MoveToBacklogDialog } from "../board/MoveToBacklogDialog";
import { MoveToBoardDialog } from "../board/MoveToBoardButton";
import { MoveToRoadmapDialog } from "../board/MoveToRoadmapDialog";
import { CanvasContext, type CanvasApi, type DragItem } from "../projects/canvasContext";
import { DelegateDialog } from "../projects/PhaseDialogs";
import { TaskDock } from "../projects/TaskDock";
import { TaskSheet } from "../projects/TaskSheet";
import { TaskRow } from "../projects/TaskRow";
import { Button, ErrorText, PILL_GROUP, PILL_ITEM } from "../shared/ui";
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
  isBehind: false,
  createdAt: "",
  updatedAt: "",
};

/** The workspace's shared backlog at /backlog: an unscheduled grid of everyone's backlog tasks. */
export function BacklogPage() {
  const { tag, task } = useSearch({ strict: false }) as { tag?: number; task?: number };
  const navigate = useNavigate();
  const { data, isLoading, error } = useBacklog();
  const { data: users = [] } = useUsers();
  const me = useMe();
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  const backlogToast = useBacklogToast();
  const createTask = useCreateBacklogTask();
  const reorder = useReorderBacklog();
  const [filters, setFilters] = useState<KanbanFilterState>(() => initialFilters(tag));
  const [seenTag, setSeenTag] = useState(tag);
  if (tag !== seenTag) {
    setSeenTag(tag);
    setFilters(initialFilters(tag));
  }
  const [sheetWidth, setSheetWidth] = useState(() => readSheetWidth(browserStorage()));
  const [collapsedSubtasks, setCollapsedSubtasks] = useState<ReadonlySet<number>>(new Set());
  const [descriptionsOpen, setDescriptionsOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [delegating, setDelegating] = useState<{ task: TaskDTO; linked: boolean } | null>(null);
  const [boarding, setBoarding] = useState<TaskDTO | null>(null);
  const [roadmapping, setRoadmapping] = useState<TaskDTO | null>(null);
  const [backlogging, setBacklogging] = useState<TaskDTO | null>(null);
  // Any drag on the grid: a task being reordered, or a tag/member chip from the filter bar.
  const [drag, setDrag] = useState<DragItem | null>(null);
  const dragging = drag?.kind === "task" ? drag.taskId : null;
  const listRef = useRef<HTMLUListElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const tasks = data?.tasks ?? [];
  const phase: PhaseDTO = data ? { ...NO_PHASE, ...data.phase, startDate: null, endDate: null } : NO_PHASE;
  const owners: OwnerOption[] = useMemo(
    () => users.filter((u) => u.isActive).map((u) => ({ id: u.id, name: u.displayName })).sort((a, b) => a.name.localeCompare(b.name)),
    [users],
  );
  const names = useMemo(() => new Map(users.map((u) => [u.id, u.displayName])), [users]);
  const top = useMemo(() => tasks.filter((t) => t.parentId === null), [tasks]);
  const parentIds = useMemo(() => [...new Set(tasks.filter((t) => t.parentId !== null).map((t) => t.parentId!))], [tasks]);
  const subtasks = useMemo(() => subtasksByParent(tasks), [tasks]);
  const cards = useMemo(() => cardsOf(top), [top]);
  const shown = useMemo(() => splitHidden(cards, filters, subtasks).visible, [cards, filters, subtasks]);
  const selected = task === undefined ? undefined : tasks.find((t) => t.id === task);
  const selectedTaskId = selected?.id ?? null;

  // The sheet narrows the grid beside it. Bring the selected row back into view if the reflow
  // moved it out of sight.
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
    personal: false,
    backlog: true,
    layout: "horizontal",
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
    tick: (target) => void patch(target, { status: target.status === "done" ? "todo" : "done" }),
    setStatus: (target, status: TaskStatus) => {
      if (status !== target.status) void patch(target, { status });
    },
    moveSubtask: (target, index) => {
      if (target.parentId === null || subtaskPosition(tasks, target).index === index) return;
      // Shown straight away; the refetch after the write settles it (or puts it back on an error).
      const previous = qc.getQueryData<{ tasks: TaskDTO[] }>(backlogKey);
      if (previous) qc.setQueryData(backlogKey, moveSubtaskInList(previous, target.id, index));
      void patch(target, { orderIndex: index }).catch(() => {});
    },
    moveTask: () => {},
    cardPosition: (target) => {
      const index = cards.findIndex((card) => card.tasks.some((t) => t.id === target.id));
      return { index, count: cards.length };
    },
    setPinned: (target, pinned, opts) => {
      const both = opts?.linked === true && target.linkedId !== null;
      void patch(
        target,
        {
          ...(pinned ? { isPinned: true, ownerId: me.id } : { isPinned: false }),
          ...(both ? { applyToLinked: true } : {}),
        },
        pinned ? `Pinned “${target.title}”${both ? " and its linked task" : ""}` : `Unpinned “${target.title}”${both ? " and its linked task" : ""}`,
      );
    },
    delegate: (target, opts) => setDelegating({ task: target, linked: opts?.linked === true && target.linkedId !== null }),
    moveToBacklog: setBacklogging,
    eliminate: (target, opts) => {
      if (!window.confirm(`Eliminate “${target.title}”? You can undo this afterwards.`)) return;
      void remove(target, `Eliminated “${target.title}”`).then(() => opts?.onDeleted?.());
    },
    moveToBoard: setBoarding,
    moveToRoadmap: setRoadmapping,
    duplicateTask: (target) => {
      endpoints.duplicateTask(target.id).then((r) => backlogToast(`Duplicated “${target.title}”`, r.batchId)).catch((err) => toast({ message: errorMessage(err), tone: "error" })).finally(() => void invalidateBacklog(qc));
    },
    promoteTask: (target) => {
      endpoints.promoteTask(target.id).then((r) => backlogToast(`“${target.title}” promoted to a task`, r.batchId)).catch((err) => toast({ message: errorMessage(err), tone: "error" })).finally(() => void invalidateBacklog(qc));
    },
    linkSubtasks: (target) => {
      endpoints.linkSubtasks(target.id).then((r) => backlogToast(`Linked sub-tasks created for “${target.title}”`, r.batchId)).catch((err) => toast({ message: errorMessage(err), tone: "error" })).finally(() => void invalidateBacklog(qc));
    },
    unlinkSubtasks: (target) => {
      endpoints.unlinkSubtasks(target.id).then((r) => backlogToast(`Unlinked sub-tasks of “${target.title}”`, r.batchId)).catch((err) => toast({ message: errorMessage(err), tone: "error" })).finally(() => void invalidateBacklog(qc));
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
    openTask: (target) => {
      // Keep the grid visible: the sheet follows ?task= on this page.
      void navigate({ to: "/backlog", search: (prev) => ({ ...prev, task: target.id }) });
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
    addDependency: async () => "cancelled" as ShiftOutcome,
    removeDependency: () => {},
    focusPhase: () => {},
    chain: null,
    startChain: () => {},
    chainTargets: null,
    scroller: () => listRef.current,
  };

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
    if (dragging === null) return;
    e.preventDefault();
    // Reorder among every top-level task (the server needs the full order), even when filters
    // hide some cards: translate the slot in the visible grid to its place in the full list.
    const full = top.map((t) => t.id).filter((id) => id !== dragging);
    const visibleCards = shown.flatMap((card) => card.tasks.filter((t) => t.id !== dragging));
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
        <header className="shrink-0 border-b border-zinc-800 px-6 py-3">
          <h1 className="text-lg font-semibold">Backlog</h1>
          <p className="text-sm text-zinc-400">Unscheduled tasks for the whole workspace. Anyone can pick one up and move it onto the roadmap or their board.</p>
        </header>
        {/* The filter row stays above the scrolling grid so it is anchored to the top of the view
            while tasks scroll (the header rule in AGENTS.md). The filters get priority for the width;
            the view's CTA sits at the right as the pill's filled item, like the canvas actions pill. */}
        <div className="shrink-0 border-b border-zinc-800 px-6 pt-4 pb-3">
          <div className="flex items-start gap-3">
            <KanbanFilters value={filters} onChange={setFilters} members={owners} />
            <div className="flex h-[34px] shrink-0 items-center">
              {!adding && (
                <div className={`flex ${PILL_GROUP}`}>
                  <button
                    type="button"
                    onClick={() => setAdding(true)}
                    className={`${PILL_ITEM} bg-indigo-500 text-[color:var(--on-accent,#fff)] hover:bg-indigo-400`}
                  >
                    <Plus size={14} aria-hidden /> New task
                  </button>
                </div>
              )}
            </div>
          </div>
          {adding && (
            <NewBacklogTaskForm owners={owners} onCancel={() => setAdding(false)} onCreate={(input) => createTask.mutateAsync(input).then(() => undefined)} />
          )}
        </div>
        {/* The grid narrows beside the task panel, as in the project focus view. */}
        <div className="flex min-h-0 flex-1">
          <div className="relative isolate flex h-full min-h-0 min-w-0 flex-1 flex-col">
            <div ref={gridRef} className="min-h-0 flex-1 overflow-y-auto px-6 pt-6 pb-28">
              {error ? (
                <ErrorText error={error} />
              ) : isLoading ? (
                <p className="text-zinc-400">Loading…</p>
              ) : shown.length === 0 ? (
                <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-8 text-center text-sm text-zinc-500">
                  The backlog is empty. New tasks and tasks moved here show up in this grid.
                </p>
              ) : (
                <ul
                  ref={listRef}
                  aria-label="Backlog tasks"
                  onDragOver={(e) => {
                    if (dragging !== null) e.preventDefault();
                  }}
                  onDrop={onDrop}
                  className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-6"
                >
                  {shown.flatMap((card: Card) =>
                    card.tasks.map((t, i) => (
                      <TaskRow
                        key={t.id}
                        card={{ id: t.id, tasks: [t] }}
                        index={i}
                        count={card.tasks.length}
                        blocked={false}
                        subtasks={subtasks}
                      />
                    )),
                  )}
                </ul>
              )}
            </div>
            <TaskDock />
            {/* A slight shade over the grid while a task is open beside it. It runs on under the
                panel so its rounded corners show shade, not a square notch (as in the board view). */}
            <div
              aria-hidden
              className={`pointer-events-none absolute inset-y-0 left-0 -right-6 z-[16] bg-black/[0.07] transition-opacity duration-300 motion-reduce:transition-none ${
                selected ? "opacity-100" : "opacity-0"
              }`}
            />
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
                onClose={() => void navigate({ to: "/backlog", search: ({ task: _task, ...rest }) => rest })}
                onSave={(target, changes) => patch(target, changes as Record<string, unknown>, `Saved “${target.title}”`)}
              />
            )}
          </AnimatePresence>
        </div>
        <DelegateDialog
          task={delegating?.task ?? null}
          onClose={() => setDelegating(null)}
          onConfirm={(target, ownerId) => {
            const both = delegating?.linked === true;
            setDelegating(null);
            void patch(
              target,
              { ownerId, ...(both ? { applyToLinked: true } : {}) },
              `Delegated “${target.title}”${both ? " and its linked task" : ""} to ${ownerName(ownerId)}`,
            );
          }}
        />
        {boarding && (
          <MoveToBoardDialog
            task={boarding}
            ownerName={ownerName(boarding.ownerId)}
            isOwner={boarding.ownerId === me.id}
            subtaskCount={subtasks.get(boarding.id)?.length ?? 0}
            open
            onOpenChange={(o) => !o && setBoarding(null)}
            onMoved={() => setBoarding(null)}
          />
        )}
        <MoveToRoadmapDialog task={roadmapping} onClose={() => setRoadmapping(null)} onMoved={() => setRoadmapping(null)} />
        {backlogging && (
          <MoveToBacklogDialog
            task={backlogging}
            place="board"
            subtaskCount={subtasks.get(backlogging.id)?.length ?? 0}
            open
            onOpenChange={(o) => !o && setBacklogging(null)}
            onMoved={() => setBacklogging(null)}
          />
        )}
      </div>
    </CanvasContext.Provider>
  );
}

/** The expanded new-task form, shown beneath the filter row while the view's CTA is open. */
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
    <form onSubmit={submit} className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 p-2">
      <input
        autoFocus
        className="input py-1.5"
        placeholder="Task title"
        aria-label="Task title"
        maxLength={300}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <select className="input py-1.5" aria-label="Owner" value={ownerId} onChange={(e) => setOwnerId(e.target.value === "" ? "" : Number(e.target.value))}>
        <option value="">Unassigned</option>
        {owners.map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </select>
      <Button type="submit" variant="primary" disabled={!title.trim() || busy}>{busy ? "Adding…" : "Add"}</Button>
      <Button onClick={onCancel}>Cancel</Button>
    </form>
  );
}
