import { useNavigate } from "@tanstack/react-router";
import {
  addDays,
  defaultCalendar,
  previewMove,
  todayISO,
  type DependencyDTO,
  type ISODate,
  type ProjectDTO,
  type ShiftResult,
} from "@powerscape/shared";
import { CalendarDays, Lock, Pin, Plus } from "lucide-react";
import { motion, type Transition } from "motion/react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { useMoveProject } from "../../hooks/useMoveProject";
import { barSpring, instant, shiftTransition } from "../../lib/animations";
import { bands, computeRange, Scale, shortDate, ticks, type Zoom } from "../../lib/timelineScale";
import { useProjects } from "../../queries/useProjects";
import { useUiStore } from "../../stores/uiStore";
import { Button, ErrorText } from "../shared/ui";

const ROW_H = 96;
const BAR_H = 44;
const BAR_Y = (ROW_H - BAR_H) / 2;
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

interface BarHandlers {
  onPointerDown: (e: PointerEvent<SVGGElement>) => void;
  onPointerMove: (e: PointerEvent<SVGGElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onClick: () => void;
  onKeyDown: (e: KeyboardEvent<SVGGElement>) => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onFocus: () => void;
  onBlur: () => void;
}

const canEdit = (p: ProjectDTO) => p.myRole !== "viewer" && p.status !== "archived";

export function TimelineView() {
  const { data, isLoading, error } = useProjects();
  const zoom = useUiStore((s) => s.zoom);
  const setCreateOpen = useUiStore((s) => s.setCreateProjectOpen);
  const move = useMoveProject();
  const scrollRef = useRef<HTMLDivElement>(null);
  const today = todayISO();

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
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-6 py-3">
      <div>
        <h1 className="text-lg font-semibold">Roadmap</h1>
        <p className="text-xs text-zinc-500">Drag a project to reschedule it. Dependent projects follow.</p>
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
        <Button onClick={onToday}>Today</Button>
        <Button variant="primary" onClick={onCreate}>
          <Plus size={14} /> New project
        </Button>
      </div>
    </div>
  );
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
  projects: ProjectDTO[];
  dependencies: DependencyDTO[];
  scale: Scale;
  zoom: Zoom;
  today: ISODate;
  move: ReturnType<typeof useMoveProject>;
}) {
  const navigate = useNavigate();
  const shiftOrder = useUiStore((s) => s.shiftOrder);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hoverId, setHoverId] = useState<number | null>(null);
  const justDragged = useRef(false);

  const byId = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const rowOf = useMemo(() => new Map(projects.map((p, i) => [p.id, i])), [projects]);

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

  const display = (p: ProjectDTO): DisplayDates => {
    const c = preview?.changes.get(p.id);
    return c ? { start: c.newStart, end: c.newEnd, shifted: true } : { start: p.startDate, end: p.predictedEndDate, shifted: false };
  };
  const conflictIds = new Set(preview?.conflicts.map((c) => c.projectId));

  const openProject = (p: ProjectDTO) => navigate({ to: "/projects/$projectId", params: { projectId: String(p.id) } });

  const pointerHandlers = (p: ProjectDTO): BarHandlers => ({
    onPointerDown: (e: PointerEvent<SVGGElement>) => {
      if (!canEdit(p) || move.busy || e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ projectId: p.id, originX: e.clientX, deltaDays: 0, moved: false });
    },
    onPointerMove: (e: PointerEvent<SVGGElement>) => {
      if (drag?.projectId !== p.id) return;
      const dx = e.clientX - drag.originX;
      const deltaDays = scale.days(dx);
      const moved = drag.moved || Math.abs(dx) > 3;
      if (deltaDays !== drag.deltaDays || moved !== drag.moved) setDrag({ ...drag, deltaDays, moved });
    },
    onPointerUp: () => {
      if (drag?.projectId !== p.id) return;
      setDrag(null);
      if (!drag.moved) return;
      justDragged.current = true;
      if (drag.deltaDays !== 0) {
        void move.requestMove(p, addDays(p.startDate, drag.deltaDays), addDays(p.predictedEndDate, drag.deltaDays));
      }
    },
    onPointerCancel: () => setDrag(null),
    onClick: () => {
      if (justDragged.current) {
        justDragged.current = false;
        return;
      }
      openProject(p);
    },
    onKeyDown: (e: KeyboardEvent<SVGGElement>) => {
      if (e.key === "Enter") openProject(p);
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && canEdit(p) && !move.busy) {
        e.preventDefault();
        const step = (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 7 : 1);
        void move.requestMove(p, addDays(p.startDate, step), addDays(p.predictedEndDate, step));
      }
    },
    onPointerEnter: () => setHoverId(p.id),
    onPointerLeave: () => setHoverId((id) => (id === p.id ? null : id)),
    onFocus: () => setHoverId(p.id),
    onBlur: () => setHoverId((id) => (id === p.id ? null : id)),
  });

  const { major, minor } = ticks(scale, zoom);
  const periodBands = bands(major, scale.width);
  const bodyHeight = projects.length * ROW_H;
  const todayX = scale.x(today);

  // The hovered, focused or dragged bar's dates, shown on the header with guide lines.
  const activeProject = byId.get(drag?.projectId ?? hoverId ?? -1);
  const active = activeProject
    ? { project: activeProject, dates: display(activeProject), ...scale.bar(display(activeProject).start, display(activeProject).end) }
    : null;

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
            {projects.map((p) => (
              <motion.button
                layout
                transition={barSpring}
                key={p.id}
                type="button"
                onClick={() => openProject(p)}
                className={`flex w-full flex-col justify-center gap-1 border-b border-zinc-800/70 px-4 text-left hover:bg-zinc-900 ${active?.project.id === p.id ? "bg-zinc-900" : ""}`}
                style={{ height: ROW_H }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: p.colorTag }} />
                  <span className={`truncate font-medium ${p.status === "completed" ? "text-zinc-500" : ""}`}>{p.name}</span>
                  {p.isPinned && <Pin size={12} className="shrink-0 text-zinc-500" aria-label="Pinned" />}
                  {!canEdit(p) && <Lock size={12} className="shrink-0 text-zinc-600" aria-label="Read only" />}
                </span>
                {p.description.trim() !== "" && (
                  <span className="line-clamp-3 pl-[18px] text-xs leading-tight text-zinc-500">{p.description}</span>
                )}
              </motion.button>
            ))}
          </div>

          <svg width={scale.width} height={bodyHeight} className="shrink-0" role="list" aria-label="Project timeline">
            <defs>
              <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0,0 L8,4 L0,8 z" className="fill-zinc-500" />
              </marker>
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
            {projects.map((_, i) => (
              <line key={`r${i}`} x1={0} x2={scale.width} y1={(i + 1) * ROW_H} y2={(i + 1) * ROW_H} className={GRID.row} />
            ))}
            {active && (
              <rect x={0} y={rowOf.get(active.project.id)! * ROW_H} width={scale.width} height={ROW_H} className="fill-zinc-50/[0.03]" />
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
              return (
                <DependencyArrow
                  key={d.id}
                  dependency={d}
                  pred={scale.bar(display(pred).start, display(pred).end)}
                  succ={scale.bar(display(succ).start, display(succ).end)}
                  predRow={rowOf.get(pred.id)!}
                  succRow={rowOf.get(succ.id)!}
                  instantly={drag !== null}
                />
              );
            })}

            {projects.map((p, i) => {
              const dates = display(p);
              const geometry = scale.bar(dates.start, dates.end);
              const original = scale.bar(p.startDate, p.predictedEndDate);
              const isDragging = drag?.projectId === p.id;
              return (
                <ProjectBar
                  key={p.id}
                  project={p}
                  row={i}
                  x={geometry.x}
                  width={geometry.width}
                  ghost={dates.shifted ? original : null}
                  conflict={conflictIds.has(p.id)}
                  dragging={isDragging && drag.moved}
                  transition={isDragging ? instant : shiftTransition(shiftOrder.get(p.id))}
                  editable={canEdit(p)}
                  handlers={pointerHandlers(p)}
                />
              );
            })}
          </svg>
        </div>
      </div>
    </div>
  );
}

function ProjectBar({
  project: p,
  row,
  x,
  width,
  ghost,
  conflict,
  dragging,
  transition,
  editable,
  handlers,
}: {
  project: ProjectDTO;
  row: number;
  x: number;
  width: number;
  ghost: { x: number; width: number } | null;
  conflict: boolean;
  dragging: boolean;
  transition: Transition;
  editable: boolean;
  handlers: BarHandlers;
}) {
  const y = row * ROW_H + BAR_Y;
  const labelInside = width > 90;
  return (
    <g>
      {ghost && (
        <rect
          x={ghost.x}
          y={y}
          width={ghost.width}
          height={BAR_H}
          rx={7}
          fill="none"
          stroke={p.colorTag}
          strokeOpacity={0.5}
          strokeDasharray="4 3"
        />
      )}
      <motion.g
        role="listitem"
        tabIndex={0}
        aria-label={`${p.name}, ${p.startDate} to ${p.predictedEndDate}${p.isPinned ? ", pinned" : ""}${editable ? ". Use arrow keys to move." : ""}`}
        initial={false}
        animate={{ x, y }}
        transition={transition}
        className={`outline-none ${editable ? (dragging ? "cursor-grabbing" : "cursor-grab") : "cursor-pointer"}`}
        style={{ touchAction: "none" }}
        {...handlers}
      >
        <motion.rect
          data-project-bar={p.id}
          initial={false}
          animate={{ width, scale: dragging ? 1.03 : 1 }}
          transition={transition}
          height={BAR_H}
          rx={7}
          fill={p.colorTag}
          fillOpacity={p.status === "completed" ? 0.35 : 0.88}
          className={conflict ? "stroke-rose-400" : p.isPinned ? "stroke-zinc-50" : "stroke-transparent"}
          strokeOpacity={conflict ? 1 : 0.5}
          strokeWidth={conflict ? 2 : 1}
          strokeDasharray={p.isPinned && !conflict ? "3 2" : undefined}
          style={{ filter: dragging ? "drop-shadow(0 6px 12px rgb(0 0 0 / 0.5))" : undefined, transformOrigin: "center" }}
        />
        {labelInside ? (
          <foreignObject x={0} y={0} width={width} height={BAR_H} pointerEvents="none">
            <div className="flex h-full items-center truncate px-2.5 text-xs font-semibold text-white">{p.name}</div>
          </foreignObject>
        ) : (
          <text x={width + 8} y={BAR_H / 2 + 4} className="pointer-events-none fill-zinc-300 text-xs font-medium">
            {p.name}
          </text>
        )}
      </motion.g>
    </g>
  );
}

function DependencyArrow({
  dependency: d,
  pred,
  succ,
  predRow,
  succRow,
  instantly,
}: {
  dependency: DependencyDTO;
  pred: { x: number; width: number };
  succ: { x: number; width: number };
  predRow: number;
  succRow: number;
  instantly: boolean;
}) {
  const y1 = predRow * ROW_H + ROW_H / 2;
  const y2 = succRow * ROW_H + ROW_H / 2;
  const predEnd = pred.x + pred.width;
  const succEnd = succ.x + succ.width;
  let path: string;
  if (d.type === "SS") {
    const c = 24;
    path = `M ${pred.x} ${y1} C ${pred.x - c} ${y1}, ${succ.x - c} ${y2}, ${succ.x - 1} ${y2}`;
  } else if (d.type === "FF") {
    const c = 24;
    path = `M ${predEnd} ${y1} C ${predEnd + c} ${y1}, ${succEnd + c} ${y2}, ${succEnd + 1} ${y2}`;
  } else {
    const c = Math.max(20, Math.min(80, Math.abs(succ.x - predEnd) / 2 + 16));
    path = `M ${predEnd} ${y1} C ${predEnd + c} ${y1}, ${succ.x - c} ${y2}, ${succ.x - 1} ${y2}`;
  }
  return (
    <motion.path
      initial={false}
      animate={{ d: path }}
      transition={instantly ? instant : barSpring}
      fill="none"
      className="stroke-zinc-500"
      strokeWidth={1.5}
      markerEnd="url(#arrow)"
    >
      <title>{`${d.type}${d.lagDays ? ` ${d.lagDays > 0 ? "+" : ""}${d.lagDays}d` : ""}`}</title>
    </motion.path>
  );
}
