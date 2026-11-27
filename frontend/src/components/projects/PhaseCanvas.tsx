import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { TASK_PRIORITY_LABEL, type PhaseDTO, type ProjectDetailDTO, type TaskDTO, type TaskUpdateInput } from "@powerscape/shared";
import { CalendarRange, ChevronsDownUp, ChevronsUpDown, Ellipsis, Link2, Link2Off, Plus } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { errorMessage } from "../../api/client";
import { endpoints } from "../../api/endpoints";
import { crossFade, pageIn, pageOut } from "../../lib/animations";
import { contrastText } from "../../lib/color";
import { usePhaseShift, type ShiftOutcome } from "../../hooks/usePhaseShift";
import { splitHidden, toFullIndex, type KanbanFilterState } from "../../lib/kanbanFilters";
import { celebrate } from "../../lib/confetti";
import { completesPhase, datedPhases, defaultOwnerId, moveIdTo, ownerOptions, subtaskPosition, subtasksByParent, tasksByPhase, toggledStatus } from "../../lib/phaseCanvas";
import { chainTargets, previewDependencyAdd } from "../../lib/phaseDependencies";
import { usePhaseLayout, type LayoutMode, type PhaseLayout } from "../../lib/phaseLayout";
import type { ScheduleSaveInput } from "../../lib/phaseSchedule";
import { useIsMobile } from "../../lib/responsive";
import { ADD_PHASE_NOTE, canAddPhase } from "../../lib/reschedule";
import { useQueryClient } from "@tanstack/react-query";
import { useMe } from "../../queries/useAuth";
import { useMoveToBoard, useMoveToTeamBoard } from "../../queries/usePersonalBoard";
import { useMoveToBacklog } from "../../queries/useBacklog";
import { browserStorage } from "../../lib/expandedProjects";
import { readSheetWidth, writeSheetWidth } from "../../lib/sheetWidth";
import { useSetTaskTags } from "../../queries/useTags";
import { KanbanFilters } from "../board/KanbanFilters";
import { MoveToRoadmapDialog } from "../board/MoveToRoadmapDialog";
import {
  useAddPhaseDependency,
  useCreatePhase,
  useCreateTask,
  useDeletePhase,
  useDeleteTask,
  useDuplicateTask,
  invalidateProject,
  useNestTask,
  usePromoteTask,
  usePhaseList,
  useProjectSubscribers,
  useRemovePhaseDependency,
  useSchedulePhases,
  useReorderPhases,
  useUpdatePhase,
  useUpdateTask,
  useWriteToast,
  useLinkPhase,
  useUnlinkPhase,
  useTeamBoardMove,
} from "../../queries/usePhases";
import { useUsers } from "../../queries/useTeam";
import { useProjects } from "../../queries/useProjects";
import { useUiStore } from "../../stores/uiStore";
import { ErrorText, PILL_GROUP, PILL_ITEM } from "../shared/ui";
import { ChainsToggle } from "../board/ChainsToggle";
import { CanvasContext, sheetSearch, useCanvas, type CanvasApi, type ChainDragState, type DragItem, type DropTarget, type SheetTarget } from "./canvasContext";
import { Menu, type MenuEntry } from "../shared/Menu";
import { AddPhaseColumn, DeletePhaseDialog, DelegateDialog, LinkPhaseDialog } from "./PhaseDialogs";
import { PhaseScheduleDialog } from "./PhaseScheduleDialog";
import { LAYOUT_MODES, LAYOUT_OPTIONS, LayoutToggle } from "./LayoutToggle";

const ACTION_CLASS =
  PILL_ITEM + " text-zinc-500 hover:text-zinc-200 aria-pressed:bg-zinc-800 aria-pressed:text-zinc-100";
import { PhaseLane } from "./PhaseLane";
import { PhaseRuler } from "./PhaseRuler";
import { LinkSubtasksDialog } from "./LinkSubtasksDialog";
import { NestTaskDialog } from "./NestTaskDialog";
import { canNestInto } from "../../lib/nestTask";
import { TaskDock } from "./TaskDock";
import { TaskSheet } from "./TaskSheet";
import { centreOf, ChainDrag, ChainLinks, idUnder, type ChainTargeting } from "./chain";
import type { ReactNode } from "react";
import { useWorkingCalendar } from "../../queries/useWorkspaceSettings";
import { confirmBlockedMove } from "../../lib/blockers";
import { BlockerChains, phaseRefusal, taskAt, taskSnapPoint } from "./BlockerChains";
import { useBlockerLinks } from "./SheetBlockers";
import { projectColor } from "../../lib/projectColor";

/**
 * The layout switch's leaving subtree keeps reading the canvas context while it fades out, so it
 * would otherwise pick up the new layout mid-fade and morph into it instead of simply fading away.
 * This scope pins the layout to what the subtree was created with; everything else stays live, so
 * drags, ticks and selection changes still land in the leaving view until it's gone.
 */
function CanvasLayoutScope({ layout, children }: { layout: PhaseLayout; children: ReactNode }) {
  const api = useCanvas();
  const value = useMemo(() => ({ ...api, layout }), [api, layout]);
  return <CanvasContext.Provider value={value}>{children}</CanvasContext.Provider>;
}

/**
 * One Unscheduled column's scope: a project's phase follows that project's rules, so the viewer
 * may edit some columns and only read others.
 */
function CanvasColumnScope({ canEdit, children }: { canEdit: boolean; children: ReactNode }) {
  const api = useCanvas();
  const value = useMemo(() => (api.canEdit === canEdit ? api : { ...api, canEdit }), [api, canEdit]);
  return <CanvasContext.Provider value={value}>{children}</CanvasContext.Provider>;
}

/**
 * The focus view's main area: a date ruler, then the project's phases in order as columns,
 * each a checklist of its tasks. Tasks can be ticked, added, edited, reordered, moved between
 * phases and reclassified (drag, or the row's menu), and opened in a detail sheet; phases can be
 * added, renamed, reordered, given dates (dialog), linked by dependencies and deleted. Changes that
 * shift other phases or outgrow the project are confirmed first (usePhaseShift). Every write
 * updates the shared cache, so the roadmap behind stays in sync.
 */
export function PhaseCanvas({
  detail,
  personal = false,
  teamBoard = false,
  filters,
  onFiltersChange,
}: {
  detail: ProjectDetailDTO;
  /**
   * The user's personal board (/board): the same canvas without phase dependencies, the date
   * ruler or the subscribers/project inspector; the task sheet follows `?task=` instead of the project URL.
   */
  personal?: boolean;
  /** The workspace's Unscheduled board (/unscheduled): the personal board's canvas, shared by the workspace. */
  teamBoard?: boolean;
  /** Held by the caller so they survive switching tabs in the focus view. */
  filters: KanbanFilterState;
  onFiltersChange: (next: KanbanFilterState) => void;
}) {
  const { project } = detail;
  const projectId = project.id;
  const me = useMe();
  const isMobile = useIsMobile();
  // The task panel's width, dragged by the user and kept in this browser.
  const [sheetWidth, setSheetWidth] = useState(() => readSheetWidth(browserStorage()));
  const changeSheetWidth = (width: number) => {
    setSheetWidth(width);
    writeSheetWidth(browserStorage(), width);
  };
  // Auto / Horizontal / Vertical, kept per user in this browser; Auto follows the window (not the panel).
  // Every role gets the toggle, read-only ones included (viewers, archived projects, phones).
  const { mode: layoutMode, setMode: changeLayoutMode, layout } = usePhaseLayout(browserStorage(), me.id);
  const asRows = layout === "rows";
  // The layout switch is a cheap crossfade, so it only respects the OS reduced-motion preference.
  const motionReduced = useReducedMotion() ?? false;
  const { data: list, error, isLoading } = usePhaseList(projectId);
  const moveToTeam = useMoveToTeamBoard();
  const moveToMine = useMoveToBoard();
  const moveToBacklogTask = useMoveToBacklog();
  const { data: subscribers = [] } = useProjectSubscribers(projectId, !personal && !teamBoard);
  const { data: users = [] } = useUsers();
  const toast = useUiStore((s) => s.toast);
  const writeToast = useWriteToast(projectId);

  const updateTask = useUpdateTask(projectId);
  const teamMove = useTeamBoardMove(projectId);
  const linkPhase = useLinkPhase(projectId);
  const unlinkPhase = useUnlinkPhase(projectId);
  const setTags = useSetTaskTags(projectId);
  const createTask = useCreateTask(projectId);
  const deleteTask = useDeleteTask(projectId);
  const duplicateTask = useDuplicateTask(projectId);
  const promote = usePromoteTask(projectId);
  const nest = useNestTask(projectId);
  const qc = useQueryClient();
  const createPhase = useCreatePhase(projectId);
  const updatePhase = useUpdatePhase(projectId);
  const reorderPhases = useReorderPhases(projectId);
  const deletePhase = useDeletePhase(projectId);
  const schedulePhases = useSchedulePhases(projectId);
  const addDependency = useAddPhaseDependency(projectId);
  const removeDependency = useRemovePhaseDependency(projectId);
  const navigate = useNavigate();
  const phaseToFocus = useUiStore((s) => s.phaseToFocus);
  const setPhaseToFocus = useUiStore((s) => s.setPhaseToFocus);

  const [drag, setDrag] = useState<DragItem | null>(null);
  const [drop, setDrop] = useState<DropTarget>(null);
  const [delegating, setDelegating] = useState<TaskDTO | null>(null);
  const [linking, setLinking] = useState<TaskDTO | null>(null);
  const [parenting, setParenting] = useState<TaskDTO | null>(null);
  /** The Schedule dialog: closed, or open on a phase (null: the first phase). */
  const [scheduling, setScheduling] = useState<{ phaseId: number | null } | null>(null);
  const [roadmapping, setRoadmapping] = useState<TaskDTO | null>(null);
  const [deleting, setDeleting] = useState<PhaseDTO | null>(null);
  const [linkingPhase, setLinkingPhase] = useState<PhaseDTO | null>(null);
  const [addingPhase, setAddingPhase] = useState(false);
  const [collapsedSubtasks, setCollapsedSubtasks] = useState<ReadonlySet<number>>(new Set());
  const [descriptionsOpen, setDescriptionsOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  // A chain dragged from a phase handle: `chain` while it's held, `chainRun` until its
  // retract or connect animation ends.
  const [chain, setChain] = useState<ChainDragState | null>(null);
  const [chainRun, setChainRun] = useState<{ key: number; sourceId: number; start: { x: number; y: number } } | null>(null);
  // The task sheet follows the URL (/projects/:id/tasks/:taskId); focus returns to what opened it.
  const { taskId: taskParam } = useParams({ strict: false }) as { taskId?: string };
  const { task: taskSearch } = useSearch({ strict: false }) as { task?: number };
  const sheetTaskId = personal || teamBoard ? (taskSearch ?? null) : taskParam ? Number(taskParam) : null;
  const opener = useRef<HTMLElement | null>(null);

  const canEdit = !isMobile && project.myRole !== "viewer" && project.status !== "archived";
  // Editors can work on tasks but not add phases: those are the owner's and admins'.
  const addsPhases = canEdit && canAddPhase(project, personal || teamBoard);
  const phases = useMemo(() => list?.phases ?? [], [list]);
  /**
   * Unscheduled's layout: runs of phases that share a project, in board order. The phases with no
   * project come first, loose; each project's unscheduled phases follow in a group of their own.
   * Elsewhere the whole canvas is one run.
   */
  const boardGroups = useMemo(() => {
    const out: { project: NonNullable<PhaseDTO["board"]>["project"]; phases: PhaseDTO[]; offset: number }[] = [];
    phases.forEach((p, i) => {
      const project = teamBoard ? (p.board?.project ?? null) : null;
      const last = out.at(-1);
      if (last && (last.project?.id ?? null) === (project?.id ?? null)) last.phases.push(p);
      else out.push({ project, phases: [p], offset: i });
    });
    return out;
  }, [phases, teamBoard]);
  // Unscheduled's Projects filter: "No project" (the board's own phases) and each project on the board.
  const boardProjects = useMemo(() => {
    if (!teamBoard) return undefined;
    const list: { id: number; name: string; color: string | null }[] = [];
    if (phases.some((p) => !p.board?.project)) list.push({ id: projectId, name: "No project", color: null });
    for (const g of boardGroups) if (g.project && !list.some((p) => p.id === g.project!.id)) list.push(g.project);
    return list;
  }, [teamBoard, phases, boardGroups, projectId]);
  // Only the selected projects that are still on the board count; with none, every phase shows.
  const shownProjects = useMemo(() => {
    const picked = (filters.projectIds ?? []).filter((id) => boardProjects?.some((p) => p.id === id));
    return picked.length > 0 ? new Set(picked) : null;
  }, [filters.projectIds, boardProjects]);
  const tasks = useMemo(() => list?.tasks ?? [], [list]);
  // Each phase's top-level tasks, one card each (a linked task is still its own card).
  const groups = useMemo(() => tasksByPhase(phases, tasks), [phases, tasks]);
  // The filters hide cards (with their sub-tasks) that don't match; phases stay and count what is hidden.
  // Cards keep their order: priority is shown on each card, never used to sort them.
  const subtaskMap = useMemo(() => subtasksByParent(tasks), [tasks]);
  const shown = useMemo(() => {
    const visible = new Map<number, TaskDTO[]>();
    const hidden = new Map<number, number>();
    for (const [phaseId, list] of groups) {
      const split = splitHidden(list, filters, subtaskMap);
      visible.set(phaseId, split.visible);
      hidden.set(phaseId, split.hidden);
    }
    return { visible, hidden };
  }, [groups, filters, subtaskMap]);
  const parentIds = useMemo(() => [...new Set(tasks.filter((t) => t.parentId !== null).map((t) => t.parentId!))], [tasks]);
  // The board-wide expand control shows when there is something to expand: sub-tasks or descriptions.
  const expandable = useMemo(() => tasks.some((t) => t.parentId !== null || t.description.trim() !== ""), [tasks]);
  // Opening shows every description and unfolds every sub-task list; closing folds them all.
  const toggleDescriptions = () => {
    const open = !descriptionsOpen;
    setDescriptionsOpen(open);
    setCollapsedSubtasks(open ? new Set() : new Set(parentIds));
  };
  // Opens the new-phase form and brings it (the last column or row) into view.
  const openAddingPhase = () => {
    setAddingPhase(true);
    requestAnimationFrame(() =>
      scrollRef.current?.scrollTo(asRows ? { top: scrollRef.current.scrollHeight, behavior: "smooth" } : { left: scrollRef.current.scrollWidth, behavior: "smooth" }),
    );
  };
  const owners = useMemo(() => {
    const options = ownerOptions(detail.members, subscribers);
    // A personal board belongs to its owner alone.
    return personal && options.length === 0 ? [{ id: me.id, name: me.displayName }] : options;
  }, [detail.members, subscribers, personal, me.id, me.displayName]);
  const names = useMemo(() => new Map(users.map((u) => [u.id, u.displayName])), [users]);
  // Neither My board nor the Unscheduled board has dates: no ruler, schedule or phase links.
  const dateless = personal || teamBoard;
  const boardPath = teamBoard ? "/unscheduled" : "/board";
  const dependencies = useMemo(() => (dateless ? [] : (list?.dependencies ?? [])), [list, dateless]);
  const phaseName = (id: number) => phases.find((p) => p.id === id)?.name ?? "another phase";
  const { data: projectList } = useProjects();
  const projectName = (id: number) => projectList?.projects.find((p) => p.id === id)?.name ?? "the project";
  const fail = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  const shift = usePhaseShift(project, phases);
  const blockerLinks = useBlockerLinks();
  const cal = useWorkingCalendar();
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

  // The sheet narrows the canvas beside it, which can leave the task it opened at its right edge
  // clipped. Scroll just enough to keep the selected row in the visible area left of the panel.
  useEffect(() => {
    if (sheetTaskId === null) return;
    const frame = requestAnimationFrame(() => {
      scrollRef.current
        ?.querySelector<HTMLElement>(`[data-task-row="${sheetTaskId}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [sheetTaskId]);

  function openTask(task: TaskDTO, at?: SheetTarget) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Jump again even when the sheet is already open at this part (the URL won't change).
    if (at !== undefined) useUiStore.getState().bumpSheetJump();
    if (personal || teamBoard) void navigate({ to: boardPath, search: (prev) => ({ ...prev, task: task.id, ...sheetSearch(at) }) });
    else
      void navigate({
        to: "/projects/$projectId/tasks/$taskId",
        params: { projectId: String(projectId), taskId: String(task.id) },
        search: sheetSearch(at),
      });
  }

  function closeTask() {
    const taskId = sheetTaskId;
    const closed = personal || teamBoard
      ? navigate({ to: boardPath, search: (prev) => ({ ...prev, task: undefined, comment: undefined, section: undefined }) })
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

  // The done burst wears the project's colour; My board has no project, so it keeps the shared palette.
  const burstColor = personal ? undefined : projectColor(project);
  // My board wears the user's profile colour, the Unscheduled board its workspace's colour.
  const accent = teamBoard ? projectColor(project) : me.accentColor;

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
  // A project's phase being dragged on Unscheduled: dropping it outside every box takes it out of its project.
  const leaving = teamBoard && drag?.kind === "phase" ? projectOf(drag.phaseId) : null;
  // The drag that is over the space outside the boxes, so an earlier drag never lights it.
  const [outFor, setOutFor] = useState<DragItem | null>(null);
  const overOut = leaving !== null && outFor === drag;
  const setOverOut = (on: boolean) => setOutFor(on ? drag : null);
  const isOutside = (target: EventTarget | null) => !(target instanceof Element && target.closest("[data-phase-group], [data-phase-col]"));
  function dropOutside() {
    const phase = drag?.kind === "phase" ? phases.find((p) => p.id === drag.phaseId) : undefined;
    setOverOut(false);
    setDrag(null);
    setDrop(null);
    if (phase) api.unlinkPhase(phase);
  }

  /**
   * Unscheduled: `next` is the board's phase order after a move, and `group` the project whose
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

  const api: CanvasApi = {
    canEdit,
    personal,
    teamBoard,
    backlog: false,
    // My board is the user's own, not a team project: the card headers wear their profile colour.
    projectColor: personal ? me.accentColor : projectColor(project),
    layout,
    hiddenCount: (phaseId) => shown.hidden.get(phaseId) ?? 0,
    phases,
    tasks,
    dependencies,
    owners,
    defaultOwnerId: defaultOwnerId(owners, me.id, project.ownerId),
    ownerName: (id) => (id === null ? "Unassigned" : (names.get(id) ?? owners.find((o) => o.id === id)?.name ?? "Unknown")),
    drag,
    setDrag,
    drop,
    setDrop,
    endDrag: () => {
      setDrag(null);
      setDrop(null);
    },
    findTask: (id) => tasks.find((t) => t.id === id),
    selectedTaskId: sheetTaskId,
    collapsedSubtasks,
    toggleSubtasks: (id) =>
      setCollapsedSubtasks((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    descriptionsOpen,
    toggleDescriptions,
    filters,
    chain,
    chainTargets: linkTargets,
    startChain: (phaseId, pointer) => {
      setChain({ sourceId: phaseId, overId: null });
      setChainRun({ key: Date.now(), sourceId: phaseId, start: pointer });
    },
    scroller: () => scrollRef.current,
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
        // Unscheduled: the task moves into another project's phase (or the board's own).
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
        patch(task, { isPinned: true, ownerId: me.id }, `Pinned “${task.title}”`);
      } else {
        if (!task.isPinned) return;
        patch(task, { isPinned: false }, `Unpinned “${task.title}”`);
      }
    },
    delegate: (task) => setDelegating(task),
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
    openTask,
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
    pickParent: setParenting,
    linkSubtasks: setLinking,
    unlinkSubtasks: (task) =>
      endpoints
        .unlinkSubtasks(task.id)
        .then((result) => writeToast(`Unlinked sub-tasks of “${task.title}” and “${result.partner.title}”`, result))
        .catch(fail)
        .finally(() => void invalidateProject(qc, projectId)),
    moveToBoard: (task) => moveToMine.mutate({ id: task.id }, { onSuccess: () => sheetTaskId === task.id && closeTask(), onError: fail }),
    moveToTeamBoard: (task) => moveToTeam.mutate({ id: task.id }, { onSuccess: () => sheetTaskId === task.id && closeTask() }),
    moveToRoadmap: setRoadmapping,
    deleteTask: (task, opts) => {
      if (!opts?.confirmed && !window.confirm(`Delete “${task.title}”? You can undo this from the notification.`)) return;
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
      if (atStart) api.moveTask(result.task, input.phaseId, 0);
      if (input.parentId === undefined) writeToast(`Added “${result.task.title}”`, result);
      return "applied" as const;
    },
    renamePhase: (phase, name) => updatePhase.mutate({ id: phase.id, name }, { onError: fail }),
    openSchedule: (phaseId) => setScheduling({ phaseId }),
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
    deletePhase: setDeleting,
    openInProject: (phase) => {
      setPhaseToFocus(phase.id);
      void navigate({ to: "/projects/$projectId", params: { projectId: String(phase.projectId) } });
    },
    linkPhase: setLinkingPhase,
    unlinkPhase: (phase) => {
      const from = phase.board?.project;
      if (!from) return;
      unlinkPhase.mutate(
        { id: phase.id },
        { onSuccess: (result) => writeToast(`Took ${phase.name} out of ${from.name}`, result), onError: fail },
      );
    },
    focusPhase,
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

  if (!list) {
    return isLoading ? <p className="p-6 text-zinc-400">Loading phases…</p> : <div className="p-6"><ErrorText error={error} /></div>;
  }

  // A dragged chain hangs from the phase's handle and snaps to a header's title row, on the side
  // facing the handle. It can also land on a task, which then waits on the phase: task targets are
  // negated ids, so they never clash with a phase's.
  const phaseTargeting: ChainTargeting = {
    anchor: () => (chainRun ? centreOf(`[data-chain-handle="${chainRun.sourceId}"]`) : null),
    targetAt: (p) => {
      const task = taskAt(p);
      return task !== null ? -task : idUnder(p, "data-phase-col");
    },
    snapPoint: (id, from) => {
      if (id < 0) return taskSnapPoint(scrollRef.current, -id, from);
      const header = document.querySelector(`[data-phase-col="${id}"] header`);
      if (!header) return null;
      const r = header.getBoundingClientRect();
      if (asRows) {
        // Rows are linked top to bottom: snap to the header's top edge below the handle, the row's bottom
        // edge above it, at the handle's own x so the chain hangs straight down (or up) rather than slanting.
        const rowBottom = header.parentElement?.getBoundingClientRect().bottom ?? r.bottom;
        return { x: from.x, y: r.top + r.height / 2 >= from.y ? r.top : rowBottom };
      }
      return { x: r.left + r.width / 2 >= from.x ? r.left : r.right, y: r.top + 22 };
    },
    canLink: (id) => (id < 0 ? chainRun !== null && phaseRefusal(chainRun.sourceId, -id, tasks) === null : linkTargets?.get(id) === null),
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
      {/* The canvas and, beside it, the task panel: the canvas narrows to the space left of the panel.
          My board wears the user's profile colour the way a focus view wears its project's: this scope remaps the indigo scale, so everything accent-styled inside it — the
          selected card's glow, the sheet's divider, primary buttons like Save, focus rings and form
          ticks — reads in the accent. Portals (dialogs, popovers) sit outside, as in the focus view. */}
      <div
        className={`flex h-full min-h-0 ${personal || teamBoard ? "project-accent" : ""}`}
        style={
          personal || teamBoard
            ? ({ "--project-color": accent, "--on-accent": contrastText(accent) } as CSSProperties)
            : undefined
        }
      >
      <div className="relative isolate flex h-full min-h-0 min-w-0 flex-1 flex-col">
        <div data-filter-bounds className="shrink-0 space-y-3 border-b border-zinc-800 px-6 pt-4 pb-3">
          {/* One row: the filters get priority for the width (chips overflow into lists); the canvas actions
              sit at the right, and when the row is too tight for them they collapse into one "…" menu. */}
          <div className="@container">
            <div className="flex items-start gap-3">
              <KanbanFilters
                value={filters}
                onChange={onFiltersChange}
                members={personal ? undefined : owners}
                projects={boardProjects}
                addMember={!dateless && project.myRole === "admin" && project.status !== "archived" ? { projectId, memberIds: detail.members.map((m) => m.userId) } : undefined}
              />
              <div className="flex h-[34px] shrink-0 items-center">
                <CanvasActionsMenu
                  personal={dateless}
                  canEdit={canEdit}
                  layoutMode={layoutMode}
                  changeLayoutMode={changeLayoutMode}
                  expandable={expandable}
                  descriptionsOpen={descriptionsOpen}
                  onToggleDescriptions={toggleDescriptions}
                  onSchedule={() => setScheduling({ phaseId: null })}
                  canAddPhase={addsPhases}
                  onAddPhase={openAddingPhase}
                  chainsHidden={filters.hideChains === true}
                  onChainsHiddenChange={(hidden) => onFiltersChange({ ...filters, hideChains: hidden })}
                />
              </div>
            </div>
          </div>
          {!dateless && (
            <PhaseRuler
              phases={phases}
              projectStart={project.startDate}
              projectEnd={project.predictedEndDate}
              onSelect={focusPhase}
            />
          )}
        </div>

        {/* The layout switch crossfades like the Phases ↔ Details tabs: the current layout lifts
            away and the next rises into place; with reduced motion it is a short cross-fade with no
            travel. Frozen while exiting, so the canvas can't be interacted with mid-fade. The wrapper
            holds the space while the scroller (ref'd, tracked for menus and chains) remounts. */}
        <div className="relative min-h-0 flex-1">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={layout}
              className="absolute inset-0"
              initial={motionReduced ? { opacity: 0 } : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={
                motionReduced
                  ? { opacity: 0, pointerEvents: "none", transition: crossFade }
                  : { opacity: 0, y: -8, pointerEvents: "none", transition: pageOut }
              }
              transition={motionReduced ? crossFade : pageIn}
            >
              <CanvasLayoutScope layout={layout}>
                <div className="relative h-full">
                  <div
                    ref={(el) => {
                      scrollRef.current = el;
                      setScroller(el);
                    }}
                    data-phase-layout={layout}
                    onDragOver={(e) => {
                      if (!leaving) return;
                      if (!isOutside(e.target)) {
                        if (overOut) setOverOut(false);
                        return;
                      }
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (drop) setDrop(null);
                      if (!overOut) setOverOut(true);
                    }}
                    onDragLeave={(e) => {
                      if (overOut && !scrollRef.current?.contains(e.relatedTarget as Node | null)) setOverOut(false);
                    }}
                    onDrop={(e) => {
                      if (!leaving || !isOutside(e.target)) return;
                      e.preventDefault();
                      dropOutside();
                    }}
                    className={`relative flex h-full gap-6 ${
                      asRows
                        ? /* pb keeps the last element one row gap (24px) above the floating dock (it sits 16px up and is ~44px tall) */
                          `flex-col overflow-x-hidden overflow-y-auto scroll-py-6 pr-6 pt-6 pb-21 ${skipsColumns ? "pl-12" : "pl-6"}`
                        : /* h-scroll keeps a grabbable sideways bar in the pb-3 */
                          `h-scroll items-stretch overflow-x-auto overflow-y-hidden scroll-px-6 px-6 pt-6 pb-3 ${skipsColumns ? "pt-8" : ""}`
                    }`}
                  >
                    {boardGroups.map((group) => {
                      if (shownProjects && !shownProjects.has(group.project?.id ?? projectId)) return null;
                      const lanes = group.phases.map((phase, i) => {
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
                          <CanvasColumnScope key={phase.id} canEdit={canEdit && (phase.board?.canEdit ?? true)}>
                            <PhaseLane
                              phase={phase}
                              tasks={shown.visible.get(phase.id) ?? []}
                              position={{ index: i, count: group.phases.length, offset: group.offset }}
                              phaseDropEdge={edge}
                            />
                          </CanvasColumnScope>
                        );
                      });
                      if (group.project === null) return lanes;
                      const project = group.project;
                      const firstGroup = boardGroups.find((g) => g.project !== null) === group;
                      return (
                        <Fragment key={`project-${project.id}`}>
                        {firstGroup && (
                          <AnimatePresence>
                            {leaving && (
                              <motion.div
                                key="leave-project"
                                data-leave-project
                                initial={motionReduced ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, transition: crossFade }}
                                transition={motionReduced ? crossFade : pageIn}
                                className={`flex shrink-0 items-center justify-center rounded-xl border-2 border-dashed p-4 text-center text-xs transition-colors ${
                                  asRows ? "h-20 w-full" : "w-44 self-stretch"
                                } ${overOut ? "border-indigo-400 bg-indigo-500/10 text-indigo-200" : "border-zinc-700 text-zinc-500"}`}
                              >
                                <span className="max-w-full">
                                  Drop here to take it out of <strong className="break-words">{leaving.name}</strong>
                                </span>
                              </motion.div>
                            )}
                          </AnimatePresence>
                        )}
                        <ProjectGroup project={project} rows={asRows} onOpen={() => void navigate({ to: "/projects/$projectId", params: { projectId: String(project.id) } })}>
                          {lanes}
                        </ProjectGroup>
                        </Fragment>
                      );
                    })}
                    {addsPhases && (
                    <AddPhaseColumn
                      open={addingPhase}
                      onOpenChange={setAddingPhase}
                      onCreate={async (name, linkTo) => {
                        if (linkTo === null) {
                          writeToast(`Added phase ${name}`, await createPhase.mutateAsync({ name }));
                          return;
                        }
                        // Linked straight away: the phase is added, unscheduled, to the end of that project.
                        const created = await endpoints.createPhase(linkTo, { name }).finally(() => void invalidateProject(qc, projectId));
                        writeToast(`Added phase ${name} to ${projectName(linkTo)}`, created);
                      }}
                    />
                    )}
                    <ChainLinks container={scroller} />
                  </div>
                  <BlockerChains scroller={scroller} />
                </div>
              </CanvasLayoutScope>
            </motion.div>
          </AnimatePresence>
        </div>
        <TaskDock />
      </div>
      <AnimatePresence>
        {sheetTaskId !== null && (
          <TaskSheet
            key="task-sheet"
            taskId={sheetTaskId}
            width={sheetWidth}
            onWidthChange={changeSheetWidth}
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
            if (targetId < 0) {
              const task = tasks.find((t) => t.id === -targetId);
              if (!source || !task) return Promise.resolve("cancelled" as const);
              return blockerLinks.addPhase(task, source).then((ok) => (ok ? ("applied" as const) : ("cancelled" as const)));
            }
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
          patch(task, { ownerId }, `Delegated “${task.title}” to ${names.get(ownerId) ?? "them"}`);
        }}
      />
      <NestTaskDialog task={parenting} tasks={tasks} phaseName={phaseName} onClose={() => setParenting(null)} onPick={(task, parent) => api.nestTask(task, parent)} />
      <LinkSubtasksDialog
        task={linking}
        onClose={() => setLinking(null)}
        onLinked={(task, partner, result) => {
          writeToast(`Linked sub-tasks of “${task.title}” and “${partner.title}”`, result);
          void invalidateProject(qc, projectId);
        }}
      />
      {teamBoard && (
        <LinkPhaseDialog
          phase={linkingPhase}
          onClose={() => setLinkingPhase(null)}
          onLink={(phase, target) =>
            linkPhase.mutateAsync({ id: phase.id, projectId: target }).then((result) => writeToast(`Linked ${phase.name} to ${projectName(target)}`, result))
          }
        />
      )}
      <DeletePhaseDialog
        phase={deleting}
        taskCount={deleting ? tasks.filter((t) => t.phaseId === deleting.id).length : 0}
        onClose={() => setDeleting(null)}
        onDelete={(phase, choice) =>
          deletePhase
            .mutateAsync({ id: phase.id, ...choice })
            .then((result) => writeToast(choice.archiveTasks ? `Deleted phase ${phase.name} and archived its tasks` : `Deleted phase ${phase.name}`, result))
        }
      />
      {!dateless && (
        <PhaseScheduleDialog
          open={scheduling !== null}
          initialPhaseId={scheduling?.phaseId ?? null}
          onClose={() => setScheduling(null)}
          project={project}
          phases={phases}
          onSave={saveSchedule}
        />
      )}
      <MoveToRoadmapDialog task={roadmapping} onClose={() => setRoadmapping(null)} onMoved={() => sheetTaskId === roadmapping?.id && closeTask()} />
    </CanvasContext.Provider>
  );
}

/**
 * One project's unscheduled phases on Unscheduled, in a box named after the project. The name
 * opens the project; its phases are scheduled there.
 */
/** How a project's box fades: solid along its top, gone a little way down. */
const GROUP_FADE = "linear-gradient(to bottom, black 0, black 12px, transparent 140px)";

function ProjectGroup({
  project,
  rows,
  onOpen,
  children,
}: {
  project: { id: number; name: string; color: string | null };
  rows: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  return (
    <section
      data-phase-group={project.id}
      aria-label={`Project ${project.name}`}
      className={`relative flex shrink-0 gap-6 px-4 pt-11 pb-4 ${rows ? "w-full flex-col" : "min-h-0"}`}
    >
      {/* The box is drawn at the top only: its outline and tint fade to nothing further down, so the
          groups frame their columns without boxing the board in. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-2xl border border-zinc-600 bg-zinc-800/25"
        style={{ maskImage: GROUP_FADE, WebkitMaskImage: GROUP_FADE }}
      />
      <header className="absolute inset-x-4 top-2.5 flex min-w-0">
        <button
          type="button"
          onClick={onOpen}
          title={`${project.name}: open the project, where its phases are scheduled`}
          className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-950/60 px-2.5 py-0.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:text-white"
        >
          <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: projectColor({ color: project.color }) }} />
          <span className="truncate">{project.name}</span>
        </button>
      </header>
      {children}
    </section>
  );
}

/**
 * The canvas actions: a pill of controls beside the Kanban filters, led by the Chains toggle. The filters get priority
 * for the width; when the container is too tight for the whole pill it collapses into one "…"
 * menu carrying the same actions, so the filter bar keeps as much room as possible. The layout
 * toggle is always there, even when `canEdit` is false; the editing actions are not.
 */
export function CanvasActionsMenu({
  personal,
  canEdit,
  layoutMode,
  changeLayoutMode,
  expandable,
  descriptionsOpen,
  onToggleDescriptions,
  onSchedule,
  canAddPhase,
  onAddPhase,
  chainsHidden,
  onChainsHiddenChange,
}: {
  personal: boolean;
  canEdit: boolean;
  layoutMode: LayoutMode;
  changeLayoutMode: (mode: LayoutMode) => void;
  /** Whether any card has a description or sub-tasks to expand. */
  expandable: boolean;
  descriptionsOpen: boolean;
  onToggleDescriptions: () => void;
  onSchedule: () => void;
  /** The viewer may add a phase; an editor who can't sees the control disabled with the reason. */
  canAddPhase: boolean;
  onAddPhase: () => void;
  /** Whether the chains are hidden (the Chains toggle, the pill's first item). */
  chainsHidden: boolean;
  onChainsHiddenChange: (hidden: boolean) => void;
}) {
  const items: MenuEntry[] = [
    {
      label: chainsHidden ? "Show chains" : "Hide chains",
      icon: chainsHidden ? <Link2 size={14} aria-hidden /> : <Link2Off size={14} aria-hidden />,
      onSelect: () => onChainsHiddenChange(!chainsHidden),
    },
    "separator",
    { heading: "Phase layout" },
    ...LAYOUT_MODES.map((m) => ({
      label: `${m === layoutMode ? "✓ " : ""}${LAYOUT_OPTIONS[m].label}`,
      icon: LAYOUT_OPTIONS[m].icon,
      onSelect: () => changeLayoutMode(m),
    })),
  ];
  if (expandable) {
    items.push("separator", {
      label: descriptionsOpen ? "Collapse tasks" : "Expand tasks",
      icon: descriptionsOpen ? <ChevronsDownUp size={14} aria-hidden /> : <ChevronsUpDown size={14} aria-hidden />,
      onSelect: onToggleDescriptions,
    });
  }
  if (canEdit && !personal) {
    items.push({ label: "Schedule…", icon: <CalendarRange size={14} aria-hidden />, onSelect: onSchedule });
  }
  if (canEdit) {
    items.push(
      canAddPhase
        ? { label: "Add phase…", icon: <Plus size={14} aria-hidden />, onSelect: onAddPhase }
        : { label: "Add phase (owner or admin only)", icon: <Plus size={14} aria-hidden />, onSelect: () => {}, disabled: true },
    );
  }

  return (
    <>
      <div role="group" aria-label="Canvas actions" className={`hidden @min-[900px]:inline-flex ${PILL_GROUP}`}>
        <ChainsToggle hidden={chainsHidden} onChange={onChainsHiddenChange} what="phases and tasks" />
        <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
        <LayoutToggle mode={layoutMode} onChange={changeLayoutMode} />
        {expandable && (
          <>
            <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
            <button
              type="button"
              aria-pressed={descriptionsOpen}
              aria-label={descriptionsOpen ? "Collapse tasks" : "Expand tasks"}
              title={descriptionsOpen ? "Collapse tasks" : "Expand tasks"}
              onClick={onToggleDescriptions}
              className={ACTION_CLASS}
            >
              {descriptionsOpen ? <ChevronsDownUp size={14} aria-hidden /> : <ChevronsUpDown size={14} aria-hidden />}
              <span className="hidden @min-[1100px]:inline">{descriptionsOpen ? "Collapse tasks" : "Expand tasks"}</span>
            </button>
          </>
        )}
        {canEdit && !personal && (
          <>
            <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
            <button type="button" aria-label="Schedule" title="Schedule" onClick={onSchedule} className={ACTION_CLASS}>
              <CalendarRange size={14} aria-hidden />
              <span className="hidden @min-[900px]:inline">Schedule</span>
            </button>
          </>
        )}
        {canEdit && (
          <>
            <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
            <button
              type="button"
              aria-label={canAddPhase ? "Add phase" : `Add phase. ${ADD_PHASE_NOTE}`}
              title={canAddPhase ? "Add phase" : ADD_PHASE_NOTE}
              onClick={onAddPhase}
              disabled={!canAddPhase}
              className={`${ACTION_CLASS} disabled:cursor-not-allowed disabled:opacity-40`}
            >
              <Plus size={14} aria-hidden />
              <span className="hidden @min-[900px]:inline">Add phase</span>
            </button>
          </>
        )}
      </div>
      {/* The collapsed view: everything above in one menu, shown only when the pill is hidden. */}
      <Menu
        label="Canvas actions"
        trigger={<Ellipsis size={14} aria-hidden />}
        items={items}
        className="hidden @max-[899px]:inline-flex size-7 items-center justify-center rounded-full border border-zinc-700 bg-zinc-950/60 text-zinc-400 transition-colors hover:text-zinc-200"
      />
    </>
  );
}

