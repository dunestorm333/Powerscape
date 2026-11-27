import { useNavigate, useParams } from "@tanstack/react-router";
import { projectColor } from "../../lib/projectColor";
import {
  moveRange,
  previewMove,
  todayISO,
  viewFilterKey,
  type DependencyDTO,
  type ISODate,
  type ProjectListItemDTO,
  type ShiftResult,
} from "@powerscape/shared";
import { CalendarDays, ChevronsDownUp, ChevronsUpDown, Lock, LockOpen, PanelLeftClose, PanelLeftOpen, Plus } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { useMoveProject } from "../../hooks/useMoveProject";
import { hasRoadmapFilters, matchesRoadmapFilters, NO_ROADMAP_FILTERS, type RoadmapFilterState } from "../../lib/roadmapFilters";
import { useAddProjectTag, useProjectTags } from "../../queries/useProjectTags";
import { useViewFilters } from "../../queries/useViewFilters";
import { barSpring, crossFade, instant, pageIn } from "../../lib/animations";
import { browserStorage } from "../../lib/expandedProjects";
import { shownLabelWidth, useLabelColumn } from "../../lib/roadmapLabel";
import { canMoveBar } from "../../lib/moveLock";
import { edgeRange, type BarEdge } from "../../lib/edgeMove";
import { canReschedule, refusesMove } from "../../lib/reschedule";
import { scheduleStatus, type ScheduleStatus } from "../../lib/timelineProgress";
import { canChainProject, canLinkProject, chainCount, projectChainTargets } from "../../lib/projectChain";
import { pointAlong, samplePolyline, type Point } from "../../lib/phaseChain";
import { BAR_H, blockHeight, layoutRows, scheduledPhases } from "../../lib/timelineRows";
import { bands, computeRange, Scale, shortDate, ticks, type Zoom } from "../../lib/timelineScale";
import { useMe } from "../../queries/useAuth";
import { usePhaseLists, type PhaseListState } from "../../queries/usePhases";
import { useUsers } from "../../queries/useTeam";
import { taskMembers } from "../../lib/taskMembers";
import { useAddProjectMember, useLinkProjects, useProjectMemberIds, useProjectEditors, useProjects, useUndo, useUnlinkProjects } from "../../queries/useProjects";
import { useQueryClient } from "@tanstack/react-query";
import { projectKeys } from "../../queries/useProjects";
import { errorMessage } from "../../api/client";
import { useWorkingCalendar } from "../../queries/useWorkspaceSettings";
import { useUiStore } from "../../stores/uiStore";
import { useIsMobile } from "../../lib/responsive";
import { ChainsToggle } from "../board/ChainsToggle";
import { Button, ErrorText, PILL_GROUP, PILL_ITEM } from "../shared/ui";
import { centreOf, ChainBreak, ChainDrag, idUnder, type ChainTargeting } from "../projects/chain";
import { DependencyChain, routeFor } from "./DependencyChain";
import { ChainLinkGlyph, ProjectChainHandle, ProjectChainTarget } from "./ProjectChains";
import { BlockedHatch, PhaseSubBars } from "./PhaseSubBars";
import { ProjectBar, ProjectLabel, type BarHandlers } from "./ProjectRow";
import { canDropOnProject, chipFromEvent, type ChipDrag } from "./chipDrag";
import { RoadmapFilters } from "./RoadmapFilters";
import { ZoomPill } from "./ZoomPill";
import { LabelColumnHandle } from "./LabelColumnHandle";
import type { DropHandlers, DropState } from "./ProjectRow";

export const HEADER_H = 56;
const HEADER_ROW = 28;

// Grid colours as Tailwind classes, so they follow the light/dark palette (see styles/index.css).
const GRID = {
  band: "fill-zinc-50/[0.035]",
  major: "stroke-zinc-600",
  minor: "stroke-zinc-800",
  row: "stroke-zinc-800/70",
};

interface DragState {
  projectId: number;
  originX: number;
  deltaDays: number;
  moved: boolean;
  /** Set when the drag moves one edge (its start or end date) rather than the whole bar. */
  edge?: BarEdge;
}

interface DisplayDates {
  start: ISODate;
  end: ISODate;
  shifted: boolean;
}

const NOT_BEHIND: ScheduleStatus = { behind: false, elapsed: null, reason: null };

export function TimelineView() {
  const { data, isLoading, error } = useProjects();
  const zoom = useUiStore((s) => s.zoom);
  const setCreateOpen = useUiStore((s) => s.setCreateProjectOpen);
  const loadExpanded = useUiStore((s) => s.loadExpanded);
  const setMoveLocked = useUiStore((s) => s.setMoveLocked);
  const me = useMe();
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
    () => computeRange(projects.flatMap((p) => [p.startDate, p.predictedEndDate]), today),
    [projects, today],
  );
  const scale = useMemo(() => new Scale(range, zoom), [range, zoom]);

  // Keep today in view when the data first loads or the zoom changes.
  const hasData = data !== undefined;
  useEffect(() => {
    if (hasData && scrollRef.current) scrollRef.current.scrollLeft = Math.max(0, scale.x(today) - 160);
  }, [hasData, scale, today]);

  if (isLoading) return <div className="p-8 text-zinc-400">Loading roadmap…</div>;
  if (error) return <div className="p-8"><ErrorText error={error} /></div>;

  return (
    <div className="flex h-full flex-col">
      <TimelineControls
        onToday={() => scrollRef.current?.scrollTo({ left: Math.max(0, scale.x(today) - 160), behavior: "smooth" })}
        onCreate={() => setCreateOpen(true)}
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
            <p className="mb-4 text-zinc-400">Create a project to start building your roadmap.</p>
            <Button variant="primary" onClick={() => setCreateOpen(true)}>
              <Plus size={14} /> New project
            </Button>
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
      )}
      {move.dialog}
    </div>
  );
}

function TimelineControls({
  onToday,
  onCreate,
  projectIds,
  filters,
  onFiltersChange,
  canDragTags,
  canDragMembers,
  chipDragging,
  onChipDrag,
}: {
  onToday: () => void;
  onCreate: () => void;
  /** The projects shown (those the filters let through). */
  projectIds: readonly number[];
  filters: RoadmapFilterState;
  onFiltersChange: (next: RoadmapFilterState) => void;
  canDragTags: boolean;
  canDragMembers: boolean;
  chipDragging: boolean;
  onChipDrag: (drag: ChipDrag | null) => void;
}) {
  const locked = useUiStore((s) => s.moveLocked);
  const toggleMoveLock = useUiStore((s) => s.toggleMoveLock);
  const expanded = useUiStore((s) => s.expandedProjects);
  const setExpandedProjects = useUiStore((s) => s.setExpandedProjects);
  // Collapse all while any shown project shows its phases, otherwise expand all; hidden projects keep their state.
  const anyExpanded = projectIds.some((id) => expanded.has(id));
  const toggleAll = () => {
    const rest = [...expanded].filter((id) => !projectIds.includes(id));
    setExpandedProjects(anyExpanded ? rest : [...rest, ...projectIds]);
  };
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-zinc-800 px-6 py-3">
      {/* The zoom pill sits on the left, the filter bar beside it and the actions pill on the right; they wrap onto their own rows when the view is narrow. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
        <ZoomPill />
        <RoadmapFilters
          value={filters}
          onChange={onFiltersChange}
          canDragTags={canDragTags}
          canDragMembers={canDragMembers}
          dragging={chipDragging}
          onDragChange={onChipDrag}
        />
        <div className={`ml-auto flex shrink-0 ${PILL_GROUP}`}>
        <ChainsToggle hidden={filters.hideChains === true} onChange={(hidden) => onFiltersChange({ ...filters, hideChains: hidden })} what="projects" />
        <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
        <MoveLockToggle locked={locked} onToggle={toggleMoveLock} />
        <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
        <button
          type="button"
          onClick={toggleAll}
          disabled={projectIds.length === 0}
          className={`${PILL_ITEM} text-zinc-500 hover:text-zinc-200 disabled:cursor-not-allowed disabled:opacity-50`}
        >
          {anyExpanded ? <ChevronsDownUp size={14} aria-hidden /> : <ChevronsUpDown size={14} aria-hidden />}
          {anyExpanded ? "Collapse all" : "Expand all"}
        </button>
        <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
        <button type="button" onClick={onToday} className={`${PILL_ITEM} text-zinc-500 hover:text-zinc-200`}>
          Today
        </button>
        <span aria-hidden className="mx-1.5 h-4 w-px bg-zinc-700" />
        <button
          type="button"
          onClick={onCreate}
          className={`${PILL_ITEM} bg-indigo-500 text-[color:var(--on-accent,#fff)] hover:bg-indigo-400`}
        >
          <Plus size={14} aria-hidden />
          New project
        </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The roadmap's move lock. Locked (the default on every visit), dragging a project scrolls the
 * roadmap; unlocked, it moves the project. The icon and word swap with a short turn and fade (a
 * plain fade under reduced motion), and the pill's tint eases between the two states.
 */
function MoveLockToggle({ locked, onToggle }: { locked: boolean; onToggle: () => void }) {
  const reduced = useReducedMotion() ?? false;
  const enter = reduced ? { opacity: 0 } : { opacity: 0, scale: 0.6, rotate: locked ? -20 : 20 };
  return (
    <button
      type="button"
      aria-pressed={locked}
      data-move-lock={locked ? "locked" : "unlocked"}
      title={
        locked
          ? "Locked: dragging scrolls the roadmap. Unlock to move projects by dragging"
          : "Unlocked: drag a project to move it. Lock to scroll by dragging instead"
      }
      onClick={onToggle}
      className={`${PILL_ITEM} ${
        locked ? "bg-indigo-500/15 text-indigo-200 hover:text-indigo-100" : "bg-amber-400/15 text-amber-200 hover:text-amber-100"
      }`}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={locked ? "locked" : "unlocked"}
          className="inline-flex items-center gap-1.5"
          initial={enter}
          animate={{ opacity: 1, scale: 1, rotate: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
          transition={reduced ? crossFade : pageIn}
        >
          {locked ? <Lock size={14} aria-hidden /> : <LockOpen size={14} aria-hidden />}
          {locked ? "Locked" : "Unlocked"}
        </motion.span>
      </AnimatePresence>
    </button>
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
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hoverId, setHoverId] = useState<number | null>(null);
  const justDragged = useRef(false);
  // A drag started on a bar the user may not reschedule: it never moves, and warns once it travels.
  const refusedDrag = useRef<{ projectId: number; originX: number; warned: boolean } | null>(null);
  const bodyRef = useRef<SVGSVGElement>(null);
  const toast = useUiStore((s) => s.toast);
  const linkProjects = useLinkProjects();
  const unlinkProjects = useUnlinkProjects();
  const undo = useUndo();
  // A chain dragged from a bar's handle: `chain` while it's held, `chainRun` until its
  // retract or connect animation ends.
  const [chain, setChain] = useState<{ sourceId: number; overId: number | null } | null>(null);
  const [chainRun, setChainRun] = useState<{ key: number; sourceId: number; start: Point } | null>(null);
  // The chain under the pointer shows its glyph, which lingers briefly so the pointer can cross a
  // bar (the chain runs under it) to reach the glyph.
  const [hoverLink, setHoverLink] = useState<number | null>(null);
  const hoverLeave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverChain = useCallback((id: number, on: boolean) => {
    if (hoverLeave.current) clearTimeout(hoverLeave.current);
    hoverLeave.current = null;
    if (on) setHoverLink(id);
    else hoverLeave.current = setTimeout(() => setHoverLink((h) => (h === id ? null : h)), 700);
  }, []);
  useEffect(() => () => {
    if (hoverLeave.current) clearTimeout(hoverLeave.current);
  }, []);

  const byId = useMemo(() => new Map(allProjects.map((p) => [p.id, p])), [allProjects]);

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

  const statuses = useMemo(
    () =>
      new Map(
        allProjects.map((p) => [
          p.id,
          p.status === "completed" || p.status === "archived"
            ? NOT_BEHIND
            : scheduleStatus({ startDate: p.startDate, endDate: p.predictedEndDate }, p.progress, today, cal),
        ]),
      ),
    [allProjects, today, cal],
  );

  const schedule = useMemo(
    () =>
      new Map(
        allProjects.map((p) => [
          p.id,
          {
            id: p.id,
            startDate: p.startDate,
            endDate: p.predictedEndDate,
            isPinned: p.isPinned || p.status === "completed" || p.status === "archived",
          },
        ]),
      ),
    [allProjects],
  );
  const scheduleDeps = useMemo(
    () =>
      dependencies.map((d) => ({
        sourceProjectId: d.sourceProjectId,
        targetProjectId: d.targetProjectId,
        type: d.type,
        lagDays: d.lagDays,
      })),
    [dependencies],
  );

  // Live preview with the same scheduler the server uses: while dragging, or while a
  // move is being checked / waiting for confirmation.
  const preview = useMemo((): ShiftResult | null => {
    let target: { id: number; start: ISODate; end: ISODate } | null = null;
    if (drag && drag.deltaDays !== 0) {
      const p = byId.get(drag.projectId)!;
      const range = drag.edge
        ? edgeRange(p.startDate, p.predictedEndDate, drag.edge, drag.deltaDays, cal)
        : moveRange(p.startDate, p.predictedEndDate, drag.deltaDays, cal);
      target = { id: p.id, ...range };
    } else if (move.held) {
      target = { id: move.held.projectId, start: move.held.startDate, end: move.held.predictedEndDate };
    }
    if (!target) return null;
    try {
      return previewMove(target.id, target.start, target.end, schedule, scheduleDeps, cal);
    } catch {
      return null;
    }
  }, [drag, move.held, byId, schedule, scheduleDeps, cal]);

  const display = (p: ProjectListItemDTO): DisplayDates => {
    const c = preview?.changes.get(p.id);
    return c ? { start: c.newStart, end: c.newEnd, shifted: true } : { start: p.startDate, end: p.predictedEndDate, shifted: false };
  };
  const conflictIds = new Set(preview?.conflicts.map((c) => c.projectId));

  const chainSourceId = chain?.sourceId ?? null;
  const chainTargets = useMemo(
    () => (chainSourceId === null ? null : projectChainTargets(chainSourceId, allProjects, dependencies)),
    [chainSourceId, allProjects, dependencies],
  );
  const chainTargeting: ChainTargeting = {
    anchor: () => (chainRun ? centreOf(`[data-project-chain-handle="${chainRun.sourceId}"]`) : null),
    targetAt: (p) => idUnder(p, "data-project-target"),
    // Snaps to the start of the bar's title strip (finish → start), or its end if it lies behind.
    snapPoint: (id, from) => {
      const bar = document.querySelector(`[data-project-bar="${id}"]`);
      if (!bar) return null;
      const r = bar.getBoundingClientRect();
      return { x: r.left + r.width / 2 >= from.x ? r.left : r.right, y: r.top + BAR_H / 2 };
    },
    canLink: (id) => chainTargets?.get(id) === null,
    scroller: () => scrollRef.current,
  };
  const nameOf = (id: number) => byId.get(id)?.name ?? "another project";

  function linkTo(targetId: number): Promise<"applied" | "cancelled"> {
    const sourceId = chainRun?.sourceId;
    setChain(null);
    if (sourceId === undefined) return Promise.resolve("cancelled");
    return linkProjects.mutateAsync({ successorId: targetId, predecessorId: sourceId }).then(
      (result) => {
        const shifted = result.changes.length;
        toast({
          message: `${nameOf(targetId)} now waits for ${nameOf(sourceId)}${shifted ? `, and ${shifted} project${shifted === 1 ? "" : "s"} moved` : ""}`,
          action: { label: "Undo", onClick: () => undo.mutate(result.batchId) },
        });
        return "applied" as const;
      },
      (err: unknown) => {
        toast({ message: errorMessage(err), tone: "error" });
        return "cancelled" as const;
      },
    );
  }

  function unlink(d: DependencyDTO) {
    unlinkProjects.mutate(
      { projectId: d.targetProjectId, dependencyId: d.id },
      {
        onSuccess: ({ batchId }) =>
          toast({
            message: `${nameOf(d.targetProjectId)} no longer waits for ${nameOf(d.sourceProjectId)}`,
            action: { label: "Undo", onClick: () => undo.mutate(batchId) },
          }),
        onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
      },
    );
  }

  // Each link's route as drawn, so a link that goes away (Remove link, the Dependencies card, an
  // undo) can break apart where it was; links that go with a project just disappear.
  const routes = new Map<number, { route: Point[]; projects: [number, number] }>();
  for (const d of dependencies) {
    const pred = byId.get(d.sourceProjectId);
    const succ = byId.get(d.targetProjectId);
    if (!pred || !succ || !layout.byId.has(pred.id) || !layout.byId.has(succ.id)) continue;
    const a = scale.bar(display(pred).start, display(pred).end);
    const b = scale.bar(display(succ).start, display(succ).end);
    const route = routeFor(d.type, {
      predX: a.x,
      predEnd: a.x + a.width,
      succX: b.x,
      succEnd: b.x + b.width,
      y1: layout.byId.get(pred.id)!.barCenter,
      y2: layout.byId.get(succ.id)!.barCenter,
    });
    routes.set(d.id, { route, projects: [pred.id, succ.id] });
  }
  const drawnRoutes = useRef(routes);
  const [breaks, setBreaks] = useState<{ key: number; path: Point[]; at: Point }[]>([]);
  useEffect(() => {
    const svg = bodyRef.current;
    // Hidden chains have nothing to break.
    if (reduced || hideChains || !svg) return;
    const ids = new Set(dependencies.map((d) => d.id));
    const r = svg.getBoundingClientRect();
    const toScreen = (p: Point) => ({ x: p.x + r.left, y: p.y + r.top });
    const broken = [...drawnRoutes.current]
      .filter(([id, link]) => !ids.has(id) && link.projects.every((pid) => byId.has(pid)))
      .map(([id, { route }]) => ({ key: performance.now() + id, path: samplePolyline(route, 3).map(toScreen), at: toScreen(pointAlong(route, 0.5)) }));
    if (broken.length > 0) setBreaks((all) => [...all, ...broken]);
    // Runs when the links change; the routes are read from the previous render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dependencies]);
  useEffect(() => {
    drawnRoutes.current = routes;
  });

  // Dropping a filter-bar chip on a project's label or bar: a Project tags chip tags it, a Members
  // chip adds that person as an editor. Neither looks at the move lock or starts a move.
  const projectTags = useProjectTags();
  const qc = useQueryClient();
  const addTag = useAddProjectTag();
  const addMember = useAddProjectMember();
  const [dropOver, setDropOver] = useState<number | null>(null);

  function applyChip(p: ProjectListItemDTO, chip: ChipDrag) {
    if (!canDropOnProject(p, chip.what)) return;
    if (chip.what === "tag") {
      const tag = projectTags.data?.find((t) => t.id === chip.id);
      if (!tag) return;
      if (p.tagIds.includes(tag.id)) {
        toast({ message: `${p.name} already has the tag ${tag.name}` });
        return;
      }
      addTag.mutate(
        { projectId: p.id, tagId: tag.id },
        {
          onSuccess: () => toast({ message: `Tagged ${p.name} with ${tag.name}` }),
          onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
        },
      );
      return;
    }
    const name = users.data?.find((u) => u.id === chip.id)?.displayName ?? "That person";
    const known = qc.getQueryData<{ userId: number }[]>(projectKeys.members(p.id));
    if (chip.id === p.ownerId || known?.some((m) => m.userId === chip.id)) {
      toast({ message: `${name} is already on ${p.name}` });
      return;
    }
    addMember.mutate(
      { projectId: p.id, userId: chip.id },
      {
        onSuccess: () => toast({ message: `Added ${name} to ${p.name} as an editor` }),
        onError: (err) => toast({ message: errorMessage(err), tone: "error" }),
      },
    );
  }

  // Handlers are created once per project and read the latest state through a ref, so memoised
  // rows don't re-render on every hover or pointer move.
  const latest = useRef({ drag, scale, move, byId, navigate, locked, isMobile, cal, chipDrag, applyChip });
  latest.current = { drag, scale, move, byId, navigate, locked, isMobile, cal, chipDrag, applyChip };

  const dropCache = useRef(new Map<number, DropHandlers>());
  const dropFor = (id: number): DropHandlers => {
    let h = dropCache.current.get(id);
    if (h) return h;
    const accepts = (e: { dataTransfer: DataTransfer | null }) => {
      const chip = latest.current.chipDrag ?? chipFromEvent(e);
      const p = latest.current.byId.get(id);
      return chip && p && canDropOnProject(p, chip.what) ? { chip, p } : null;
    };
    const over = (e: React.DragEvent) => {
      if (!accepts(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setDropOver(id);
    };
    h = {
      onDragEnter: over,
      onDragOver: over,
      onDragLeave: (e) => {
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
        setDropOver((o) => (o === id ? null : o));
      },
      onDrop: (e) => {
        const hit = accepts(e);
        setDropOver(null);
        if (!hit) return;
        e.preventDefault();
        onChipDrag(null);
        latest.current.applyChip(hit.p, hit.chip);
      },
    };
    dropCache.current.set(id, h);
    return h;
  };
  const dropState = (p: ProjectListItemDTO): DropState =>
    !chipDrag || !canDropOnProject(p, chipDrag.what) ? "none" : dropOver === p.id ? "over" : "target";

  const openProject = useCallback((projectId: number) => {
    void latest.current.navigate({ to: "/projects/$projectId", params: { projectId: String(projectId) } });
  }, []);
  const openPhase = useCallback(
    (projectId: number, phaseId: number) => {
      setPhaseToFocus(phaseId);
      openProject(projectId);
    },
    [setPhaseToFocus, openProject],
  );

  const handlerCache = useRef(new Map<number, BarHandlers>());
  const handlersFor = (id: number): BarHandlers => {
    let h = handlerCache.current.get(id);
    if (h) return h;
    const project = () => latest.current.byId.get(id)!;
    h = {
      onPointerDown: (e: PointerEvent<SVGGElement>) => {
        const p = project();
        if (latest.current.isMobile || latest.current.locked || latest.current.move.busy || e.button !== 0) return;
        // From here the bar takes the drag, so the roadmap doesn't scroll with it.
        if (refusesMove(p)) {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          refusedDrag.current = { projectId: id, originX: e.clientX, warned: false };
          return;
        }
        if (!canMoveBar(canReschedule(p), latest.current.locked)) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ projectId: id, originX: e.clientX, deltaDays: 0, moved: false });
      },
      onEdgePointerDown: (edge: BarEdge, e: PointerEvent<SVGRectElement>) => {
        const p = project();
        if (latest.current.isMobile || latest.current.locked || latest.current.move.busy || e.button !== 0) return;
        if (!canMoveBar(canReschedule(p), latest.current.locked)) return;
        // The edge takes the drag: the bar's own move doesn't start under it.
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ projectId: id, originX: e.clientX, deltaDays: 0, moved: false, edge });
      },
      onPointerMove: (e: PointerEvent<SVGGElement>) => {
        const { drag, scale } = latest.current;
        const refused = refusedDrag.current;
        if (refused?.projectId === id && !refused.warned && Math.abs(e.clientX - refused.originX) > 3) {
          refused.warned = true;
          latest.current.move.refuseMove(id);
        }
        if (drag?.projectId !== id) return;
        const dx = e.clientX - drag.originX;
        const deltaDays = scale.days(dx);
        const moved = drag.moved || Math.abs(dx) > 3;
        if (deltaDays !== drag.deltaDays || moved !== drag.moved) setDrag({ ...drag, deltaDays, moved });
      },
      onPointerUp: () => {
        // A refused drag ends where it began; it opens nothing if it travelled.
        if (refusedDrag.current?.projectId === id) {
          if (refusedDrag.current.warned) justDragged.current = true;
          refusedDrag.current = null;
        }
        const { drag, move } = latest.current;
        if (drag?.projectId !== id) return;
        setDrag(null);
        if (!drag.moved) return;
        justDragged.current = true;
        if (drag.deltaDays !== 0) {
          const p = project();
          const range = drag.edge
            ? edgeRange(p.startDate, p.predictedEndDate, drag.edge, drag.deltaDays, latest.current.cal)
            : moveRange(p.startDate, p.predictedEndDate, drag.deltaDays, latest.current.cal);
          void move.requestMove(p, range.start, range.end);
        }
      },
      onPointerCancel: () => {
        refusedDrag.current = null;
        setDrag(null);
      },
      onClick: () => {
        if (justDragged.current) {
          justDragged.current = false;
          return;
        }
        openProject(id);
      },
      onKeyDown: (e: KeyboardEvent<SVGGElement>) => {
        const p = project();
        const { move, locked } = latest.current;
        if (e.key === "Enter") openProject(id);
        if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !latest.current.isMobile && !locked && refusesMove(p)) {
          e.preventDefault();
          move.refuseMove(id);
          return;
        }
        if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !latest.current.isMobile && canMoveBar(canReschedule(p), locked) && !move.busy) {
          e.preventDefault();
          const step = (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 7 : 1);
          const { start, end } = moveRange(p.startDate, p.predictedEndDate, step, latest.current.cal);
          void move.requestMove(p, start, end);
        }
      },
      onPointerEnter: () => setHoverId(id),
      onPointerLeave: () => setHoverId((h) => (h === id ? null : h)),
      onFocus: () => setHoverId(id),
      onBlur: () => setHoverId((h) => (h === id ? null : h)),
    };
    handlerCache.current.set(id, h);
    return h;
  };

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

  // Sideways keyboard scrolling for the region: only when the region itself has focus,
  // so the arrow keys keep their meanings on the bars, labels and steppers inside it. The step is
  // instant — no smooth scroll, so there is nothing for prefers-reduced-motion to damp.
  function scrollWithKeys(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget) return;
    const page = Math.max(labelW, e.currentTarget.clientWidth - labelW);
    const dx =
      e.key === "ArrowLeft" ? -labelW
      : e.key === "ArrowRight" ? labelW
      : e.key === "PageUp" ? -page
      : e.key === "PageDown" ? page
      : null;
    if (dx === null) return;
    e.preventDefault();
    e.currentTarget.scrollBy({ left: dx });
  }

  // Drag to scroll: a mouse or pen drag on the timeline's empty space, or on a project while the
  // roadmap is locked, scrolls it both ways. A bar that takes the drag to move (unlocked) stops
  // the event before it gets here; controls such as buttons and the chain handles are left alone.
  // Touch scrolls natively. Once a drag has scrolled, the click it ends in opens nothing.
  const pan = useRef<{ pointerId: number; x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const panned = useRef(false);
  const [panning, setPanning] = useState(false);
  function startPan(e: PointerEvent<HTMLDivElement>) {
    panned.current = false;
    if (e.button !== 0 || e.pointerType === "touch" || chainRun) return;
    const target = e.target as Element;
    if (!target.closest("[data-timeline-pan]") || target.closest("button, a, input, [draggable='true'], [data-project-chain-handle]")) return;
    const el = e.currentTarget;
    pan.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false };
  }
  function movePan(e: PointerEvent<HTMLDivElement>) {
    const p = pan.current;
    if (!p || p.pointerId !== e.pointerId) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!p.moved) {
      if (Math.hypot(dx, dy) <= 3) return;
      p.moved = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      setPanning(true);
    }
    e.currentTarget.scrollLeft = p.left - dx;
    e.currentTarget.scrollTop = p.top - dy;
  }
  function endPan(e: PointerEvent<HTMLDivElement>) {
    const p = pan.current;
    if (!p || p.pointerId !== e.pointerId) return;
    pan.current = null;
    if (!p.moved) return;
    // The click this drag ends in follows in the same task; any later one goes through.
    panned.current = true;
    setTimeout(() => (panned.current = false), 0);
    setPanning(false);
  }
  function swallowPanClick(e: React.MouseEvent) {
    if (!panned.current) return;
    panned.current = false;
    e.stopPropagation();
    e.preventDefault();
  }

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
      className={`h-scroll relative flex-1 overflow-auto pb-3 ${drag?.moved || panning ? "cursor-grabbing select-none [&_*]:cursor-grabbing" : ""}`}
    >
      <div className="relative" style={{ width: labelW + scale.width, minHeight: "100%" }}>
        {/* Header */}
        <div className="sticky top-0 z-20 flex" style={{ height: HEADER_H }}>
          <div
            className={`sticky left-0 z-30 flex items-end border-r border-b border-zinc-700 bg-zinc-950 pb-2 text-xs font-medium tracking-wide text-zinc-400 uppercase ${labelSlide} ${
              labelColumn.collapsed ? "justify-center px-1" : "justify-between pr-2 pl-4"
            }`}
            style={{ width: labelW, minWidth: labelW }}
          >
            {!labelColumn.collapsed && <span className="truncate">Project</span>}
            <button
              type="button"
              onClick={toggleLabels}
              aria-expanded={!labelColumn.collapsed}
              aria-label={labelColumn.collapsed ? "Show project column" : "Collapse project column"}
              title={labelColumn.collapsed ? "Show project column" : "Collapse project column"}
              className="-mb-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-md text-zinc-500 normal-case transition-colors hover:bg-zinc-800 hover:text-zinc-200"
            >
              {labelColumn.collapsed ? <PanelLeftOpen size={14} aria-hidden /> : <PanelLeftClose size={14} aria-hidden />}
            </button>
            <LabelColumnHandle {...labelHandle} />
          </div>
          <svg data-timeline-pan width={scale.width} height={HEADER_H} className="shrink-0 cursor-grab border-b border-zinc-700 bg-zinc-950" aria-hidden>
            {periodBands.map((b) =>
              b.shaded ? <rect key={b.x} x={b.x} y={0} width={b.width} height={HEADER_H} className={GRID.band} /> : null,
            )}
            <line x1={0} x2={scale.width} y1={HEADER_ROW} y2={HEADER_ROW} className={GRID.minor} />
            {major.map((t) => (
              <g key={t.date}>
                <line x1={t.x} x2={t.x} y1={0} y2={HEADER_H} className={GRID.major} />
                <text x={t.x + 8} y={19} className="fill-zinc-100 text-[13px] font-semibold">
                  {t.label}
                </text>
              </g>
            ))}
            {minor.map((t) => (
              <g key={t.date}>
                <line x1={t.x} x2={t.x} y1={HEADER_ROW} y2={HEADER_H} className={GRID.minor} />
                <text x={t.x + 5} y={46} className="fill-zinc-400 text-[11px] tabular-nums">
                  {t.label}
                </text>
              </g>
            ))}
            <line x1={todayX} x2={todayX} y1={HEADER_ROW} y2={HEADER_H} className="stroke-indigo-400" strokeWidth={1.5} />
            {active && (
              <g>
                <rect
                  x={active.x}
                  y={HEADER_ROW + 4}
                  width={active.width}
                  height={HEADER_H - HEADER_ROW - 8}
                  rx={4}
                  fill={projectColor(active.project)}
                />
                <text
                  x={active.x + active.width / 2}
                  y={46}
                  textAnchor="middle"
                  className="fill-white text-[11px] font-semibold tabular-nums"
                >
                  {active.dates.start === active.dates.end
                    ? shortDate(active.dates.start)
                    : `${shortDate(active.dates.start)} – ${shortDate(active.dates.end)}`}
                </text>
              </g>
            )}
          </svg>
        </div>

        {/* Body */}
        <div className="flex">
          <div
            data-roadmap-labels
            className={`sticky left-0 z-10 border-r border-zinc-800 bg-zinc-950 ${labelSlide} ${labelColumn.collapsed ? "overflow-hidden" : ""}`}
            style={{ width: labelW, minWidth: labelW }}
          >
            {/* Collapsing swaps the labels for a dot per project; each set fades out before the other fades in. */}
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={labelColumn.collapsed ? "dots" : "labels"}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={crossFade}
              >
                {labelColumn.collapsed
                  ? projects.map((p) => (
                      <div key={p.id} className="flex justify-center pt-4" style={{ height: layout.byId.get(p.id)!.height }}>
                        <span aria-hidden title={p.name} className="size-2.5 rounded-full" style={{ backgroundColor: projectColor(p) }} />
                        <span className="sr-only">{p.name}</span>
                      </div>
                    ))
                  : projects.map((p) => {
              const row = layout.byId.get(p.id)!;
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
                    })}
              </motion.div>
            </AnimatePresence>
            <LabelColumnHandle {...labelHandle} focusable={false} />
          </div>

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

            {periodBands.map((b) =>
              b.shaded ? <rect key={`b${b.x}`} x={b.x} y={0} width={b.width} height={bodyHeight} className={GRID.band} /> : null,
            )}
            {minor.map((t) => (
              <line key={`m${t.date}`} x1={t.x} x2={t.x} y1={0} y2={bodyHeight} className={GRID.minor} />
            ))}
            {major.map((t) => (
              <line key={`M${t.date}`} x1={t.x} x2={t.x} y1={0} y2={bodyHeight} className={GRID.major} />
            ))}
            {layout.rows.map((row) => (
              <g key={`r${row.projectId}`}>
                {row.lines > 0 && (
                  <motion.rect
                    initial={false}
                    animate={{ y: row.phasesTop, height: row.height - (row.phasesTop - row.top) }}
                    transition={rowTransition}
                    x={0}
                    width={scale.width}
                    className="fill-zinc-50/[0.02]"
                  />
                )}
                <motion.line
                  initial={false}
                  animate={{ y1: row.top + row.height, y2: row.top + row.height }}
                  transition={rowTransition}
                  x1={0}
                  x2={scale.width}
                  className={GRID.row}
                />
              </g>
            ))}
            {activeRow && (
              <rect x={0} y={activeRow.top} width={scale.width} height={activeRow.height} className="fill-zinc-50/[0.03]" />
            )}

            <line x1={todayX} x2={todayX} y1={0} y2={bodyHeight} className="stroke-indigo-400" strokeWidth={1.5} strokeDasharray="4 4" />

            {active &&
              [active.x, active.x + active.width].map((x) => (
                <line
                  key={`guide${x}`}
                  x1={x}
                  x2={x}
                  y1={0}
                  y2={bodyHeight}
                  stroke={projectColor(active.project)}
                  strokeOpacity={0.7}
                  strokeDasharray="3 3"
                  pointerEvents="none"
                />
              ))}

            {/* Hidden chains fade out and stop taking the pointer; the links still hold the dates. */}
            <motion.g
              data-chains={hideChains ? "hidden" : "shown"}
              initial={false}
              animate={{ opacity: hideChains ? 0 : 1 }}
              transition={crossFade}
              style={{ pointerEvents: hideChains ? "none" : "auto" }}
            >
            {dependencies.map((d) => {
              const pred = byId.get(d.sourceProjectId);
              const succ = byId.get(d.targetProjectId);
              if (!pred || !succ || !layout.byId.has(pred.id) || !layout.byId.has(succ.id)) return null;
              const a = scale.bar(display(pred).start, display(pred).end);
              const b = scale.bar(display(succ).start, display(succ).end);
              return (
                <DependencyChain
                  key={d.id}
                  dependency={d}
                  predX={a.x}
                  predWidth={a.width}
                  succX={b.x}
                  succWidth={b.width}
                  y1={layout.byId.get(pred.id)!.barCenter}
                  y2={layout.byId.get(succ.id)!.barCenter}
                  instantly={drag !== null || paused}
                  onHover={(on) => hoverChain(d.id, on)}
                />
              );
            })}
            </motion.g>

            {projects.map((p) => {
              const row = layout.byId.get(p.id)!;
              const dates = display(p);
              const geometry = scale.bar(dates.start, dates.end);
              const original = scale.bar(p.startDate, p.predictedEndDate);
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

            {/* Chains: link glyphs, drop targets while one is dragged, and each linkable bar's handle. */}
            {!chain &&
              !hideChains &&
              dependencies.map((d) => {
                const pred = byId.get(d.sourceProjectId);
                const succ = byId.get(d.targetProjectId);
                const link = routes.get(d.id);
                if (!pred || !succ || !link || !canLinkProject(pred) || !canLinkProject(succ)) return null;
                const mid = pointAlong(link.route, 0.5);
                return (
                  <ChainLinkGlyph
                    key={`l${d.id}`}
                    x={mid.x}
                    y={mid.y}
                    transition={drag !== null ? instant : rowTransition}
                    visible={hoverLink === d.id}
                    onHover={(on) => hoverChain(d.id, on)}
                    label={`${succ.name} waits on ${pred.name}`}
                    onRemove={() => unlink(d)}
                  />
                );
              })}
            {chain &&
              projects.map((p) => {
                const reason = chainTargets?.get(p.id);
                if (reason === undefined || p.id === chain.sourceId) return null;
                const row = layout.byId.get(p.id)!;
                const g = scale.bar(display(p).start, display(p).end);
                const over = chain.overId === p.id;
                return (
                  <ProjectChainTarget
                    key={`t${p.id}`}
                    x={g.x}
                    y={row.barTop}
                    width={g.width}
                    height={blockHeight(row)}
                    state={reason === null ? (over ? "over" : "open") : over ? "blocked-over" : "blocked"}
                    label={reason === null ? `Waits on ${nameOf(chain.sourceId)}` : reason}
                  />
                );
              })}
            {/* Linking can shift dates, so the chain handles are only offered while unlocked, and
                not while the chains are hidden. */}
            {!drag?.moved &&
              !locked &&
              !hideChains &&
              projects.filter(canChainProject).map((p) => {
                const g = scale.bar(display(p).start, display(p).end);
                return (
                  <ProjectChainHandle
                    key={`h${p.id}`}
                    projectId={p.id}
                    name={p.name}
                    x={g.x + g.width}
                    y={layout.byId.get(p.id)!.barCenter}
                    transition={rowTransition}
                    active={chain?.sourceId === p.id}
                    chained={chainCount(p.id, dependencies)}
                    onStart={(pointer) => {
                      if (chainRun) return;
                      setChain({ sourceId: p.id, overId: null });
                      setChainRun({ key: Date.now(), sourceId: p.id, start: pointer });
                    }}
                  />
                );
              })}
          </svg>
        </div>
      </div>
      {chainRun && (
        <ChainDrag
          key={chainRun.key}
          sourceId={chainRun.sourceId}
          targeting={chainTargeting}
          start={chainRun.start}
          onOver={(overId) => setChain((c) => (c && c.overId !== overId ? { ...c, overId } : c))}
          onDrop={linkTo}
          onDone={() => {
            setChain(null);
            setChainRun(null);
          }}
        />
      )}
      {breaks.map((b) => (
        <ChainBreak key={b.key} path={b.path} at={b.at} tone="metal" onDone={() => setBreaks((all) => all.filter((x) => x !== b))} />
      ))}
    </div>
  );
}
