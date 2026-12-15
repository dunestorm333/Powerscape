import { useNavigate, useParams } from "@tanstack/react-router";
import { projectColor } from "../../lib/projectColor";
import { todayISO, viewFilterKey, type DependencyDTO, type ISODate, type ProjectListItemDTO } from "@powerscape/shared";
import { CalendarDays, Plus } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useMoveProject } from "../../hooks/useMoveProject";
import { hasRoadmapFilters, matchesRoadmapFilters, NO_ROADMAP_FILTERS } from "../../lib/roadmapFilters";
import { useViewFilters } from "../../queries/useViewFilters";
import { barSpring, instant } from "../../lib/animations";
import { browserStorage } from "../../lib/expandedProjects";
import { shownLabelWidth, useLabelColumn } from "../../lib/roadmapLabel";
import { canReschedule } from "../../lib/reschedule";
import { blockHeight, layoutRows, scheduledPhases } from "../../lib/timelineRows";
import { bands, computeRange, Scale, ticks, type Zoom } from "../../lib/timelineScale";
import { useMe } from "../../queries/useAuth";
import { usePhaseLists, type PhaseListState } from "../../queries/usePhases";
import { useUsers } from "../../queries/useTeam";
import { taskMembers } from "../../lib/taskMembers";
import { useProjectMemberIds, useProjectEditors, useProjects } from "../../queries/useProjects";
import { useWorkingCalendar } from "../../queries/useWorkspaceSettings";
import { useIsWorkspaceAdmin } from "../../queries/useWorkspaces";
import { useUiStore } from "../../stores/uiStore";
import { useIsMobile } from "../../lib/responsive";
import { Button, ErrorText } from "../shared/ui";
import { BlockedHatch, PhaseSubBars } from "./PhaseSubBars";
import { ProjectBar, ProjectLabel } from "./ProjectRow";
import { earlyDates, isOverdue } from "../../lib/actualDates";
import { canDropOnProject, type ChipDrag } from "./chipDrag";
import { TimelineControls } from "./TimelineControls";
import { TimelineHeader } from "./TimelineHeader";
import { TimelineLabels } from "./TimelineLabels";
import { TimelineGridLayer } from "./TimelineGridLayer";
import { useSchedulePreview, type DisplayDates } from "./useSchedulePreview";
import { useTimelinePan } from "./useTimelinePan";
import { useBarDrag } from "./useBarDrag";
import { useChipDrop } from "./useChipDrop";
import { useProjectChains } from "./useProjectChains";
import { ChainAnimations, ChainOverlayLayer, DependencyChainLayer } from "./ProjectChainLayers";

export function TimelineView() {
  const { data, isLoading, error } = useProjects();
  const zoom = useUiStore((s) => s.zoom);
  const setCreateOpen = useUiStore((s) => s.setCreateProjectOpen);
  const loadExpanded = useUiStore((s) => s.loadExpanded);
  const setMoveLocked = useUiStore((s) => s.setMoveLocked);
  const me = useMe();
  const canCreate = useIsWorkspaceAdmin();
  const move = useMoveProject();
  const scrollRef = useRef<HTMLDivElement>(null);
  const today = todayISO();

  // Expanded rows are remembered per user in this browser; load them before the first paint.
  useLayoutEffect(() => {
    loadExpanded(me.id);
  }, [me.id, loadExpanded]);
  // The move lock is never remembered: leaving the roadmap locks it again for the next visit.
  useEffect(() => () => setMoveLocked(true), [setMoveLocked]);

  const projects = useMemo(() => data?.projects ?? [], [data]);
  const dependencies = useMemo(() => data?.dependencies ?? [], [data]);
  const [filters, setFilters] = useViewFilters(me.currentWorkspaceId === null ? null : viewFilterKey.roadmap(me.currentWorkspaceId), "roadmap");
  const [chipDrag, setChipDrag] = useState<ChipDrag | null>(null);
  // Members of every project are only fetched while a Members chip is selected; the owner always counts.
  const memberLists = useProjectMemberIds(
    useMemo(() => projects.map((p) => p.id), [projects]),
    filters.memberIds.length > 0,
  );
  // Filtering only hides rows: dates, the shift engine and the scale still see every project.
  const shown = useMemo(
    () => (hasRoadmapFilters(filters) ? projects.filter((p, i) => matchesRoadmapFilters(p, filters, memberLists[i] ?? [])) : projects),
    [projects, filters, memberLists],
  );
  const range = useMemo(
    () => computeRange(projects.flatMap((p) => [p.startDate, p.predictedEndDate, ...(p.actualStartDate ? [p.actualStartDate] : [])]), today),
    [projects, today],
  );
  const scale = useMemo(() => new Scale(range, zoom), [range, zoom]);

  // Keep today in view when the data first loads or the zoom changes.
  const hasData = data !== undefined;
  useEffect(() => {
    if (hasData && scrollRef.current) scrollRef.current.scrollLeft = Math.max(0, scale.x(today) - 160);
  }, [hasData, scale, today]);

  if (isLoading) return <div className="p-8 text-zinc-400"><span data-bg-label>Loading roadmap…</span></div>;
  if (error) return <div className="p-8"><ErrorText error={error} /></div>;

  return (
    <div data-roadmap-page className="flex h-full flex-col">
      <TimelineControls
        onToday={() => scrollRef.current?.scrollTo({ left: Math.max(0, scale.x(today) - 160), behavior: "smooth" })}
        onCreate={canCreate ? () => setCreateOpen(true) : undefined}
        projectIds={shown.map((p) => p.id)}
        filters={filters}
        onFiltersChange={setFilters}
        canDragTags={projects.some((p) => canDropOnProject(p, "tag"))}
        canDragMembers={projects.some((p) => canDropOnProject(p, "member"))}
        chipDragging={chipDrag !== null}
        onChipDrag={setChipDrag}
      />
      {projects.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-8">
          <div className="card max-w-sm text-center">
            <CalendarDays className="mx-auto mb-3 text-indigo-300" />
            <h2 className="mb-1 text-base font-semibold">No projects yet</h2>
            {canCreate ? (
              <>
                <p className="mb-4 text-zinc-400">No projects yet.</p>
                <Button variant="primary" onClick={() => setCreateOpen(true)}>
                  <Plus size={14} /> New project
                </Button>
              </>
            ) : (
              <p className="text-zinc-400">No projects yet.</p>
            )}
          </div>
        </div>
      ) : shown.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-8">
          <div className="card max-w-sm text-center">
            <p className="mb-4 text-zinc-400">No projects match the filters.</p>
            <Button variant="primary" onClick={() => setFilters(NO_ROADMAP_FILTERS)}>
              Clear filters
            </Button>
          </div>
        </div>
      ) : (
        // The timeline floats like the other panels: an island an 8px gap clear of the toolbar card and the
        // window's edges, frosted over the board background (index.css).
        <div data-roadmap-island className="relative mr-2 mb-2 flex min-h-0 flex-1 flex-col rounded-xl border border-(--island-border) bg-zinc-950">
          <TimelineCanvas
            scrollRef={scrollRef}
            projects={shown}
            allProjects={projects}
            chipDrag={chipDrag}
            onChipDrag={setChipDrag}
            dependencies={dependencies}
            hideChains={filters.hideChains === true}
            scale={scale}
            zoom={zoom}
            today={today}
            move={move}
          />
        </div>
      )}
      {move.dialog}
    </div>
  );
}

function loadState(s: PhaseListState | undefined): "loading" | "error" | "ready" {
  if (s?.data) return "ready";
  return s?.isError ? "error" : "loading";
}

function TimelineCanvas({
  scrollRef,
  projects,
  allProjects,
  chipDrag,
  onChipDrag,
  dependencies,
  hideChains,
  scale,
  zoom,
  today,
  move,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  /** The projects shown (rows, bars and links are drawn for these). */
  projects: ProjectListItemDTO[];
  /** Every project, shown or not: dates, the shift preview and chaining always see all of them. */
  allProjects: ProjectListItemDTO[];
  /** The filter-bar chip being dragged, if any. */
  chipDrag: ChipDrag | null;
  onChipDrag: (drag: ChipDrag | null) => void;
  dependencies: DependencyDTO[];
  /** The Chains toggle is on Hide: links stay (and still hold the dates) but aren't drawn or offered. */
  hideChains: boolean;
  scale: Scale;
  zoom: Zoom;
  today: ISODate;
  move: ReturnType<typeof useMoveProject>;
}) {
  const navigate = useNavigate();
  const reduced = useReducedMotion() ?? false;
  const isMobile = useIsMobile();
  const cal = useWorkingCalendar();
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  // A focused project overlays the roadmap; while it does, the timeline stops animating.
  const defocused = projectId !== undefined;
  const paused = reduced || defocused;
  const shiftOrder = useUiStore((s) => s.shiftOrder);
  const expanded = useUiStore((s) => s.expandedProjects);
  const toggleExpanded = useUiStore((s) => s.toggleExpanded);
  const setPhaseToFocus = useUiStore((s) => s.setPhaseToFocus);
  const locked = useUiStore((s) => s.moveLocked);
  const byId = useMemo(() => new Map(allProjects.map((p) => [p.id, p])), [allProjects]);
  // Opens a project's focus view (navigate is read through a ref so this stays the same function).
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const openProject = useCallback((projectId: number) => {
    void navigateRef.current({ to: "/projects/$projectId", params: { projectId: String(projectId) } });
  }, []);
  const { drag, hoverId, handlersFor } = useBarDrag({ byId, scale, move, locked, isMobile, cal, openProject });
  const bodyRef = useRef<SVGSVGElement>(null);
  const toast = useUiStore((s) => s.toast);

  // Phases load only for expanded projects (one cached query each, shared with the focus view).
  const expandedIds = useMemo(() => projects.filter((p) => expanded.has(p.id)).map((p) => p.id), [projects, expanded]);
  const phaseStates = usePhaseLists(expandedIds);
  const phaseLists = useMemo(() => new Map(expandedIds.map((id, i) => [id, phaseStates[i]])), [expandedIds, phaseStates]);
  const users = useUsers();
  const editors = useProjectEditors(expandedIds);
  // Each expanded project's members with edit rights and their task counts, from the phase lists already loaded for the sub-bars.
  const members = useMemo(
    () =>
      new Map(
        expandedIds.map((id, i) => {
          const tasks = phaseLists.get(id)?.data?.tasks;
          const withEdit = editors[i];
          return [id, tasks && withEdit && users.data ? taskMembers(tasks, users.data, withEdit) : undefined];
        }),
      ),
    [expandedIds, phaseLists, editors, users.data],
  );

  // Every vertical position below comes from this layout.
  const layout = useMemo(
    () =>
      layoutRows(
        projects.map((p) => p.id),
        // Only scheduled phases get a line; unscheduled ones are left off the roadmap.
        (id) => {
          if (!expanded.has(id)) return null;
          const phases = phaseLists.get(id)?.data?.phases;
          return phases ? scheduledPhases(phases).length || 1 : 1;
        },
      ),
    [projects, expanded, phaseLists],
  );

  const { statuses, display, conflictIds } = useSchedulePreview({ allProjects, dependencies, byId, drag, held: move.held, today, cal });
  // Chains run from and to the bars as drawn: a project started or finished early at its real dates.
  const drawn = (p: ProjectListItemDTO): DisplayDates => {
    const dates = display(p);
    const early = earlyDates(p, dates.start, dates.end);
    return { ...dates, start: early.start ?? dates.start, end: early.end ?? dates.end };
  };

  const chains = useProjectChains({
    allProjects,
    dependencies,
    byId,
    layout,
    scale,
    display: drawn,
    reduced,
    hideChains,
    bodyRef,
    scrollRef,
    toast,
  });

  const { dropFor, dropState } = useChipDrop({ byId, users, chipDrag, onChipDrag, toast });

  const openPhase = useCallback(
    (projectId: number, phaseId: number) => {
      setPhaseToFocus(phaseId);
      openProject(projectId);
    },
    [setPhaseToFocus, openProject],
  );

  const rowTransition = paused ? instant : barSpring;
  const { major, minor } = ticks(scale, zoom);
  const periodBands = bands(major, scale.width);
  const bodyHeight = layout.height;
  const todayX = scale.x(today);

  // The hovered, focused or dragged bar's dates, shown on the header with guide lines.
  const activeProject = byId.get(drag?.projectId ?? hoverId ?? -1);
  const active = activeProject
    ? { project: activeProject, dates: display(activeProject), ...scale.bar(display(activeProject).start, display(activeProject).end) }
    : null;
  const activeRow = active ? layout.byId.get(active.project.id) : undefined;

  // The project column: resizable by its right edge (to a minimum) and collapsible to a strip. Its
  // width eases on collapse and reset, but follows the pointer without lag while its edge is dragged.
  const { column: labelColumn, resize: resizeLabels, toggle: toggleLabels } = useLabelColumn(browserStorage(), useMe().id);
  const [resizingLabels, setResizingLabels] = useState(false);
  const labelW = shownLabelWidth(labelColumn);
  const labelSlide = resizingLabels ? "" : "transition-[width,min-width] duration-200 ease-out motion-reduce:transition-none";
  const labelHandle = {
    width: labelColumn.width,
    collapsed: labelColumn.collapsed,
    onResize: resizeLabels,
    onToggle: toggleLabels,
    onDragging: setResizingLabels,
  };

  const { panning, scrollWithKeys, startPan, movePan, endPan, swallowPanClick } = useTimelinePan({ labelW, chainActive: chains.chainRun !== null });

  return (
    <div
      ref={scrollRef}
      data-timeline-scroll
      // A keyboard-reachable scroll region: it takes the always-visible sideways bar
      // (`.h-scroll`), whose 10 px sits in the bottom padding so nothing shifts and the bar covers
      // no content, and while the region itself — not a bar or label inside it — has focus,
      // Left/Right and Page Up/Down scroll the timeline.
      tabIndex={0}
      role="region"
      aria-label="Roadmap timeline"
      onKeyDown={scrollWithKeys}
      onPointerDown={startPan}
      onPointerMove={movePan}
      onPointerUp={endPan}
      onPointerCancel={endPan}
      onClickCapture={swallowPanClick}
      data-panning={panning || undefined}
      className={`h-scroll relative flex-1 overflow-auto rounded-[inherit] pb-3 ${drag?.moved || panning ? "cursor-grabbing select-none [&_*]:cursor-grabbing" : ""}`}
    >
      <div className="relative" style={{ width: labelW + scale.width, minHeight: "100%" }}>
        {/* Header */}
        <TimelineHeader
          scale={scale}
          major={major}
          minor={minor}
          periodBands={periodBands}
          todayX={todayX}
          active={active}
          labelW={labelW}
          labelSlide={labelSlide}
          labelColumn={labelColumn}
          toggleLabels={toggleLabels}
          labelHandle={labelHandle}
        />

        {/* Body */}
        <div className="flex">
          <TimelineLabels
            projects={projects}
            layout={layout}
            collapsed={labelColumn.collapsed}
            labelW={labelW}
            labelSlide={labelSlide}
            labelHandle={labelHandle}
            renderLabel={(p, row) => {
              const state = phaseLists.get(p.id);
              return (
                <ProjectLabel
                  key={p.id}
                  project={p}
                  height={row.height}
                  expanded={expanded.has(p.id)}
                  members={members.get(p.id)}
                  membersState={users.isError ? "error" : users.data ? loadState(state) : "loading"}
                  active={active?.project.id === p.id}
                  drop={dropFor(p.id)}
                  dropState={dropState(p)}
                  transition={rowTransition}
                  onToggle={toggleExpanded}
                  onOpen={openProject}
                />
              );
            }}
          />

          <svg
            ref={bodyRef}
            data-timeline-pan
            width={scale.width}
            height={bodyHeight}
            className="shrink-0 cursor-grab overflow-visible"
            role="list"
            aria-label="Project timeline"
          >
            <defs>
              <BlockedHatch />
            </defs>

            <TimelineGridLayer
              scale={scale}
              major={major}
              minor={minor}
              periodBands={periodBands}
              layout={layout}
              bodyHeight={bodyHeight}
              rowTransition={rowTransition}
              activeRow={activeRow}
              todayX={todayX}
              active={active}
            />

            <DependencyChainLayer
              dependencies={dependencies}
              byId={byId}
              layout={layout}
              scale={scale}
              display={drawn}
              hideChains={hideChains}
              instantly={drag !== null || paused}
              hoverChain={chains.hoverChain}
            />

            {projects.map((p) => {
              const row = layout.byId.get(p.id)!;
              const dates = display(p);
              const geometry = scale.bar(dates.start, dates.end);
              const original = scale.bar(p.startDate, p.predictedEndDate);
              // Started or finished ahead of plan: the bar runs from or to that day instead.
              const early = earlyDates(p, dates.start, dates.end);
              const actualFrom = early.start ? scale.x(early.start) : geometry.x;
              const actualTo = early.end ? scale.bar(early.end, early.end).x + scale.pxPerDay : geometry.x + geometry.width;
              // Not completed by its planned end: the bar's outline runs on to the today line.
              const overdue = isOverdue(p, dates.end, today);
              const isDragging = drag?.projectId === p.id;
              const state = phaseLists.get(p.id);
              return (
                <g key={p.id}>
                  <ProjectBar
                    project={p}
                    y={row.barTop}
                    x={geometry.x}
                    width={geometry.width}
                    ghostX={dates.shifted ? original.x : null}
                    ghostWidth={original.width}
                    extendLeft={geometry.x - actualFrom}
                    trimRight={geometry.x + geometry.width - actualTo}
                    extendRight={overdue ? Math.max(0, todayX - geometry.x - geometry.width) : 0}
                    conflict={conflictIds.has(p.id)}
                    dragging={isDragging && drag.moved}
                    following={isDragging}
                    shiftOrder={shiftOrder.get(p.id)}
                    reduced={paused}
                    editable={canReschedule(p)}
                    locked={locked || isMobile}
                    blockHeight={blockHeight(row)}
                    status={statuses.get(p.id)!}
                    handlers={handlersFor(p.id)}
                    drop={dropFor(p.id)}
                    dropState={dropState(p)}
                  />
                  {expanded.has(p.id) && (
                    <PhaseSubBars
                      projectName={p.name}
                      color={projectColor(p)}
                      phases={state?.data?.phases}
                      state={loadState(state)}
                      row={row}
                      scale={scale}
                      today={today}
                      transition={rowTransition}
                      shiftX={geometry.x - original.x}
                      onOpenPhase={openPhase}
                    />
                  )}
                </g>
              );
            })}

            <ChainOverlayLayer
              chains={chains}
              projects={projects}
              dependencies={dependencies}
              byId={byId}
              layout={layout}
              scale={scale}
              display={drawn}
              hideChains={hideChains}
              drag={drag}
              locked={locked}
              rowTransition={rowTransition}
            />
          </svg>
        </div>
      </div>
      <ChainAnimations chains={chains} />
    </div>
  );
}
