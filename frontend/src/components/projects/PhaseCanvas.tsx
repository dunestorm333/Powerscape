import { useNavigate } from "@tanstack/react-router";
import type { PhaseDTO, ProjectDetailDTO } from "@powerscape/shared";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { errorMessage } from "../../api/client";
import { crossFade, pageIn, pageOut } from "../../lib/animations";
import { contrastText } from "../../lib/color";
import { usePhaseShift } from "../../hooks/usePhaseShift";
import type { KanbanFilterState } from "../../lib/kanbanFilters";
import { defaultOwnerId, ownerOptions } from "../../lib/phaseCanvas";
import { chainTargets } from "../../lib/phaseDependencies";
import { usePhaseLayout } from "../../lib/phaseLayout";
import { useIsMobile } from "../../lib/responsive";
import { canAddPhase, canReschedule } from "../../lib/reschedule";
import { useMe } from "../../queries/useAuth";
import { browserStorage } from "../../lib/expandedProjects";
import { KanbanFilters } from "../board/KanbanFilters";
import { usePhaseList, useProjectSubscribers, useWriteToast } from "../../queries/usePhases";
import { useUsers } from "../../queries/useTeam";
import { useProjects } from "../../queries/useProjects";
import { useUiStore } from "../../stores/uiStore";
import { ErrorText } from "../shared/ui";
import { CanvasContext, type CanvasApi, type ChainDragState, type DragItem, type DropTarget, type FlyoutControl } from "./canvasContext";
import { AddPhaseColumn } from "./PhaseDialogs";
import { CanvasActionsMenu } from "./canvas/CanvasActionsMenu";
import { CanvasColumnScope, CanvasLayoutScope } from "./canvas/CanvasScopes";
import { BoardGroup, LeaveProjectZone, ProjectGroup } from "./canvas/ProjectGroup";
import { useUniformPhaseHeight } from "./canvas/useUniformPhaseHeight";
import { useBoardView } from "./canvas/useBoardView";
import { useTaskSheetRoute } from "./canvas/useTaskSheetRoute";
import { useTaskActions } from "./canvas/useTaskActions";
import { usePhaseActions } from "./canvas/usePhaseActions";
import { PhaseChainDrag, type ChainRun } from "./canvas/PhaseChainDrag";
import { CanvasDialogs, useCanvasDialogs } from "./canvas/CanvasDialogs";

import { PhaseLane } from "./PhaseLane";
import { PhaseRuler } from "./PhaseRuler";
import { TaskDock } from "./TaskDock";
import { SHEET_STACK, SHEET_STACK_CELL, TaskSheet } from "./TaskSheet";
import { sheetInsetStyle, useSheetInset } from "../../lib/sheetWidth";
import { ChainLinks, WrapArrows } from "./chain";
import { ScheduleDivider } from "./canvas/ScheduleDivider";
import { useWorkingCalendar } from "../../queries/useWorkspaceSettings";
import { BlockerChains } from "./BlockerChains";
import { useBlockerLinks } from "./SheetBlockers";
import { projectColor } from "../../lib/projectColor";
import { shownBackground } from "../../lib/background";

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
  flyout,
  heading,
}: {
  detail: ProjectDetailDTO;
  /** A row at the top of the floating filter card, above a divider (the project focus view's title bar). */
  heading?: ReactNode;
  /**
   * The sidebar's Pinned fly-in: draw only this board's task panel (as the fly-in) and its dialogs,
   * not the board, with the panel following `flyout` instead of the URL.
   */
  flyout?: FlyoutControl;
  /**
   * The user's personal board (/board): the same canvas without phase dependencies, the date
   * ruler or the subscribers/project inspector; the task sheet follows `?task=` instead of the project URL.
   */
  personal?: boolean;
  /** The workspace's Team Board (/team-board): the personal board's canvas, shared by the workspace. */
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

  const navigate = useNavigate();
  const phaseToFocus = useUiStore((s) => s.phaseToFocus);
  const setPhaseToFocus = useUiStore((s) => s.setPhaseToFocus);

  const [drag, setDrag] = useState<DragItem | null>(null);
  const [drop, setDrop] = useState<DropTarget>(null);
  const dialogs = useCanvasDialogs();
  const [addingPhase, setAddingPhase] = useState(false);
  const [collapsedSubtasks, setCollapsedSubtasks] = useState<ReadonlySet<number>>(new Set());
  const [descriptionsOpen, setDescriptionsOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  // Every phase is as tall as the tallest (useUniformPhaseHeight sets the shared height on the scroller).
  useUniformPhaseHeight(scroller);
  // A chain dragged from a phase handle: `chain` while it's held, `chainRun` until its
  // retract or connect animation ends.
  const [chain, setChain] = useState<ChainDragState | null>(null);
  const [chainRun, setChainRun] = useState<ChainRun | null>(null);

  const canEdit = !isMobile && project.myRole !== "viewer" && project.status !== "archived";
  // Editors can work on tasks but not add phases: those are the owner's and admins'.
  const addsPhases = canEdit && canAddPhase(project, personal || teamBoard);
  // Phase links shift dates, so adding or removing one is for those who reschedule (project admins and above).
  const linksPhases = canEdit && !personal && !teamBoard && canReschedule(project);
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
  // Neither Personal Board nor the Team Board has dates: no ruler, schedule or phase links.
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
    () => (chainSourceId === null || !linksPhases ? null : chainTargets(chainSourceId, phases, dependencies)),
    [chainSourceId, phases, dependencies, linksPhases],
  );

  function focusPhase(phaseId: number) {
    const col = scrollRef.current?.querySelector<HTMLElement>(`[data-phase-col="${phaseId}"]`);
    col?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    col?.querySelector<HTMLElement>("button, [tabindex]")?.focus({ preventScroll: true });
  }

  // A phase asked for from outside the panel (a notification): bring it into view once loaded.
  useEffect(() => {
    if (flyout || phaseToFocus === null || !phases.some((p) => p.id === phaseToFocus)) return;
    setPhaseToFocus(null);
    requestAnimationFrame(() => focusPhase(phaseToFocus));
  }, [flyout, phaseToFocus, phases, setPhaseToFocus]);

  const { sheetTaskId, openTask, closeTask, sheetWidth, changeSheetWidth } = useTaskSheetRoute({ personal, teamBoard, projectId, scrollRef, flyout });
  // How much of the canvas the docked panel lies over (0 when closed or full screen): never a change
  // to the canvas's own width, only to the scroll room and padding that keep things clear of it.
  const sheetInset = useSheetInset(!flyout && sheetTaskId !== null, sheetWidth);

  // The done burst wears the project's colour; Personal Board has no project, so it keeps the shared palette.
  const burstColor = personal ? undefined : projectColor(project);
  // Personal Board wears the user's profile colour, the Team Board its workspace's colour.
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

  const {
    actions: phaseActions,
    saveSchedule,
    projectOf,
    addPhase,
    linkPhaseTo,
    removePhase,
    archivePhase,
  } = usePhaseActions({ projectId, teamBoard, phases, tasks, dependencies, phaseName, projectName, shift, cal, writeToast, fail });

  // A project's phase being dragged on the Team Board: dropping it outside every box takes it out of its project.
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

  const api: CanvasApi = {
    canEdit,
    canComment: project.myRole !== "viewer",
    canLinkPhases: linksPhases,
    personal,
    teamBoard,
    backlog: false,
    // Personal Board is the user's own, not a team project: the card headers wear their profile colour.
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
    ...dialogs.openers,
    openTask,
    openInProject: (phase) => {
      setPhaseToFocus(phase.id);
      void navigate({ to: "/projects/$projectId", params: { projectId: String(phase.projectId) } });
    },
    focusPhase,
    ...phaseActions,
  };

  // Wears the board's accent like the canvas does (Personal Board and the Team Board remap the indigo scale).
  const accentScope = personal || teamBoard
    ? { className: "project-accent", style: { "--project-color": accent, "--on-accent": contrastText(accent) } as CSSProperties }
    : { className: "", style: undefined };

  const canvasDialogs = (
    <>
      {shift.dialog}
      <CanvasDialogs
        dialogs={dialogs}
        projectId={projectId}
        project={project}
        teamBoard={teamBoard}
        dateless={dateless}
        phases={phases}
        tasks={tasks}
        names={names}
        phaseName={phaseName}
        sheetTaskId={sheetTaskId}
        closeTask={closeTask}
        patch={patch}
        nestTask={api.nestTask}
        linkPhaseTo={linkPhaseTo}
        removePhase={removePhase}
        archivePhase={archivePhase}
        saveSchedule={saveSchedule}
        writeToast={writeToast}
      />
    </>
  );

  if (flyout) {
    if (!list) return isLoading ? <p className="p-6 text-zinc-400"><span data-bg-label>Loading…</span></p> : <div className="p-6"><ErrorText error={error} /></div>;
    return (
      <CanvasContext.Provider value={api}>
        <div className={`h-full ${accentScope.className}`} style={accentScope.style}>
          <TaskSheet
            taskId={flyout.taskId}
            width={sheetWidth}
            onWidthChange={changeSheetWidth}
            task={tasks.find((t) => t.id === flyout.taskId)}
            projectOwnerId={project.ownerId}
            onClose={closeTask}
            onSave={saveTask}
            flyout={flyout}
          />
        </div>
        {canvasDialogs}
      </CanvasContext.Provider>
    );
  }

  if (!list) {
    return isLoading ? <p className="p-6 text-zinc-400"><span data-bg-label>Loading phases…</span></p> : <div className="p-6"><ErrorText error={error} /></div>;
  }

  // Columns sit far enough apart to show the chain between neighbours. Links that skip columns
  // are routed over them, which needs a little room above.
  const orderOf = new Map(phases.map((p, i) => [p.id, i]));
  const skipsColumns = dependencies.some((d) => orderOf.get(d.targetPhaseId) !== (orderOf.get(d.sourcePhaseId) ?? -2) + 1);

  const phaseDrop = drag?.kind === "phase" && drop?.kind === "phase" ? drop.index : null;
  const others = drag?.kind === "phase" ? phases.filter((p) => p.id !== drag.phaseId) : phases;

  return (
    <CanvasContext.Provider value={api}>
      {/* The canvas and the task panel lying over its right side, in one grid cell: the canvas keeps
          its width (and the phases their packing) whether the panel is open or not.
          Personal Board wears the user's profile colour the way a focus view wears its project's: this scope remaps the indigo scale, so everything accent-styled inside it — the
          selected card's glow, the sheet's divider, primary buttons like Save, focus rings and form
          ticks — reads in the accent. Portals (dialogs, popovers) sit outside, as in the focus view. */}
      <div
        className={`${SHEET_STACK} h-full min-h-0 ${accentScope.className}`}
        style={accentScope.style}
        // Frosts the phases, the filter bar and the open task panel over the user's background (index.css).
        data-board-bg={shownBackground(me) ? "" : undefined}
        // A project's own canvas (not Personal Board or the Team Board): its phases wear the project's colour.
        data-project-canvas={personal || teamBoard ? undefined : ""}
      >
      <div
        data-canvas-frame
        className={`${SHEET_STACK_CELL} relative isolate flex h-full min-h-0 min-w-0 flex-col`}
        style={sheetInsetStyle(sheetInset)}
      >
        {/* The filter bar floats: a card lined up with the phases below it. The page already starts a gap
            (8px) clear of the sidebar, so the card and the phases add none on the left; every other
            outer gap is 8px too. */}
        <div
          data-filter-bounds
          // With the project's title bar in it (the focus view), the card wears the project's colour.
          data-project-card={heading ? "" : undefined}
          className="relative mt-2 mr-2 shrink-0 space-y-3 rounded-xl border border-(--island-border) bg-zinc-950 px-4 pt-3 pb-3"
          // The panel runs the full height, over the header too: the bar ends clear of it.
          style={sheetInset ? { marginRight: 8 + sheetInset } : undefined}
        >
          {heading && <div className="-mx-4 -mt-3 border-b border-zinc-800 px-4 py-1.5">{heading}</div>}
          {/* One row: the filters get priority for the width (chips overflow into lists, then the filter row
              scrolls sideways; it never wraps under the actions); the canvas actions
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
                  onSchedule={() => dialogs.openSchedule(null)}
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
                    // A selected row is scrolled into view left of the task panel lying over the canvas.
                    style={sheetInset ? { scrollPaddingRight: sheetInset + (asRows ? 0 : 20) } : undefined}
                    className={`relative flex h-full gap-5 ${
                      asRows
                        ? /* Phases pack left to right and wrap onto further lines, each as tall as its own content.
                             pb keeps the last element one row gap (24px) above the floating dock (it sits 16px up and is ~44px tall).
                             The lines never run sideways, but with the task panel open the canvas scrolls sideways
                             by the panel's width (SheetClearance), so the phases under it can be brought clear. */
                          `flex-wrap content-start items-start ${sheetInset ? "overflow-x-auto" : "overflow-x-hidden"} overflow-y-auto scroll-py-6 pr-2 pb-21 ${skipsColumns ? "pt-6 pl-12" : "pt-2"}`
                        : /* h-scroll keeps a grabbable sideways bar in the pb-3 */
                          `h-scroll items-start overflow-x-auto overflow-y-hidden scroll-px-2 pr-2 pb-2 ${skipsColumns ? "pt-8" : "pt-2"}`
                    }`}
                  >
                    {boardGroups.map((group) => {
                      if (shownProjects && !shownProjects.has(group.project?.id ?? projectId)) return null;
                      // Personal Board's columns have no dates but aren't unscheduled: only a roadmap phase is.
                      const isUnscheduled = (p: PhaseDTO) => p.startDate === null && !personal;
                      // Phases are numbered in order among the scheduled ones ("2/3"); unscheduled ones aren't numbered.
                      const scheduled = group.phases.filter((p) => !isUnscheduled(p));
                      const lanes = group.phases.flatMap((phase, i) => {
                        const slot = others.indexOf(phase);
                        const edge =
                          phaseDrop === null || slot === -1
                            ? null
                            : phaseDrop === slot
                              ? "before"
                              : slot === others.length - 1 && phaseDrop === others.length
                                ? "after"
                                : null;
                        const n = scheduled.indexOf(phase);
                        const prev = group.phases[i - 1];
                        const lane = (
                          <CanvasColumnScope key={phase.id} canEdit={canEdit && (phase.board?.canEdit ?? true)}>
                            <PhaseLane
                              phase={phase}
                              tasks={shown.visible.get(phase.id) ?? []}
                              position={{ index: i, count: group.phases.length, offset: group.offset }}
                              number={n === -1 ? null : { index: n, count: scheduled.length }}
                              phaseDropEdge={edge}
                            />
                          </CanvasColumnScope>
                        );
                        // Where the order passes between scheduled and unscheduled phases, a divider marks it.
                        return prev && isUnscheduled(prev) !== isUnscheduled(phase)
                          ? [<ScheduleDivider key={`divider-${phase.id}`} rows={asRows} />, lane]
                          : [lane];
                      });
                      if (group.project === null) {
                        // Team Board boxes its own phases too, so they match the projects' boxed phases.
                        return teamBoard ? (
                          <BoardGroup key="board-group" rows={asRows}>
                            {lanes}
                          </BoardGroup>
                        ) : (
                          lanes
                        );
                      }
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
                      onCreate={addPhase}
                    />
                    )}
                    {asRows && <WrapArrows container={scroller} />}
                    <ChainLinks container={scroller} />
                    <SheetClearance inset={sheetInset} rows={asRows} />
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
        <PhaseChainDrag
          run={chainRun}
          rows={asRows}
          phases={phases}
          tasks={tasks}
          linkTargets={linkTargets}
          scrollRef={scrollRef}
          setChain={setChain}
          blockerLinks={blockerLinks}
          addDependency={api.addDependency}
          onEnd={() => setChainRun(null)}
        />
      )}
      {canvasDialogs}
    </CanvasContext.Provider>
  );
}

/**
 * Scroll room past the canvas's right edge as wide as the task panel lying over it, so the last phase
 * can be scrolled out from under the panel. It never changes the width the phases are laid out in.
 *
 * In columns the phases already run sideways: a spacer after the last one (less the gap before it)
 * lets it scroll a gap clear of the panel. In rows the phases wrap within the canvas's width, which an
 * in-flow spacer would disturb (it would wrap onto a line of its own, and the canvas's right padding
 * feeds the schedule divider's line test), so an out-of-flow strip just past the right edge widens
 * only what can be scrolled.
 */
function SheetClearance({ inset, rows }: { inset: number; rows: boolean }) {
  if (inset === 0) return null;
  return rows ? (
    <div aria-hidden data-sheet-clearance className="pointer-events-none absolute top-0 left-full h-px" style={{ width: inset }} />
  ) : (
    <div aria-hidden data-sheet-clearance className="pointer-events-none shrink-0" style={{ width: inset - 20 }} />
  );
}
