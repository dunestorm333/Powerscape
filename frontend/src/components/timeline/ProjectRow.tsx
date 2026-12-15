import type { ProjectListItemDTO } from "@powerscape/shared";
import { ChevronDown, ChevronRight, CircleCheck, CirclePlay, Construction, Lock, Pin, Tag, Users, X, type LucideIcon } from "lucide-react";
import { motion, type Transition } from "motion/react";
import { memo, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { instant, shiftTransition } from "../../lib/animations";
import type { BarEdge } from "../../lib/edgeMove";
import { isNeutralProject, NEUTRAL_DOT_CLASS, projectColor } from "../../lib/projectColor";
import type { TaskMember } from "../../lib/taskMembers";
import { fillWidth, progressText, type ScheduleStatus } from "../../lib/timelineProgress";
import { BAR_H, PHASE_ROW_H, ROW_H } from "../../lib/timelineRows";
import { errorMessage } from "../../api/client";
import { useProjectTags, useSetProjectTags } from "../../queries/useProjectTags";
import { useUiStore } from "../../stores/uiStore";
import { useMemberRemoval } from "../projects/RemoveMemberDialog";
import { Avatar } from "../projects/TaskRow";
import { TagChip } from "../tags/TagChip";
import { RESCHEDULE_NOTE } from "../../lib/reschedule";

/** Tag chips shown in an expanded label; a "+n" covers the rest. */
const MAX_TAGS = 2;

/** Member chips shown in an expanded label; a "+n" beside them covers the rest. */
const MAX_CHIPS = 6;
/** Chips that fit the label once each carries a remove button. */
const MAX_REMOVABLE_CHIPS = 2;
/** The width of a bar's start and end handles. */
const EDGE_W = 6;
/** Up to this many members are shown with their names; more than that shrinks to avatars so six fit the label. */
const MAX_NAMED = 2;

export interface BarHandlers {
  /** A drag from one of the bar's edge handles: moves that edge's date only. */
  onEdgePointerDown?: (edge: BarEdge, e: PointerEvent<SVGRectElement>) => void;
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

/** Drag events a project's label and bar listen to, to take a chip dropped from the roadmap's filter bar. */
export interface DropHandlers {
  onDragEnter: (e: DragEvent<Element>) => void;
  onDragOver: (e: DragEvent<Element>) => void;
  onDragLeave: (e: DragEvent<Element>) => void;
  onDrop: (e: DragEvent<Element>) => void;
}

/** "target": a chip is held and this project accepts it; "over": the chip is above it. "none" for a project that can't take it. */
export type DropState = "none" | "target" | "over";

/** Project tags and members are changed by the project's admins only. */
export const canAdminister = (p: { myRole: string; status: string }) => p.myRole === "admin" && p.status !== "archived";

export const canEdit = (p: { myRole: string; status: string }) => p.myRole !== "viewer" && p.status !== "archived";

/**
 * The label block left of a project's bar: toggle to show its phases, colour dot, title,
 * progress and up to two lines of description; when expanded, a summary below: who owns its
 * tasks and how many are done (the phases themselves are on the sub-bars).
 */
export const ProjectLabel = memo(function ProjectLabel({
  project: p,
  height,
  expanded,
  members,
  membersState,
  active,
  drop,
  dropState = "none",
  transition,
  onToggle,
  onOpen,
}: {
  project: ProjectListItemDTO;
  height: number;
  expanded: boolean;
  members: TaskMember[] | undefined;
  membersState: "loading" | "error" | "ready";
  active: boolean;
  drop?: DropHandlers;
  dropState?: DropState;
  transition: Transition;
  onToggle: (projectId: number) => void;
  onOpen: (projectId: number) => void;
}) {
  const summaryId = `timeline-summary-${p.id}`;
  const color = projectColor(p);
  const neutral = isNeutralProject(p);
  return (
    <motion.div
      layout="position"
      initial={false}
      animate={{ height }}
      transition={transition}
      data-project-label={p.id}
      data-drop={dropState === "none" ? undefined : dropState}
      {...drop}
      className={`overflow-hidden border-b border-zinc-800/70 ${active ? "bg-zinc-900" : ""} ${
        dropState === "over" ? "bg-indigo-500/20 ring-1 ring-indigo-400 ring-inset" : dropState === "target" ? "bg-indigo-500/5 ring-1 ring-indigo-400/30 ring-inset" : ""
      }`}
    >
      <div className="flex" style={{ height: ROW_H }}>
        <button
          type="button"
          onClick={() => onToggle(p.id)}
          aria-expanded={expanded}
          aria-controls={expanded ? summaryId : undefined}
          aria-label={`${expanded ? "Hide" : "Show"} phases of ${p.name}`}
          title={expanded ? "Hide phases" : "Show phases"}
          className="flex w-8 shrink-0 items-center justify-center text-zinc-500 hover:bg-zinc-900 hover:text-zinc-200"
        >
          <motion.span initial={false} animate={{ rotate: expanded ? 90 : 0 }} transition={transition} className="flex">
            <ChevronRight size={16} aria-hidden />
          </motion.span>
        </button>
        <button
          type="button"
          onClick={() => onOpen(p.id)}
          className="flex min-w-0 flex-1 flex-col justify-center gap-1 pr-4 text-left hover:bg-zinc-900"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={`size-2.5 shrink-0 rounded-full ${neutral ? NEUTRAL_DOT_CLASS : ""}`}
              data-neutral={neutral || undefined}
              style={{ background: color }}
            />
            <span className={`truncate font-medium ${p.status === "completed" ? "text-zinc-500" : ""}`}>{p.name}</span>
            {p.isPinned && <Pin size={12} className="shrink-0 text-zinc-500" aria-label="Pinned" />}
            {!canEdit(p) && <Lock size={12} className="shrink-0 text-zinc-600" aria-label="Read only" />}
            {p.progress.percent !== null && (
              <span className="ml-auto shrink-0 text-xs text-zinc-500 tabular-nums" aria-label={progressText(p.progress)}>
                {p.progress.percent}%
              </span>
            )}
          </span>
          {p.description.trim() !== "" && (
            <span className="line-clamp-2 pl-[18px] text-xs leading-tight text-zinc-500">{p.description}</span>
          )}
        </button>
      </div>
      {expanded && (
        <ul id={summaryId} className="pr-4 pl-10 text-xs text-zinc-400">
          <li className="flex min-w-0 items-center gap-2" style={{ height: PHASE_ROW_H }}>
            <Users size={14} className="shrink-0 text-zinc-500" aria-label="Members" />
            <MemberSummary projectId={p.id} ownerId={p.ownerId} members={members} state={membersState} canRemove={canAdminister(p)} />
          </li>
          <li className="flex min-w-0 items-center gap-2" style={{ height: PHASE_ROW_H }}>
            <Tag size={14} className="shrink-0 text-zinc-500" aria-label="Project tags" />
            <ProjectTagSummary projectId={p.id} tagIds={p.tagIds} primaryTagId={p.primaryTagId} canEdit={canAdminister(p)} />
          </li>
          <li className="flex items-center gap-2" style={{ height: PHASE_ROW_H }}>
            <CircleCheck size={14} className="shrink-0 text-zinc-500" aria-hidden />
            {p.progress.total === 0 ? (
              <span className="text-zinc-500">No tasks</span>
            ) : (
              <span className="tabular-nums">
                {p.progress.done} of {p.progress.total} tasks done
              </span>
            )}
          </li>
        </ul>
      )}
    </motion.div>
  );
});

/** The project's tags on one line, the primary first (marked with a crown); the rest sit behind a "+n" button. */
function ProjectTagSummary({ projectId, tagIds, primaryTagId, canEdit }: { projectId: number; tagIds: number[]; primaryTagId: number | null; canEdit: boolean }) {
  const { data: tags = [] } = useProjectTags();
  const setTags = useSetProjectTags();
  const toast = useUiStore((s) => s.toast);
  const byId = new Map(tags.map((t) => [t.id, t]));
  const ordered = [...tagIds].sort((a, b) => Number(b === primaryTagId) - Number(a === primaryTagId));
  const known = ordered.flatMap((id) => byId.get(id) ?? []);
  if (tagIds.length === 0) return <span className="text-zinc-500">No tags</span>;
  const chip = (t: (typeof known)[number]) => (
    <TagChip
      key={t.id}
      tag={t}
      primary={t.id === primaryTagId}
      onRemove={
        canEdit
          ? () => setTags.mutate({ projectId, tagIds: tagIds.filter((id) => id !== t.id) }, { onError: (err) => toast({ message: errorMessage(err), tone: "error" }) })
          : undefined
      }
    />
  );
  const shown = known.slice(0, MAX_TAGS);
  const rest = tagIds.length - shown.length;
  return (
    <span className="flex min-w-0 items-center gap-1 pr-1" title={known.map((t) => t.name).join(", ")}>
      <span className="flex min-w-0 items-center gap-1 overflow-hidden">{shown.map(chip)}</span>
      {rest > 0 && <LabelOverflow rest={rest} noun="tags">{known.map(chip)}</LabelOverflow>}
    </span>
  );
}

function MemberSummary({
  projectId,
  ownerId,
  members,
  state,
  canRemove,
}: {
  projectId: number;
  ownerId: number;
  members: TaskMember[] | undefined;
  state: "loading" | "error" | "ready";
  canRemove: boolean;
}) {
  const removal = useMemberRemoval(projectId, ownerId);
  if (state !== "ready" || !members) {
    return <span className="text-zinc-500">{state === "error" ? "Couldn't load members" : "Loading…"}</span>;
  }
  if (members.length === 0) return <span className="text-zinc-500">No members</span>;
  const title = members
    .map((m) => `${m.name}${m.isOwner ? " (owner)" : ""}, ${m.tasks} task${m.tasks === 1 ? "" : "s"}`)
    .join("; ");
  const maxChips = canRemove ? MAX_REMOVABLE_CHIPS : MAX_CHIPS;
  const rest = members.length - maxChips;
  const named = members.length <= MAX_NAMED;
  return (
    <span className="flex min-w-0 items-center gap-1.5 pr-1" title={title}>
      <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
      {members.slice(0, maxChips).map((m) => (
        // Owners get a gold border around their name.
        <span
          key={m.id}
          className={`flex min-w-0 items-center gap-1 rounded-full border py-px pl-px ${named ? "pr-2" : "shrink-0 pr-px"} ${
            m.isOwner ? "border-amber-400" : "border-zinc-700"
          }`}
          title={named ? undefined : `${m.name}${m.isOwner ? " (owner)" : ""}`}
        >
          <Avatar name={m.name} userId={m.id} />
          {named ? <span className="truncate">{m.name}</span> : <span className="sr-only">{m.name}</span>}
          {canRemove && !m.isOwner && (
            <button
              type="button"
              aria-label={`Remove ${m.name} from the project`}
              title={`Remove ${m.name} from the project`}
              onClick={() => removal.ask({ userId: m.id, name: m.name, tasks: m.tasks })}
              className="mr-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-700 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-400"
            >
              <X size={11} aria-hidden />
            </button>
          )}
        </span>
      ))}
      </span>
      {rest > 0 && <MemberOverflow members={members} rest={rest} canRemove={canRemove} onRemove={(m) => removal.ask({ userId: m.id, name: m.name, tasks: m.tasks })} />}
      <span className="sr-only">: {title}</span>
      {removal.dialog}
    </span>
  );
}

/**
 * The "+n" button of a label's chips. It opens a list of everything (in a portal, as the label
 * clips its contents), like the filters' overflow lists.
 */
function LabelOverflow({ rest, noun, children }: { rest: number; noun: string; children: ReactNode }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const open = at !== null;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!listRef.current?.contains(t) && !buttonRef.current?.contains(t)) setAt(null);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setAt(null);
    };
    const close = () => setAt(null);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`${rest} more ${noun}`}
        title={`${rest} more ${noun}`}
        onClick={() => {
          const r = buttonRef.current?.getBoundingClientRect();
          setAt(open || !r ? null : { left: r.left, top: r.bottom + 6 });
        }}
        className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-zinc-700 px-1.5 py-0.5 text-xs text-zinc-500 tabular-nums transition-colors hover:border-zinc-600 hover:text-zinc-200"
      >
        +{rest}
        <ChevronDown size={12} aria-hidden className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {at &&
        createPortal(
          <div
            ref={listRef}
            role="group"
            aria-label={`All ${noun}`}
            style={{ left: at.left, top: at.top }}
            className="fixed z-50 flex max-h-72 w-max max-w-64 flex-col items-start gap-1 overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-900 p-1.5 text-xs text-zinc-300 shadow-xl"
          >
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}

/** The overflow list of a label's member chips: everyone, with a remove button on each non-owner. */
function MemberOverflow({ members, rest, canRemove, onRemove }: { members: TaskMember[]; rest: number; canRemove: boolean; onRemove: (member: TaskMember) => void }) {
  return (
    <LabelOverflow rest={rest} noun="members">
      {members.map((m) => (
        <div key={m.id} className={`flex w-full items-center gap-2 rounded-full border py-px pr-2 pl-px ${m.isOwner ? "border-amber-400" : "border-zinc-700"}`}>
          <Avatar name={m.name} userId={m.id} />
          <span className="min-w-0 flex-1 truncate">
            {m.name}
            {m.isOwner ? " (owner)" : ""}
          </span>
          <span className="shrink-0 text-zinc-500 tabular-nums">{m.tasks}</span>
          {canRemove && !m.isOwner && (
            <button
              type="button"
              aria-label={`Remove ${m.name} from the project`}
              title={`Remove ${m.name} from the project`}
              onClick={() => onRemove(m)}
              className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-700 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-400"
            >
              <X size={11} aria-hidden />
            </button>
          )}
        </div>
      ))}
    </LabelOverflow>
  );
}

/**
 * A project's bar, filled to its overall progress (done ÷ all tasks across its phases), with a
 * "behind" badge when less is done than the share of its dates already elapsed.
 */
export const ProjectBar = memo(function ProjectBar({
  project: p,
  y,
  x,
  width,
  ghostX,
  ghostWidth,
  extendLeft = 0,
  trimRight = 0,
  extendRight = 0,
  conflict,
  dragging,
  following,
  shiftOrder,
  reduced,
  editable,
  locked,
  blockHeight,
  status,
  handlers,
  drop,
  dropState = "none",
}: {
  project: ProjectListItemDTO;
  y: number;
  x: number;
  width: number;
  ghostX: number | null;
  ghostWidth: number;
  /** Pixels left of `x` the project really started (it started early): drawn as a dotted outline before the bar. */
  extendLeft?: number;
  /** Pixels short of `x + width` the bar stops because the project was completed early (the rest of its plan is dotted). */
  trimRight?: number;
  /** Pixels right of `x + width` an uncompleted project runs on past its planned end (to today): drawn as a dotted outline after the bar. */
  extendRight?: number;
  conflict: boolean;
  /** Being dragged (moved past the click threshold). */
  dragging: boolean;
  /** Under the pointer for a drag: follows it without springing. */
  following: boolean;
  shiftOrder: number | undefined;
  reduced: boolean;
  /** The viewer may reschedule the project (its owner or an admin), so the bar can be dragged. */
  editable: boolean;
  /** The roadmap's move lock is on: the bar can be opened but not moved. */
  locked: boolean;
  /** BAR_H collapsed; the taller block over the phase rows when expanded. */
  blockHeight: number;
  status: ScheduleStatus;
  handlers: BarHandlers;
  drop?: DropHandlers;
  dropState?: DropState;
}) {
  const transition = following || reduced ? instant : shiftTransition(shiftOrder);
  // `x` and `width` are the planned dates (what a drag moves). The solid bar stops early on a project
  // completed early; time outside it (the rest of the plan, or an early start) is a dotted outline.
  // A completed project is solid over the days it really ran, early start included, so one done
  // before its plan even began still shows where the work happened.
  const done = p.status === "completed";
  const startedEarly = extendLeft > 0.5;
  const finishedEarly = trimRight > 0.5;
  const overdue = !finishedEarly && extendRight > 0.5;
  const solidX = done && startedEarly ? -extendLeft : 0;
  const solidEnd = width - (finishedEarly ? trimRight : 0);
  const solidW = Math.max(solidEnd - solidX, 0);
  const labelInside = solidW > 90;
  const color = projectColor(p);
  const neutral = isNeutralProject(p);
  const filled = fillWidth(solidW, p.progress);
  // Not started yet: drawn under construction, with diagonal stripes across its title strip.
  const planning = p.status === "planning";
  const stripesId = `bar-stripes-${p.id}`;
  // Completed: a finish-line check across its title strip, over the progress bar.
  const checksId = `bar-checks-${p.id}`;
  const StatusIcon = planning ? Construction : done ? CircleCheck : p.status === "active" ? CirclePlay : null;
  const showPercent = p.progress.percent !== null && solidW > 150;
  const clipId = `bar-clip-${p.id}`;
  const movable = editable && !locked;
  // The handles sit on the edges of a movable bar; a bar too narrow for two keeps only its move.
  const { onEdgePointerDown, ...barHandlers } = handlers;
  const showEdges = movable && onEdgePointerDown !== undefined && width >= 2 * EDGE_W + 8;
  const label = [
    `${p.name}, ${p.startDate} to ${p.predictedEndDate}`,
    planning ? "planning" : done ? "completed" : p.status === "active" ? "active" : null,
    startedEarly && p.actualStartDate ? `started early on ${p.actualStartDate}` : null,
    finishedEarly && p.actualEndDate ? `completed early on ${p.actualEndDate}` : null,
    overdue ? "still open past its planned end" : null,
    progressText(p.progress),
    status.reason ? `behind: ${status.reason}` : null,
    p.isPinned ? "pinned" : null,
    editable && locked ? "roadmap is locked" : null,
    !editable && canEdit(p) ? RESCHEDULE_NOTE.toLowerCase() : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <g>
      {ghostX !== null && (
        <rect
          x={ghostX}
          y={y}
          width={ghostWidth}
          height={blockHeight}
          rx={7}
          fill="none"
          stroke={color}
          strokeOpacity={0.5}
          strokeDasharray="4 3"
        />
      )}
      <motion.g
        role="listitem"
        data-project-target={p.id}
        tabIndex={0}
        aria-label={`${label}${movable ? ". Use arrow keys to move." : ""}`}
        initial={false}
        animate={{ x, y }}
        transition={transition}
        // An SVG group draws no outline, so its focus ring is the rect below (`bar-focus-ring`).
        className={`outline-none [&:focus-visible_.bar-focus-ring]:opacity-100 ${movable ? (dragging ? "cursor-grabbing" : "cursor-grab") : "cursor-pointer"}`}
        // Only a movable bar keeps touches for itself; otherwise a touch drag scrolls the roadmap.
        style={{ touchAction: movable ? "none" : undefined }}
        data-drop={dropState === "none" ? undefined : dropState}
        {...barHandlers}
        {...drop}
      >
        <title>{label}</title>
        <motion.g
          initial={false}
          animate={{ scale: dragging ? 1.03 : 1 }}
          transition={transition}
          whileHover={!reduced && !dragging ? { filter: "drop-shadow(0 4px 10px rgb(0 0 0 / 0.35)) brightness(1.06)" } : undefined}
          whileTap={!reduced && !dragging ? { filter: "brightness(1.12)" } : undefined}
          style={{ filter: dragging ? "drop-shadow(0 6px 12px rgb(0 0 0 / 0.5))" : undefined, transformOrigin: "center" }}
        >
          <defs>
            <clipPath id={clipId}>
              <motion.rect initial={false} animate={{ width: solidW, height: blockHeight }} transition={transition} rx={7} />
            </clipPath>
            {planning && (
              <pattern id={stripesId} width={10} height={10} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width={4} height={10} fill={color} fillOpacity={0.55} />
              </pattern>
            )}
            {done && (
              <pattern id={checksId} width={20} height={20} patternUnits="userSpaceOnUse">
                <rect width={10} height={10} fill="white" fillOpacity={0.22} />
                <rect x={10} y={10} width={10} height={10} fill="white" fillOpacity={0.22} />
              </pattern>
            )}
          </defs>
          <g>
            <motion.g initial={false} animate={{ x: solidX }} transition={transition}>
              {/* The whole bar (the focus view zooms out of this rect): the unfilled part. */}
              <motion.rect
                data-project-bar={p.id}
                data-neutral={neutral || undefined}
                initial={false}
                animate={{ width: solidW, height: blockHeight }}
                transition={transition}
                rx={7}
                fill={color}
                fillOpacity={done ? 0.32 : planning ? 0.22 : 0.42}
              />
              {planning && (
                <motion.rect
                  data-under-construction={p.id}
                  initial={false}
                  animate={{ width: solidW }}
                  transition={transition}
                  height={BAR_H}
                  clipPath={`url(#${clipId})`}
                  fill={`url(#${stripesId})`}
                  pointerEvents="none"
                />
              )}
              {/* The progress bar, along the top: the done share on the title strip only, so expanded phases
                  stay readable below it. Rounded at its leading end too, and full strength whatever the status. */}
              <motion.rect
                data-progress={p.id}
                initial={false}
                animate={{ width: filled }}
                transition={reduced ? instant : transition}
                height={BAR_H}
                rx={7}
                clipPath={`url(#${clipId})`}
                fill={color}
                fillOpacity={0.95}
                pointerEvents="none"
              />
              {done && (
                <motion.rect
                  data-finished={p.id}
                  initial={false}
                  animate={{ width: solidW }}
                  transition={transition}
                  height={BAR_H}
                  clipPath={`url(#${clipId})`}
                  fill={`url(#${checksId})`}
                  pointerEvents="none"
                />
              )}
              <motion.rect
                initial={false}
                animate={{ width: solidW, height: blockHeight }}
                transition={transition}
                rx={7}
                fill="none"
                // Every block gets a border in its own colour; pinned blocks swap it for a dashed
                // light one, and a conflict for a heavier red one.
                stroke={color}
                className={conflict ? "stroke-rose-400" : p.isPinned ? "stroke-zinc-50" : undefined}
                strokeOpacity={conflict ? 1 : p.isPinned ? 0.5 : done ? 0.8 : 0.9}
                strokeWidth={conflict ? 2 : 1.5}
                strokeDasharray={p.isPinned && !conflict ? "3 2" : neutral && !conflict ? "2 3" : undefined}
                pointerEvents="none"
              />
            </motion.g>
            {/* Completed early, the rest of the planned dates; or overdue, the days since the planned end:
                a dotted outline open on the bar's side. */}
            <motion.path
              data-planned-end={p.id}
              initial={false}
              animate={{
                d: outlinePath(solidEnd, overdue ? width + extendRight : width, blockHeight),
                opacity: finishedEarly || overdue ? 1 : 0,
              }}
              transition={transition}
              fill="none"
              stroke={color}
              strokeOpacity={0.7}
              strokeWidth={1.5}
              strokeDasharray="1 3"
              strokeLinecap="round"
              pointerEvents="none"
            />
            {/* Started early: the days before its planned start, as a dotted outline open on the bar's side. */}
            <motion.path
              data-actual-start={p.id}
              initial={false}
              animate={{ d: outlinePath(0, -extendLeft, blockHeight), opacity: startedEarly && solidX === 0 ? 1 : 0 }}
              transition={transition}
              fill="none"
              stroke={color}
              strokeOpacity={0.7}
              strokeWidth={1.5}
              strokeDasharray="1 3"
              strokeLinecap="round"
              pointerEvents="none"
            />
          </g>
        </motion.g>
        {/* The keyboard focus ring, just outside the bar; hidden until the bar has visible focus. */}
        <motion.rect
          aria-hidden
          className="bar-focus-ring stroke-indigo-400 opacity-0"
          y={-3}
          initial={false}
          animate={{ x: solidX - 3, width: solidW + 6, height: blockHeight + 6 }}
          transition={transition}
          rx={9}
          fill="none"
          strokeWidth={2}
          pointerEvents="none"
        />
        {labelInside ? (
          // The label is drawn twice: white over the solid (done) part and in the theme's text
          // colour over the pale (open) part, each clipped to its side, so it reads in both themes.
          <foreignObject x={solidX} y={0} width={solidW} height={BAR_H} pointerEvents="none">
            <div className="relative h-full text-xs font-semibold">
              <BarLabel name={p.name} icon={StatusIcon} percent={showPercent ? p.progress.percent : null} className="text-zinc-50" clip={`inset(0 0 0 ${filled}px)`} />
              <BarLabel name={p.name} icon={StatusIcon} percent={showPercent ? p.progress.percent : null} className="text-white" clip={`inset(0 ${solidW - filled}px 0 0)`} />
            </div>
          </foreignObject>
        ) : (
          <text x={width + (overdue ? extendRight : 0) + 8} y={BAR_H / 2 + 4} className="pointer-events-none fill-zinc-300 text-xs font-medium">
            {p.name}
            {p.progress.percent !== null ? ` · ${p.progress.percent}%` : ""}
          </text>
        )}
        {showEdges && onEdgePointerDown && (
          <>
            <EdgeHandle edge="start" x={0} height={blockHeight} onDown={onEdgePointerDown} />
            <EdgeHandle edge="end" x={width - EDGE_W} height={blockHeight} onDown={onEdgePointerDown} />
          </>
        )}
        {dropState !== "none" && (
          <rect
            x={solidX}
            width={solidW}
            height={blockHeight}
            rx={7}
            fill="none"
            className="stroke-indigo-400"
            strokeWidth={dropState === "over" ? 3 : 1.5}
            strokeOpacity={dropState === "over" ? 1 : 0.5}
            strokeDasharray={dropState === "over" ? undefined : "4 3"}
            pointerEvents="none"
          />
        )}
        {status.behind && <BehindBadge x={solidX + solidW - 4} y={-4} reason={status.reason} />}
      </motion.g>
    </g>
  );
});

/**
 * A dotted outline beside a bar, from the bar's edge at `from` out to `to` (either side): top,
 * rounded far end and bottom, with no side along the bar so it reads as its continuation. Always
 * the same commands, so it animates as it grows or shrinks.
 */
function outlinePath(from: number, to: number, height: number): string {
  const dir = to < from ? -1 : 1;
  const r = Math.max(0, Math.min(7, Math.abs(to - from), height / 2));
  const sweep = dir === 1 ? 1 : 0;
  return `M ${from} 0 H ${to - dir * r} A ${r} ${r} 0 0 ${sweep} ${to} ${r} V ${height - r} A ${r} ${r} 0 0 ${sweep} ${to - dir * r} ${height} H ${from}`;
}

/** A bar's edge handle: a thin strip on its start or end that drags that date. */
function EdgeHandle({
  edge,
  x,
  height,
  onDown,
}: {
  edge: BarEdge;
  x: number;
  height: number;
  onDown: (edge: BarEdge, e: PointerEvent<SVGRectElement>) => void;
}) {
  return (
    <rect
      data-edge-handle={edge}
      aria-hidden
      x={x}
      y={0}
      width={EDGE_W}
      height={height}
      rx={3}
      className="cursor-ew-resize fill-zinc-50 opacity-40 transition-opacity hover:opacity-80"
      onPointerDown={(e) => onDown(edge, e)}
    />
  );
}

function BarLabel({
  name,
  icon: Icon,
  percent,
  className,
  clip,
}: {
  name: string;
  /** Planning (under construction), active (under way) or completed. */
  icon: LucideIcon | null;
  percent: number | null;
  className: string;
  clip: string;
}) {
  return (
    <div className={`absolute inset-0 flex items-center gap-2 px-2.5 ${className}`} style={{ clipPath: clip }} aria-hidden>
      {Icon && <Icon size={13} className="-mr-0.5 shrink-0" />}
      <span className="truncate">{name}</span>
      {percent !== null && <span className="ml-auto shrink-0 tabular-nums">{percent}%</span>}
    </div>
  );
}

/** Small amber "!" badge; the tooltip says why. Decorative for screen readers (the owner's label says it). */
export function BehindBadge({ x, y, reason, size = 14 }: { x: number; y: number; reason: string | null; size?: number }) {
  const r = size / 2;
  return (
    <g transform={`translate(${x} ${y})`} className="pointer-events-auto">
      <title>{`Behind schedule: ${reason ?? ""}`}</title>
      <circle r={r} className="fill-amber-400 stroke-zinc-950" strokeWidth={1.5} />
      <text y={r * 0.55} textAnchor="middle" fill="#1c1917" className="text-[10px] font-bold" aria-hidden>
        !
      </text>
    </g>
  );
}
