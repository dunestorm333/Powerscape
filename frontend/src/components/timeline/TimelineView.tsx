import { useNavigate } from "@tanstack/react-router";
import {
  addDays,
  defaultCalendar,
  previewMove,
  todayISO,
  type DependencyDTO,
  type ISODate,
  type ProjectListItemDTO,
  type ShiftResult,
} from "@powerscape/shared";
import { CalendarDays, Lock, LockOpen, Plus } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { useMoveProject } from "../../hooks/useMoveProject";
import { barSpring, instant } from "../../lib/animations";
import { canMoveBar } from "../../lib/moveLock";
import { scheduleStatus, type ScheduleStatus } from "../../lib/timelineProgress";
import { blockHeight, layoutRows, phasesWithTasks } from "../../lib/timelineRows";
import { bands, computeRange, Scale, shortDate, ticks, type Zoom } from "../../lib/timelineScale";
import { useMe } from "../../queries/useAuth";
import { usePhaseLists, type PhaseListState } from "../../queries/usePhases";
import { useUsers } from "../../queries/useTeam";
import { taskMembers } from "../../lib/taskMembers";
import { useProjectOwnerIds, useProjects } from "../../queries/useProjects";
import { useUiStore } from "../../stores/uiStore";
import { Button, ErrorText } from "../shared/ui";
import { DependencyArrow } from "./DependencyArrow";
import { BlockedHatch, PhaseSubBars } from "./PhaseSubBars";
import { canEdit, ProjectBar, ProjectLabel, type BarHandlers } from "./ProjectRow";

export const HEADER_H = 56;
const HEADER_ROW = 28;

// Grid colours as Tailwind classes, so they follow the light/dark palette (see styles/index.css).
const GRID = {
  band: "fill-zinc-50/[0.035]",
  major: "stroke-zinc-600",
  minor: "stroke-zinc-800",
  row: "stroke-zinc-800/70",
};
export const LABEL_W = 240;

interface DragState {
  projectId: number;
  originX: number;
  deltaDays: number;
  moved: boolean;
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
  const loadMoveLock = useUiStore((s) => s.loadMoveLock);
  const me = useMe();
  const move = useMoveProject();
  const scrollRef = useRef<HTMLDivElement>(null);
  const today = todayISO();

  // Expanded rows and the move lock are remembered per user in this browser; load them before the first paint.
  useLayoutEffect(() => {
    loadExpanded(me.id);
    loadMoveLock(me.id);
  }, [me.id, loadExpanded, loadMoveLock]);

  const projects = useMemo(() => data?.projects ?? [], [data]);
  const dependencies = useMemo(() => data?.dependencies ?? [], [data]);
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
      ) : (
        <TimelineCanvas
          scrollRef={scrollRef}
          projects={projects}
          dependencies={dependencies}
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

function TimelineControls({ onToday, onCreate }: { onToday: () => void; onCreate: () => void }) {
  const zoom = useUiStore((s) => s.zoom);
  const setZoom = useUiStore((s) => s.setZoom);
  const locked = useUiStore((s) => s.moveLocked);
  const toggleMoveLock = useUiStore((s) => s.toggleMoveLock);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-6 py-3">
      <div>
        <h1 className="text-lg font-semibold">Roadmap</h1>
        <p className="text-xs text-zinc-500">
          {locked
            ? "Roadmap locked. Unlock it to move projects."
            : "Drag a project to reschedule it. Dependent projects follow."}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <div role="radiogroup" aria-label="Zoom" className="flex rounded-md border border-zinc-800 bg-zinc-900 p-0.5">
          {(["week", "month", "quarter"] as Zoom[]).map((z) => (
            <button
              key={z}
              type="button"
              role="radio"
              aria-checked={zoom === z}
              onClick={() => setZoom(z)}
              className={`relative rounded px-3 py-1 text-xs font-medium capitalize transition-colors ${zoom === z ? "text-zinc-50" : "text-zinc-400 hover:text-zinc-200"}`}
            >
              {zoom === z && <motion.span layoutId="zoom-pill" className="absolute inset-0 rounded bg-zinc-700" transition={barSpring} />}
              <span className="relative">{z}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-pressed={locked}
          onClick={toggleMoveLock}
          title={locked ? "Unlock project moves" : "Lock project moves to avoid accidental drags"}
          className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
            locked
              ? "border-indigo-400/60 bg-indigo-500/15 text-indigo-200"
              : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
          }`}
        >
          {locked ? <Lock size={14} aria-hidden /> : <LockOpen size={14} aria-hidden />}
          {locked ? "Locked" : "Lock moves"}
        </button>
        <Button onClick={onToday}>Today</Button>
        <Button variant="primary" onClick={onCreate}>
          <Plus size={14} /> New project
        </Button>
      </div>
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
  dependencies,
  scale,
  zoom,
  today,
  move,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  projects: ProjectListItemDTO[];
  dependencies: DependencyDTO[];
  scale: Scale;
  zoom: Zoom;
  today: ISODate;
  move: ReturnType<typeof useMoveProject>;
}) {
  const navigate = useNavigate();
  const reduced = useReducedMotion() ?? false;
  const shiftOrder = useUiStore((s) => s.shiftOrder);
  const expanded = useUiStore((s) => s.expandedProjects);
  const toggleExpanded = useUiStore((s) => s.toggleExpanded);
  const setPhaseToFocus = useUiStore((s) => s.setPhaseToFocus);
  const locked = useUiStore((s) => s.moveLocked);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hoverId, setHoverId] = useState<number | null>(null);
  const justDragged = useRef(false);

  const byId = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  // Phases load only for expanded projects (one cached query each, shared with the focus view).
  const expandedIds = useMemo(() => projects.filter((p) => expanded.has(p.id)).map((p) => p.id), [projects, expanded]);
  const phaseStates = usePhaseLists(expandedIds);
  const phaseLists = useMemo(() => new Map(expandedIds.map((id, i) => [id, phaseStates[i]])), [expandedIds, phaseStates]);
  const users = useUsers();
  const ownerIds = useProjectOwnerIds(expandedIds);
  // Each expanded project's owners and task owners, from the phase lists already loaded for the sub-bars.
  const members = useMemo(
    () =>
      new Map(
        expandedIds.map((id, i) => {
          const tasks = phaseLists.get(id)?.data?.tasks;
          const owners = ownerIds[i];
          return [id, tasks && owners && users.data ? taskMembers(tasks, users.data, owners) : undefined];
        }),
      ),
    [expandedIds, phaseLists, ownerIds, users.data],
  );

  // Every vertical position below comes from this layout.
  const layout = useMemo(
    () =>
      layoutRows(
        projects.map((p) => p.id),
        (id) => (expanded.has(id) ? phasesWithTasks(phaseLists.get(id)?.data?.phases ?? []).length || 1 : null),
      ),
    [projects, expanded, phaseLists],
  );

  const statuses = useMemo(
    () =>
      new Map(
        projects.map((p) => [
          p.id,
          p.status === "completed" || p.status === "archived"
            ? NOT_BEHIND
            : scheduleStatus({ startDate: p.startDate, endDate: p.predictedEndDate }, p.progress, today, defaultCalendar),
        ]),
      ),
    [projects, today],
  );

  const schedule = useMemo(
    () =>
      new Map(
        projects.map((p) => [
          p.id,
          {
            id: p.id,
            startDate: p.startDate,
            endDate: p.predictedEndDate,
            isPinned: p.isPinned || p.status === "completed" || p.status === "archived",
          },
        ]),
      ),
    [projects],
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
      target = { id: p.id, start: addDays(p.startDate, drag.deltaDays), end: addDays(p.predictedEndDate, drag.deltaDays) };
    } else if (move.held) {
      target = { id: move.held.projectId, start: move.held.startDate, end: move.held.predictedEndDate };
    }
    if (!target) return null;
    try {
      return previewMove(target.id, target.start, target.end, schedule, scheduleDeps, defaultCalendar);
    } catch {
      return null;
    }
  }, [drag, move.held, byId, schedule, scheduleDeps]);

  const display = (p: ProjectListItemDTO): DisplayDates => {
    const c = preview?.changes.get(p.id);
    return c ? { start: c.newStart, end: c.newEnd, shifted: true } : { start: p.startDate, end: p.predictedEndDate, shifted: false };
  };
  const conflictIds = new Set(preview?.conflicts.map((c) => c.projectId));

  // Handlers are created once per project and read the latest state through a ref, so memoised
  // rows don't re-render on every hover or pointer move.
  const latest = useRef({ drag, scale, move, byId, navigate, locked });
  latest.current = { drag, scale, move, byId, navigate, locked };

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
        if (!canMoveBar(canEdit(p), latest.current.locked) || latest.current.move.busy || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ projectId: id, originX: e.clientX, deltaDays: 0, moved: false });
      },
      onPointerMove: (e: PointerEvent<SVGGElement>) => {
        const { drag, scale } = latest.current;
        if (drag?.projectId !== id) return;
        const dx = e.clientX - drag.originX;
        const deltaDays = scale.days(dx);
        const moved = drag.moved || Math.abs(dx) > 3;
        if (deltaDays !== drag.deltaDays || moved !== drag.moved) setDrag({ ...drag, deltaDays, moved });
      },
      onPointerUp: () => {
        const { drag, move } = latest.current;
        if (drag?.projectId !== id) return;
        setDrag(null);
        if (!drag.moved) return;
        justDragged.current = true;
        if (drag.deltaDays !== 0) {
          const p = project();
          void move.requestMove(p, addDays(p.startDate, drag.deltaDays), addDays(p.predictedEndDate, drag.deltaDays));
        }
      },
      onPointerCancel: () => setDrag(null),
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
        if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && canMoveBar(canEdit(p), locked) && !move.busy) {
          e.preventDefault();
          const step = (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 7 : 1);
          void move.requestMove(p, addDays(p.startDate, step), addDays(p.predictedEndDate, step));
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

  const rowTransition = reduced ? instant : barSpring;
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

  return (
    <div ref={scrollRef} data-timeline-scroll className={`relative flex-1 overflow-auto ${drag?.moved ? "cursor-grabbing select-none" : ""}`}>
      <div className="relative" style={{ width: LABEL_W + scale.width, minHeight: "100%" }}>
        {/* Header */}
        <div className="sticky top-0 z-20 flex" style={{ height: HEADER_H }}>
          <div
            className="sticky left-0 z-30 flex items-end border-r border-b border-zinc-700 bg-zinc-950 px-4 pb-2 text-xs font-medium tracking-wide text-zinc-400 uppercase"
            style={{ width: LABEL_W, minWidth: LABEL_W }}
          >
            Project
          </div>
          <svg width={scale.width} height={HEADER_H} className="shrink-0 border-b border-zinc-700 bg-zinc-950" aria-hidden>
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
                  fill={active.project.colorTag}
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
          <div className="sticky left-0 z-10 border-r border-zinc-800 bg-zinc-950" style={{ width: LABEL_W, minWidth: LABEL_W }}>
            {projects.map((p) => {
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
                  transition={rowTransition}
                  onToggle={toggleExpanded}
                  onOpen={openProject}
                />
              );
            })}
          </div>

          <svg width={scale.width} height={bodyHeight} className="shrink-0" role="list" aria-label="Project timeline">
            <defs>
              <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0,0 L8,4 L0,8 z" className="fill-zinc-500" />
              </marker>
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
                  stroke={active.project.colorTag}
                  strokeOpacity={0.7}
                  strokeDasharray="3 3"
                  pointerEvents="none"
                />
              ))}

            {dependencies.map((d) => {
              const pred = byId.get(d.sourceProjectId);
              const succ = byId.get(d.targetProjectId);
              if (!pred || !succ) return null;
              const a = scale.bar(display(pred).start, display(pred).end);
              const b = scale.bar(display(succ).start, display(succ).end);
              return (
                <DependencyArrow
                  key={d.id}
                  dependency={d}
                  predX={a.x}
                  predWidth={a.width}
                  succX={b.x}
                  succWidth={b.width}
                  y1={layout.byId.get(pred.id)!.barCenter}
                  y2={layout.byId.get(succ.id)!.barCenter}
                  instantly={drag !== null || reduced}
                />
              );
            })}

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
                    reduced={reduced}
                    editable={canEdit(p)}
                    locked={locked}
                    blockHeight={blockHeight(row)}
                    status={statuses.get(p.id)!}
                    handlers={handlersFor(p.id)}
                  />
                  {expanded.has(p.id) && (
                    <PhaseSubBars
                      projectName={p.name}
                      color={p.colorTag}
                      phases={state?.data && phasesWithTasks(state.data.phases)}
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
          </svg>
        </div>
      </div>
    </div>
  );
}
