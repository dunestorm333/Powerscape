import { useNavigate } from "@tanstack/react-router";
import { type PhaseDTO, type ProjectDetailDTO, type TaskDTO } from "@powerscape/shared";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { errorMessage } from "../../api/client";
import { endpoints } from "../../api/endpoints";
import { crossFade, pageIn, pageOut } from "../../lib/animations";
import { contrastText } from "../../lib/color";
import { usePhaseShift, type ShiftOutcome } from "../../hooks/usePhaseShift";
import { type KanbanFilterState } from "../../lib/kanbanFilters";
import { datedPhases, defaultOwnerId, moveIdTo, ownerOptions } from "../../lib/phaseCanvas";
import { chainTargets, previewDependencyAdd } from "../../lib/phaseDependencies";
import { usePhaseLayout } from "../../lib/phaseLayout";
import type { ScheduleSaveInput } from "../../lib/phaseSchedule";
import { useIsMobile } from "../../lib/responsive";
import { canAddPhase } from "../../lib/reschedule";
import { useQueryClient } from "@tanstack/react-query";
import { useMe } from "../../queries/useAuth";
import { browserStorage } from "../../lib/expandedProjects";
import { KanbanFilters } from "../board/KanbanFilters";
import { MoveToRoadmapDialog } from "../board/MoveToRoadmapDialog";
import { useAddPhaseDependency, useCreatePhase, useDeletePhase, invalidateProject, usePhaseList, useProjectSubscribers, useRemovePhaseDependency, useSchedulePhases, useReorderPhases, useUpdatePhase, useWriteToast, useLinkPhase, useUnlinkPhase } from "../../queries/usePhases";
import { useUsers } from "../../queries/useTeam";
import { useProjects } from "../../queries/useProjects";
import { useUiStore } from "../../stores/uiStore";
import { ErrorText } from "../shared/ui";
import { CanvasContext, type CanvasApi, type ChainDragState, type DragItem, type DropTarget } from "./canvasContext";
import { AddPhaseColumn, DeletePhaseDialog, DelegateDialog, LinkPhaseDialog } from "./PhaseDialogs";
import { PhaseScheduleDialog } from "./PhaseScheduleDialog";
import { CanvasActionsMenu } from "./canvas/CanvasActionsMenu";
import { CanvasColumnScope, CanvasLayoutScope } from "./canvas/CanvasScopes";
import { LeaveProjectZone, ProjectGroup } from "./canvas/ProjectGroup";
import { useBoardView } from "./canvas/useBoardView";
import { useTaskSheetRoute } from "./canvas/useTaskSheetRoute";
import { useTaskActions } from "./canvas/useTaskActions";

import { PhaseLane } from "./PhaseLane";
import { PhaseRuler } from "./PhaseRuler";
import { LinkSubtasksDialog } from "./LinkSubtasksDialog";
import { NestTaskDialog } from "./NestTaskDialog";
import { TaskDock } from "./TaskDock";
import { TaskSheet } from "./TaskSheet";
import { centreOf, ChainDrag, ChainLinks, idUnder, type ChainTargeting } from "./chain";
import { useWorkingCalendar } from "../../queries/useWorkspaceSettings";
import { BlockerChains, phaseRefusal, taskAt, taskSnapPoint } from "./BlockerChains";
import { useBlockerLinks } from "./SheetBlockers";
import { projectColor } from "../../lib/projectColor";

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
  // Auto / Horizontal / Vertical, kept per user in this browser; Auto follows the window (not the panel).
  // Every role gets the toggle, read-only ones included (viewers, archived projects, phones).
  const { mode: layoutMode, setMode: changeLayoutMode, layout } = usePhaseLayout(browserStorage(), me.id);
  const asRows = layout === "rows";
  // The layout switch is a cheap crossfade, so it only respects the OS reduced-motion preference.
  const motionReduced = useReducedMotion() ?? false;
  const { data: list, error, isLoading } = usePhaseList(projectId);
  const { data: subscribers = [] } = useProjectSubscribers(projectId, !personal && !teamBoard);
  const { data: users = [] } = useUsers();
  const toast = useUiStore((s) => s.toast);
  const writeToast = useWriteToast(projectId);

  const linkPhase = useLinkPhase(projectId);
  const unlinkPhase = useUnlinkPhase(projectId);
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

  const canEdit = !isMobile && project.myRole !== "viewer" && project.status !== "archived";
  // Editors can work on tasks but not add phases: those are the owner's and admins'.
  const addsPhases = canEdit && canAddPhase(project, personal || teamBoard);
  const { phases, tasks, boardGroups, boardProjects, shownProjects, groups, shown, parentIds, expandable } = useBoardView({
    list,
    teamBoard,
    projectId,
    filters,
  });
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

  const { sheetTaskId, openTask, closeTask, sheetWidth, changeSheetWidth } = useTaskSheetRoute({ personal, teamBoard, projectId, scrollRef });


  // The done burst wears the project's colour; My board has no project, so it keeps the shared palette.
  const burstColor = personal ? undefined : projectColor(project);
  // My board wears the user's profile colour, the Unscheduled board its workspace's colour.
  const accent = teamBoard ? projectColor(project) : me.accentColor;

  const { actions: taskActions, saveTask, patch } = useTaskActions({
    projectId,
    phases,
    tasks,
    groups,
    shown,
    phaseName,
    owners,
    names,
    meId: me.id,
    sheetTaskId,
    closeTask,
    scrollRef,
    burstColor,
    writeToast,
    fail,
  });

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
    ...taskActions,
    delegate: (task) => setDelegating(task),
    openTask,
    pickParent: setParenting,
    linkSubtasks: setLinking,
    moveToRoadmap: setRoadmapping,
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
                          <LeaveProjectZone project={leaving} rows={asRows} over={overOut} motionReduced={motionReduced} />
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
