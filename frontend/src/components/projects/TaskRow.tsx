import { useEffect, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { TASK_TITLE_MAX, type TaskDTO } from "@powerscape/shared";
import { Archive, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, ArrowDown, ArrowRight, ArrowUp, Bell, CornerDownRight, CornerUpRight, Copy, Ellipsis, Forward, GripVertical, Inbox, KanbanSquare, LayoutDashboard, Link2, Link2Off, MessageSquare, Milestone, Pencil, Pin, TextCursorInput, Trash2 } from "lucide-react";
import { canLinkMore } from "../../lib/linkSubtasks";
import { motion, useReducedMotion } from "motion/react";
import { isSubtaskDimmed } from "../../lib/kanbanFilters";
import { exactTime, relativeTime } from "../../lib/activity";
import { openBlockers } from "../../lib/blockers";
import { formatReminder } from "../../lib/reminder";
import { canNestInto, isMirrored } from "../../lib/nestTask";
import { subtaskDropIndex } from "../../lib/phaseCanvas";
import { subtaskSplit, subtaskSlot } from "../../lib/subtaskColumns";
import { resolveTags } from "../../lib/tags";
import { useMe } from "../../queries/useAuth";
import { useBoardScope } from "../../lib/boardScope";
import { useTags } from "../../queries/useTags";
import { useProfileColors } from "../../queries/useTeam";
import { contrastText } from "../../lib/color";
import { useUiStore } from "../../stores/uiStore";
import { InlineRename } from "../shared/InlineRename";
import { Menu, useContextMenu, type MenuEntry } from "../shared/Menu";
import { RichText } from "../shared/RichText";
import { TagChip } from "../tags/TagChip";
import { SUBTASK_DRAG_TYPE, TASK_DRAG_TYPE, useCanvas, type CanvasApi } from "./canvasContext";
import { PriorityPicker } from "./PriorityPicker";
import { startDragGhost, stopDragGhost } from "../../lib/dragGhost";
import { StatusStepper, SUBTASK_STEPS } from "./StatusStepper";
import { SubtaskArrow } from "./SubtaskArrow";
import { AddSubtaskRow } from "./TaskForm";
import { BlockedBadge, DueBadge } from "./TaskBadges";
import { BlockerHandle } from "./BlockerChains";
import { UnreadDot } from "./UnreadDot";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")).toUpperCase() || "?";
}

/** A member's initials, on their profile colour (grey for nobody or someone unknown). */
export function Avatar({ name, userId }: { name: string; userId?: number | null }) {
  const color = useProfileColors().get(userId ?? -1);
  return (
    <span
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-zinc-700 text-[9px] font-semibold text-zinc-100"
      style={color ? { backgroundColor: color, color: contrastText(color) } : undefined}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}

/** The menu items that move a task between the roadmap, the personal board and the backlog. */
function moveEntries(task: TaskDTO, c: CanvasApi): MenuEntry[] {
  const roadmap: MenuEntry = { label: "Move to roadmap…", icon: <Milestone size={14} />, onSelect: () => c.moveToRoadmap(task) };
  const board: MenuEntry = { label: "Move to Personal Board…", icon: <KanbanSquare size={14} />, onSelect: () => c.moveToBoard(task) };
  const team: MenuEntry = { label: "Move to Team Board", icon: <LayoutDashboard size={14} />, onSelect: () => c.moveToTeamBoard(task) };
  if (c.backlog) return [board, team, roadmap];
  if (c.personal) return [team, roadmap];
  return c.teamBoard ? [board, roadmap] : [board, team];
}

/**
 * The menu's Comment… entry: opens the task's sheet with the comment composer focused. Offered
 * to those who may comment (editors and above); the sheet has the composer for them too.
 */
function commentEntry(task: TaskDTO, c: CanvasApi): MenuEntry {
  return {
    label: "Comment…",
    icon: <MessageSquare size={14} />,
    onSelect: () => {
      useUiStore.getState().setComposeTaskId(task.id);
      c.openTask(task);
    },
  };
}

/**
 * The menu's Rename entry: turns the card's (or sub-task row's) title into a text field in place,
 * as a phase's name is renamed (see InlineRename). Offered only to those who can edit the task.
 */
function renameEntry(start: () => void): MenuEntry {
  return { label: "Rename", icon: <TextCursorInput size={14} />, onSelect: start };
}

/**
 * The link badge of a task whose sub-task list is shared with other tasks. Linked to one task, it
 * names that task and opens it. A root linked to several shows how many on a card (opening the
 * task itself, whose sheet lists them); with `each`, as in the sheet, one badge per linked task.
 */
export function LinkedBadge({ task, c, each = false }: { task: TaskDTO; c: CanvasApi; each?: boolean }) {
  if (task.linkRootId === null || task.linkedIds.length === 0) return null;
  if (task.linkedIds.length === 1 || each) {
    return (
      <>
        {task.linkedIds.map((id) => (
          <OneLinkBadge key={id} otherId={id} isRoot={id === task.linkRootId} c={c} />
        ))}
      </>
    );
  }
  const names = task.linkedIds.map((id) => c.findTask(id)?.title).filter((t): t is string => t !== undefined);
  const label = `Sub-tasks linked with ${task.linkedIds.length} tasks${names.length > 0 ? `: ${names.map((n) => `“${n}”`).join(", ")}` : ""}. Open this task to see them`;
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      data-linked-badge
      onClick={(e) => {
        e.stopPropagation();
        c.openTask(task);
      }}
      className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-full bg-indigo-500/15 px-1.5 py-0.5 text-[11px] font-medium text-indigo-300 ring-1 ring-inset ring-indigo-500/30 hover:bg-indigo-500/25"
    >
      <Link2 size={11} aria-hidden className="shrink-0" /> <span className="truncate">{task.linkedIds.length} linked tasks</span>
    </button>
  );
}

/** One linked task's badge: its title, opening it. `isRoot` marks the group's root (which takes more links). */
function OneLinkBadge({ otherId, isRoot, c }: { otherId: number; isRoot: boolean; c: CanvasApi }) {
  const scope = useBoardScope();
  const other = c.findTask(otherId);
  // On Personal Board a partner out of sight lives in a workspace the task came from.
  const away = !other && scope === "personal";
  const label = other
    ? `Sub-tasks linked with “${other.title}”${isRoot ? " (the root of the link)" : ""}. Open it`
    : away
      ? "Sub-tasks linked with a task in another workspace"
      : "Sub-tasks linked with another task";
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      data-linked-badge
      disabled={!other}
      onClick={(e) => {
        e.stopPropagation();
        if (other) c.openTask(other);
      }}
      className="inline-flex max-w-full items-center gap-1 rounded-full bg-indigo-500/15 px-1.5 py-0.5 text-[11px] font-medium text-indigo-300 ring-1 ring-inset ring-indigo-500/30 hover:bg-indigo-500/25 enabled:cursor-pointer"
    >
      <Link2 size={11} aria-hidden className="shrink-0" /> <span className="truncate">{other ? other.title : away ? "In another workspace" : "Linked"}</span>
    </button>
  );
}

/** The reminder on a card or sheet: bell and "12 Jan, 09:00", coloured when it is due or has passed. */
export function ReminderChip({ task }: { task: Pick<TaskDTO, "reminderAt" | "dueStatus" | "status"> }) {
  if (!task.reminderAt) return null;
  const tone = task.status === "done" ? "text-zinc-500" : task.dueStatus === "overdue" ? "text-rose-300" : task.dueStatus === "due_today" ? "text-amber-300" : "text-zinc-400";
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 tabular-nums ${tone}`} title={`Reminder: ${formatReminder(task.reminderAt)}`}>
      <Bell size={11} aria-hidden />
      <span className="sr-only">Reminder </span>
      {formatReminder(task.reminderAt)}
    </span>
  );
}

/** Shown on a card or sub-task row pinned for you; pinning itself is in the card's menu. */
function PinnedIndicator({ size }: { size: number }) {
  return (
    <span data-pinned-indicator title="Pinned for you" className="inline-flex shrink-0 p-0.5 text-red-400">
      <Pin size={size} role="img" aria-label="Pinned" fill="currentColor" />
    </span>
  );
}

/**
 * One card in a phase: a task with its title, status, tags, owner and sub-tasks. A task linked to
 * another (sharing its sub-task list) is still its own card and shows a link badge.
 */
export function TaskRow({
  task,
  index,
  count,
  blocked,
  subtasks,
}: {
  task: TaskDTO;
  /** Position among the phase's cards on screen, for Move up/down. */
  index: number;
  count: number;
  blocked: boolean;
  subtasks: ReadonlyMap<number, TaskDTO[]>;
}) {
  const c = useCanvas();
  const reduced = useReducedMotion() ?? false;
  // A press in the sub-task area holds the card still: only a sub-task's own handle moves something there.
  const [subPressed, setSubPressed] = useState(false);
  useUntilRelease(subPressed, () => setSubPressed(false));
  // While its title is being renamed the card holds still, so selecting text in the field can't drag it.
  const [renaming, setRenaming] = useState(false);
  const dragging = c.drag?.kind === "task" && c.drag.taskId === task.id;
  const selected = c.selectedTaskId === task.id;
  // In rows, a card with a second sub-task column is twice as wide (see subtaskSplit).
  const subCount = subtasks.get(task.id)?.length ?? 0;
  const wide = subtaskSplit(c.layout, subCount) !== null && !c.collapsedSubtasks.has(task.id);

  const hover = !reduced && c.canEdit
    ? { whileHover: { y: -2, scale: 1.005, boxShadow: "0 6px 16px rgb(0 0 0 / 0.25)" }, whileTap: { scale: 0.99 } }
    : {};

  return (
    <motion.li
      data-task-row={task.id}
      data-card-id={task.id}
      data-task-selected={selected ? "" : undefined}
      draggable={c.canEdit && !subPressed && !renaming}
      onDragStart={(e) => {
        // motion.li types `onDragStart` as its drag-gesture handler, but it forwards the native
        // `dragstart` event to the DOM when `draggable` is set; recover the real event here.
        const ev = e as unknown as DragEvent<HTMLLIElement>;
        ev.stopPropagation();
        // Copy is allowed so a drag narrowed to "copy" by a held modifier still drops.
        ev.dataTransfer.effectAllowed = "copyMove";
        ev.dataTransfer.setData(TASK_DRAG_TYPE, String(task.id));
        ev.dataTransfer.setData("text/plain", task.title);
        // Drawn by the page rather than the browser, so it can shrink to a small box near the dock.
        startDragGhost(ev.nativeEvent, ev.currentTarget, reduced);
        c.setDrag({ kind: "task", taskId: task.id, phaseId: task.phaseId });
      }}
      onDragEnd={() => {
        stopDragGhost();
        c.endDrag();
      }}
      {...hover}
      // The open task glows in the view's accent colour: its border alone can sit too close to the
      // project-tinted header to read as selected. A filter, not a shadow, so the hover shadow doesn't replace it.
      style={
        selected
          ? { filter: "drop-shadow(0 0 2px var(--color-indigo-400)) drop-shadow(0 0 12px var(--color-indigo-400))" }
          : undefined
      }
      className={`group overflow-hidden rounded-lg border-2 bg-zinc-900 transition-opacity ${
        c.layout === "rows" ? (wide ? "w-[36rem] shrink-0" : "w-72 shrink-0") : ""
      } ${
        selected ? "border-indigo-400" : "border-zinc-600 hover:border-zinc-500"
      } ${dragging ? "opacity-40" : ""} ${c.canEdit ? "cursor-grab active:cursor-grabbing" : ""}`}
    >
      <TaskSection
        task={task}
        index={index}
        count={count}
        blocked={blocked}
        subtasks={subtasks.get(task.id)}
        onSubtaskPress={() => setSubPressed(true)}
        renaming={renaming}
        setRenaming={setRenaming}
      />
    </motion.li>
  );
}

/** Runs `release` once the pointer is let go or a drag ends anywhere, while `active`. */
function useUntilRelease(active: boolean, release: () => void) {
  useEffect(() => {
    if (!active) return;
    window.addEventListener("pointerup", release);
    window.addEventListener("dragend", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("dragend", release);
    };
  }, [active, release]);
}

/** Makes an element take a filter chip dragged from the filter bar: it highlights while the chip is over it, and a drop assigns it to `task`. */
function useAssignTarget(task: TaskDTO) {
  const c = useCanvas();
  const [over, setOver] = useState(false);
  // Tags and priorities are for top-level tasks, so a sub-task row turns them away (not passing them to the card).
  const refusesTag = c.drag?.kind === "assign" && (c.drag.what === "tag" || c.drag.what === "priority") && task.parentId !== null;
  const active = c.canEdit && c.drag?.kind === "assign" && !refusesTag;
  return {
    over: over && active,
    handlers: {
      onDragOver: (e: DragEvent) => {
        if (refusesTag) {
          e.stopPropagation();
          e.dataTransfer.dropEffect = "none";
          return;
        }
        if (!active) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (e: DragEvent) => {
        if (refusesTag) {
          e.stopPropagation();
          return;
        }
        if (!active || c.drag?.kind !== "assign") return;
        e.preventDefault();
        e.stopPropagation();
        const drag = c.drag;
        setOver(false);
        c.endDrag();
        if (drag.what === "priority") c.setPriority(task, drag.priority);
        else c.assign(task, drag.what, drag.id);
      },
    },
  };
}

/** The card's content: header band (title, status, menu), details, and its sub-tasks. */
function TaskSection({
  task,
  index,
  count,
  blocked,
  subtasks = [],
  onSubtaskPress,
  renaming,
  setRenaming,
}: {
  task: TaskDTO;
  index: number;
  count: number;
  blocked: boolean;
  subtasks?: TaskDTO[];
  onSubtaskPress: () => void;
  /** The title is a text field being renamed (held by the card, which mustn't drag meanwhile). */
  renaming: boolean;
  setRenaming: (renaming: boolean) => void;
}) {
  const c = useCanvas();
  const folded = subtasks.length > 0 && c.collapsedSubtasks.has(task.id);
  const { data: allTags = [] } = useTags();
  const tags = resolveTags(task.tagIds, allTags);
  const done = task.status === "done";
  const owner = c.ownerName(task.ownerId);
  const me = useMe();
  // Pinned for you: flagged and yours (the sidebar's Pinned list).
  const pinnedForMe = task.isPinned && task.ownerId === me.id;
  const otherPhases = c.phases.filter((p) => p.id !== task.phaseId);
  const assignTarget = useAssignTarget(task);
  const subDrop = useSubtaskDrop(task, subtasks);
  // In rows, past a few sub-tasks the rest go in a second column beside the card (see subtaskSplit).
  const splitAt = folded ? null : subtaskSplit(c.layout, subtasks.length);
  const firstColumn = splitAt === null ? subtasks : subtasks.slice(0, splitAt);
  const secondColumn = splitAt === null ? [] : subtasks.slice(splitAt);
  const subtaskSlotFor = (sub: TaskDTO, i: number) => (
    <SubtaskSlot key={sub.id} line={subDrop.lineAt === i}>
      <SubtaskRow task={sub} index={i} count={subtasks.length} blocked={blocked} dimmed={isSubtaskDimmed(task, sub, c.filters)} />
    </SubtaskSlot>
  );
  const selected = c.selectedTaskId === task.id;

  const items: MenuEntry[] = [
    { label: "Open…", icon: <Pencil size={14} />, onSelect: () => c.openTask(task) },
    ...(c.canEdit ? [renameEntry(() => setRenaming(true))] : []),
    ...(c.canComment ? [commentEntry(task, c)] : []),
    ...(c.canEdit
      ? [
          // A completed task can't be pinned, but one still pinned can be unpinned.
          ...(task.status === "done" && !pinnedForMe
            ? []
            : [
                {
                  label: pinnedForMe ? "Unpin" : "Pin for you",
                  icon: <Pin size={14} />,
                  onSelect: () => c.setPinned(task, !pinnedForMe),
                },
              ]),
          { label: "Delegate…", icon: <Forward size={14} />, onSelect: () => c.delegate(task) },
          ...(task.isBacklog
            ? []
            : [{ label: "Move to backlog…", icon: <Inbox size={14} />, onSelect: () => c.moveToBacklog(task) }]),
        ]
      : []),
    ...(task.isBacklog
      ? []
      : [
          { heading: "Move" },
          { label: "Move up", icon: <ArrowUp size={14} />, disabled: index === 0, onSelect: () => c.moveTask(task, task.phaseId, index - 1) },
          {
            label: "Move down",
            icon: <ArrowDown size={14} />,
            disabled: index >= count - 1,
            onSelect: () => c.moveTask(task, task.phaseId, index + 1),
          },
          ...otherPhases.map((p) => ({
            label: `To ${p.name}`,
            icon: <ArrowRight size={14} />,
            onSelect: () => c.moveTask(task, p.id, Number.MAX_SAFE_INTEGER),
          })),
        ]),
    "separator",
    ...(c.canEdit
      ? [
          { label: "Duplicate", icon: <Copy size={14} />, onSelect: () => c.duplicateTask(task) },
          // A linked task shares its list, so it is unlinked before it can become a sub-task.
          ...(task.linkRootId === null
            ? [{ label: "Make sub-task of…", icon: <CornerDownRight size={14} />, onSelect: () => c.pickParent(task) }]
            : []),
          // Only an unlinked task or a link's root can be linked (again); unlinking the root unlinks everyone.
          ...(canLinkMore(task) ? [{ label: "Link sub-tasks…", icon: <Link2 size={14} />, onSelect: () => c.linkSubtasks(task) }] : []),
          ...(task.parentId === null && task.linkRootId !== null
            ? [
                {
                  label: task.linkRootId === task.id && task.linkedIds.length > 1 ? "Unlink all sub-tasks" : "Unlink sub-tasks",
                  icon: <Link2Off size={14} />,
                  onSelect: () => c.unlinkSubtasks(task),
                },
              ]
            : []),
          ...moveEntries(task, c),
        ]
      : []),
    ...(c.canEdit && task.parentId === null
      ? [{ label: "Archive task", icon: <Archive size={14} />, onSelect: () => c.archive(task) }]
      : []),
    { label: "Eliminate task…", icon: <Trash2 size={14} />, danger: true, onSelect: () => c.eliminate(task) },
  ];

  const contextMenu = useContextMenu(`Actions for ${task.title}`, items, c.canEdit);

  // The header's expand button opens or closes the whole board: every description, every sub-task list.
  const descriptionsOpen = c.descriptionsOpen;
  // The card's own expand button flips just this card's. The flip is dropped when the whole board
  // is expanded or collapsed, so every card follows the board again.
  const [flipped, setFlipped] = useState(false);
  const [boardOpen, setBoardOpen] = useState(descriptionsOpen);
  if (boardOpen !== descriptionsOpen) {
    setBoardOpen(descriptionsOpen);
    setFlipped(false);
  }
  const descriptionOpen = descriptionsOpen !== flipped;
  // The newest-comment line times itself against the render's clock, as the sheet's comments do.
  const now = Date.now();
  // The description opens the task's sheet, the same target as the title, scrolled to the
  // description and highlighting it, as the comment line does for its comment.
  const openFromDescription = (e: MouseEvent) => {
    // Links and images in the description keep their own clicks, and selecting text isn't a click.
    if (e.target instanceof Element && e.target.closest("a, button, img, [data-image-lightbox]")) return;
    if (window.getSelection()?.isCollapsed === false) return;
    c.openTask(task, "description");
  };
  // The card's own expand button opens or closes just this card: its description and its sub-tasks.
  // The header's button stays the board-wide control.
  const hasDescription = task.description.trim() !== "";
  const cardOpen = (!hasDescription || descriptionOpen) && (subtasks.length === 0 || !folded);
  const toggleCard = () => {
    const open = !cardOpen;
    setFlipped(open !== descriptionsOpen);
    if (subtasks.length > 0 && folded === open) c.toggleSubtasks(task.id);
  };

  // The badges row shows when any badge applies; the reminder then sits on it, or alone on its own row.
  const badgesShown = task.dueStatus !== null || openBlockers(task).length > 0 || task.linkRootId !== null;
  const bodyShown = task.description.trim() !== "" || (task.latestComment !== null && descriptionOpen) || badgesShown || task.reminderAt !== null;
  return (
    <div
      ref={subDrop.sectionRef}
      data-task-section={task.id}
      data-task-selected={selected ? "" : undefined}
      aria-current={selected ? "true" : undefined}
      {...assignTarget.handlers}
      onContextMenu={contextMenu.onContextMenu}
      className={`${splitAt !== null ? "flex " : ""}${selected ? "bg-indigo-500/10" : ""} ${assignTarget.over ? "bg-indigo-500/15 outline-2 -outline-offset-2 outline-indigo-400" : ""}`}
    >
      <div data-card-main className={splitAt !== null ? "w-72 shrink-0" : undefined}>
      {/* The header: title and status on a band tinted with the board's colour — the canvas is one
          project, or Personal Board wearing the user's own profile colour, so every card reads alike — set
          off from the details below. The description gets its own full-width row, so it isn't
          cramped beside the band's buttons. */}
      <div
        className="border-b-2 border-zinc-600 bg-zinc-800"
        style={
          c.projectColor
            ? {
                background: `color-mix(in oklab, ${c.projectColor} 22%, var(--color-zinc-800))`,
                borderBottomColor: `color-mix(in oklab, ${c.projectColor} 55%, var(--color-zinc-600))`,
              }
            : undefined
        }
      >
        <div className="flex items-start gap-1 px-2 pb-1 pt-2">
          {c.canEdit && <GripVertical size={14} className="mt-0.5 -ml-1 shrink-0 text-zinc-600 group-hover:text-zinc-400" aria-hidden />}
          <div className="flex min-w-0 flex-1 items-start gap-1.5">
            {/* Unread comments: a dot just before the title, on the title's first line. */}
            {task.hasUnreadComments && <UnreadDot surround={c.projectColor} className="mt-[9px]" />}
            <div className="min-w-0 flex-1">
              {renaming ? (
                <InlineRename
                  value={task.title}
                  label="Task title"
                  maxLength={TASK_TITLE_MAX}
                  className="input -my-1 px-2 py-1 font-bold leading-snug"
                  onSave={(next) => c.renameTask(task, next)}
                  onDone={() => setRenaming(false)}
                />
              ) : (
                <button
                  type="button"
                  data-task-open
                  aria-haspopup="dialog"
                  onClick={() => c.openTask(task)}
                  className={`block w-full text-left font-bold leading-snug break-words hover:text-indigo-300 ${done ? "text-zinc-500 line-through" : "text-zinc-100"}`}
                >
                  {task.title}
                </button>
              )}
            </div>
          </div>

          {(task.description.trim() || subtasks.length > 0) && (
            <button
              type="button"
              aria-expanded={cardOpen}
              aria-label={`${cardOpen ? "Collapse" : "Expand"} ${task.title}`}
              title={cardOpen ? "Collapse task" : "Expand task"}
              onClick={toggleCard}
              className="shrink-0 rounded p-0.5 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-100"
            >
              {cardOpen ? <ChevronsDownUp size={16} aria-hidden /> : <ChevronsUpDown size={16} aria-hidden />}
            </button>
          )}
          {pinnedForMe && <PinnedIndicator size={16} />}
          <BlockerHandle task={task} />
          {c.canEdit && (
            <Menu
              label={`Actions for ${task.title}`}
              trigger={<Ellipsis size={16} />}
              items={items}
              className="-mr-1 shrink-0 rounded p-0.5 text-zinc-500 opacity-70 hover:bg-zinc-800 hover:text-zinc-200 group-hover:opacity-100 focus-visible:opacity-100"
            />
          )}
        </div>
        {/* Status on the left; the owner and the priority flag anchored right on the same line. Only a
            card too narrow for them all wraps the owner and flag below. */}
        <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 pb-2 ${c.canEdit ? "pl-[22px] pr-[22px]" : "pl-2 pr-2"}`}>
          <StatusStepper
            status={task.status}
            disabled={!c.canEdit}
            lockedReason={blocked ? "This phase is waiting on another phase" : undefined}
            doneBlockedReason={subtasks.some((s) => s.status !== "done") ? "Complete all sub-tasks first" : undefined}
            label={`Status of ${task.title}`}
            onChange={(s) => c.setStatus(task, s)}
            showLabel={false}
          />
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <PriorityPicker priority={task.priority} disabled={!c.canEdit} label={`Priority of ${task.title}`} onChange={(p) => c.setPriority(task, p)} />
            {/* The owner shows as their badge; the name appears only while the pointer is over it. */}
            <span className="group/owner flex min-w-0 items-center gap-1.5" title={`Owner: ${owner}`}>
              <Avatar name={owner} userId={task.ownerId} />
              <span className="hidden max-w-[9rem] truncate text-xs text-zinc-400 group-hover/owner:inline">{owner}</span>
            </span>
          </div>
        </div>
        {/* Labels sit in the header, below the status row. */}
        {tags.length > 0 && (
          <ul aria-label="Tags" className={`flex min-w-0 flex-wrap gap-1 pb-2 pr-2 ${c.canEdit ? "pl-[22px]" : "pl-2"}`}>
            {tags.map((t) => (
              <li key={t.id} className="min-w-0 max-w-full">
                <TagChip tag={t} onRemove={c.canEdit ? () => c.removeTag(task, t.id) : undefined} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {/* The details below the band, on the card's plain surface: the description, the newest comment
          when expanded, then the due, blocked and linked badges and the reminder. */}
      {bodyShown && (
        <div className={`space-y-1.5 py-2 pr-2 ${c.canEdit ? "pl-[22px]" : "pl-2"}`}>
          {task.description.trim() && (
            // Four lines of the description, five on an expanded card. Clicking it opens the task's
            // sheet, like the title; the card's expand button is what expands it. On hover it gains a
            // border. The title button is the keyboard route to the sheet, so the box needs no focus of its own.
            <div
              data-task-description
              data-expanded={descriptionOpen ? "" : undefined}
              title="Open task"
              onClick={openFromDescription}
              className="-m-1 cursor-pointer rounded-md border border-transparent p-1 text-xs leading-snug break-words whitespace-pre-line text-zinc-400 transition-colors hover:border-zinc-600 hover:bg-zinc-800/40"
            >
              {/* The clamp sits on an unpadded inner box: padding on the clamped box itself would
                  let the top of the next line show through below the last one. */}
              <div className={descriptionOpen ? "line-clamp-5" : "line-clamp-4"}>
                <RichText text={task.description} />
              </div>
            </div>
          )}
          {task.latestComment !== null && descriptionOpen && (
            // Expanded card: the newest active comment of the thread, a few lines before it clamps.
            // Clicking opens the sheet at this very comment (the ?comment= deep link: it loads older pages
            // until the comment shows, scrolls to it and highlights it); mousing over the row highlights it
            // in the sheet's selection colours.
            <button
              type="button"
              data-task-comment-preview
              onClick={() => c.openTask(task, task.latestComment?.id)}
              title={task.latestComment.text}
              aria-label={`Latest comment by ${task.latestComment.authorName}. Open ${task.title} at this comment.`}
              className="-m-1 flex min-w-0 items-baseline gap-1.5 rounded-md p-1 text-left text-xs leading-snug text-zinc-400 transition-colors hover:bg-amber-500/15 hover:text-zinc-200 hover:ring-2 hover:ring-amber-400/60"
            >
              <MessageSquare size={12} aria-hidden className="shrink-0 text-zinc-500" />
              <span className="shrink-0 font-semibold text-zinc-300">{task.latestComment.authorName}</span>
              <span className="min-w-0 flex-1 line-clamp-3 break-words whitespace-pre-line">{task.latestComment.text}</span>
              <time dateTime={task.latestComment.createdAt} title={exactTime(task.latestComment.createdAt)} className="shrink-0 whitespace-nowrap text-zinc-500">
                {relativeTime(task.latestComment.createdAt, now)}
              </time>
            </button>
          )}
          {badgesShown && (
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <DueBadge task={task} />
                <BlockedBadge task={task} />
                <LinkedBadge task={task} c={c} />
              </div>
              <ReminderChip task={task} />
            </div>
          )}
          {!badgesShown && task.reminderAt !== null && (
            <div className="flex justify-end">
              <ReminderChip task={task} />
            </div>
          )}
        </div>
      )}
      {(subtasks.length > 0 || c.canEdit) && (
        <div
          data-subtask-area={task.id}
          onPointerDown={onSubtaskPress}
          data-subtask-drop={subDrop.nesting ? "" : undefined}
          {...subDrop.areaHandlers}
          className={`border-t border-zinc-700 py-2 pr-2 ${c.canEdit ? "pl-[22px]" : "pl-2"} ${
            subDrop.nesting ? "bg-indigo-500/10 outline-2 -outline-offset-2 outline-indigo-400" : ""
          }`}
        >
          {subDrop.nesting && (subtasks.length === 0 || folded) && (
            <p className="mb-1 text-xs text-indigo-300">Drop to make it a sub-task</p>
          )}
          {subtasks.length > 0 && (
            <button
              type="button"
              aria-expanded={!folded}
              onClick={() => c.toggleSubtasks(task.id)}
              className="mb-1 flex items-center gap-1 rounded text-xs text-zinc-400 hover:text-zinc-200"
            >
              {folded ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
              Sub-tasks ({subtasks.filter((s) => s.status === "done").length}/{subtasks.length})
            </button>
          )}
          {subtasks.length > 0 && !folded && (
            <ul data-subtask-list aria-label={`Sub-tasks of ${task.title}`} className="divide-y divide-zinc-700/70">
              {firstColumn.map((sub, i) => subtaskSlotFor(sub, i))}
              {secondColumn.length === 0 && subDrop.lineAt === subtasks.length && <SubtaskDropLine />}
            </ul>
          )}
          {!folded && <AddSubtaskRow parent={task} />}
        </div>
      )}
      </div>
      {splitAt !== null && (
        // The second column: the card's full height, set by the card's own column (this one takes no
        // height of its own), and the only part of the card that scrolls. The left padding sits
        // inside the scroll box so the rows' drag grips aren't clipped.
        <div
          data-subtask-column
          onPointerDown={onSubtaskPress}
          data-subtask-drop={subDrop.nesting ? "" : undefined}
          {...subDrop.areaHandlers}
          className={`relative min-w-0 flex-1 border-l border-zinc-700 ${subDrop.nesting ? "bg-indigo-500/10" : ""}`}
        >
          <ul
            data-subtask-list
            aria-label={`More sub-tasks of ${task.title}`}
            className={`absolute inset-0 divide-y divide-zinc-700/70 overflow-y-auto overscroll-contain py-2 pr-2 ${c.canEdit ? "pl-[22px]" : "pl-2"}`}
          >
            {secondColumn.map((sub, i) => subtaskSlotFor(sub, splitAt + i))}
            {subDrop.lineAt === subtasks.length && <SubtaskDropLine />}
          </ul>
        </div>
      )}
      {contextMenu.menu}
    </div>
  );
}

/**
 * A card's sub-task area as a drop target. A sub-task row dragged within its own list is reordered
 * (the rows' midpoints give the slot under the pointer, and a line shows where it would land). A
 * sub-task of another task, or another top-level card, dropped here becomes a sub-task of this task
 * at that slot (the area highlights; a card with no sub-tasks, or folded ones, takes it at the end).
 * Drags it can't take (the card itself, a linked card, a mirrored sub-task) pass through to the
 * phase, so a card dragged over its own sub-tasks still just moves.
 */
function useSubtaskDrop(parent: TaskDTO, subtasks: readonly TaskDTO[]) {
  const c = useCanvas();
  // The whole card section: its sub-task rows can be in two lists (the second column in rows).
  const sectionRef = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const d = c.drag;
  const moving = d && (d.kind === "task" || d.kind === "subtask") ? c.findTask(d.taskId) : undefined;
  const own = moving !== undefined && moving.parentId === parent.id;
  const accepts = c.canEdit && moving !== undefined && (own || canNestInto(moving, parent, c.tasks));
  const from = own ? subtasks.findIndex((s) => s.id === moving.id) : -1;
  const live = accepts && slot !== null;
  // The API's orderIndex: a reorder skips the dragged row; a newcomer goes in at the slot.
  const target = !live ? null : own ? (from === -1 ? null : subtaskDropIndex(from, slot)) : slot;
  const listShown = subtasks.length > 0 && !c.collapsedSubtasks.has(parent.id);
  return {
    sectionRef,
    // The line sits before the row at the slot, or after the last row; none when the drop wouldn't move it.
    lineAt: target === null || !listShown ? null : slot,
    nesting: live && !own,
    areaHandlers: {
      onDragOver: (e: DragEvent) => {
        if (!accepts) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        // Over this area the card isn't headed for a phase slot.
        if (c.drop) c.setDrop(null);
        // By the pointer's Y in one column; in rows' two-column grid, by the column it is over too.
        const rects = [...(sectionRef.current?.querySelectorAll<HTMLElement>("[data-subtask-list] > li > [data-subtask-row]") ?? [])].map((el) =>
          el.getBoundingClientRect(),
        );
        const next = listShown ? subtaskSlot(rects, { x: e.clientX, y: e.clientY }) : subtasks.length;
        if (slot !== next) setSlot(next);
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSlot(null);
      },
      onDrop: (e: DragEvent) => {
        if (!accepts || !moving) return;
        e.preventDefault();
        e.stopPropagation();
        const at = target;
        setSlot(null);
        c.endDrag();
        if (at === null) return;
        if (own) c.moveSubtask(moving, at);
        else c.nestTask(moving, parent, at);
      },
    },
  };
}

/** The drop indicator between sub-tasks: the phase lane's line, at sub-task size. */
function SubtaskDropLine() {
  return <li data-subtask-drop-line className="pointer-events-none my-0.5 h-0.5 rounded-full bg-indigo-400" aria-hidden />;
}

/** A sub-task row's slot in the list, with the drop line before it while a drag would land there. */
function SubtaskSlot({ line, children }: { line: boolean; children: ReactNode }) {
  return (
    <li className="list-none">
      {line && <div data-subtask-drop-line className="pointer-events-none my-0.5 h-0.5 rounded-full bg-indigo-400" aria-hidden />}
      {children}
    </li>
  );
}

/**
 * A sub-task under its parent: the To do / Done stepper, title, owner and a short menu. It drags
 * (by its row, with a grip shown on hover) only within its parent's list.
 */
function SubtaskRow({
  task,
  index,
  count,
  blocked,
  dimmed = false,
}: {
  task: TaskDTO;
  /** Position among its parent's sub-tasks, for Move up / Move down. */
  index: number;
  count: number;
  blocked: boolean;
  dimmed?: boolean;
}) {
  const c = useCanvas();
  const dragging = c.drag?.kind === "subtask" && c.drag.taskId === task.id;
  // A sub-task mirrored in a linked partner's list stays in its list until they are unlinked.
  const mirrored = isMirrored(task, c.tasks);
  const done = task.status === "done";
  const owner = c.ownerName(task.ownerId);
  const assignTarget = useAssignTarget(task);
  const selected = c.selectedTaskId === task.id;
  const me = useMe();
  const pinnedForMe = task.isPinned && task.ownerId === me.id;
  const [renaming, setRenaming] = useState(false);
  const items: MenuEntry[] = [
    { label: "Open…", icon: <Pencil size={14} />, onSelect: () => c.openTask(task) },
    ...(c.canEdit ? [renameEntry(() => setRenaming(true))] : []),
    ...(c.canComment ? [commentEntry(task, c)] : []),
    // A completed sub-task can't be pinned, but one still pinned can be unpinned.
    ...(c.canEdit && (!done || pinnedForMe)
      ? [{ label: pinnedForMe ? "Unpin" : "Pin for you", icon: <Pin size={14} />, onSelect: () => c.setPinned(task, !pinnedForMe) }]
      : []),
    ...(c.canEdit
      ? [
          { heading: "Move" },
          { label: "Move up", icon: <ArrowUp size={14} />, disabled: index <= 0, onSelect: () => c.moveSubtask(task, index - 1) },
          { label: "Move down", icon: <ArrowDown size={14} />, disabled: index >= count - 1, onSelect: () => c.moveSubtask(task, index + 1) },
        ]
      : []),
    "separator",
    ...(c.canEdit ? [{ label: "Duplicate", icon: <Copy size={14} />, onSelect: () => c.duplicateTask(task) }] : []),
    // Promoting a mirrored sub-task (its parent is a linked task) takes it out of every linked list.
    ...(c.canEdit && task.parentId !== null ? [{ label: "Make this a task", icon: <CornerUpRight size={14} />, onSelect: () => c.promoteTask(task) }] : []),
    ...(c.canEdit && task.parentId !== null && !mirrored
      ? [{ label: "Move to another task…", icon: <CornerDownRight size={14} />, onSelect: () => c.pickParent(task) }]
      : []),
    ...(c.canEdit ? [{ label: "Delegate…", icon: <Forward size={14} />, onSelect: () => c.delegate(task) }] : []),
    // Moved or archived on its own, it becomes a task of its own there (not while mirrored in a linked list).
    ...(c.canEdit && !mirrored
      ? [
          ...(c.backlog ? [] : [{ label: "Move to backlog…", icon: <Inbox size={14} />, onSelect: () => c.moveToBacklog(task) }]),
          ...moveEntries(task, c),
          { label: "Archive sub-task", icon: <Archive size={14} />, onSelect: () => c.archive(task) },
        ]
      : []),
    { label: "Delete sub-task", icon: <Trash2 size={14} />, danger: true, onSelect: () => c.deleteTask(task) },
  ];
  const contextMenu = useContextMenu(`Actions for ${task.title}`, items, c.canEdit);
  // The row drags only once its grip is pressed; the press ends with the pointer or the drag.
  const [gripHeld, setGripHeld] = useState(false);
  useUntilRelease(gripHeld, () => setGripHeld(false));
  return (
    <div
      data-task-row={task.id}
      data-subtask-row={task.id}
      onContextMenu={contextMenu.onContextMenu}
      data-task-selected={selected ? "" : undefined}
      aria-current={selected ? "true" : undefined}
      draggable={c.canEdit && gripHeld && !renaming}
      onDragStart={(e) => {
        // Its own drag, not the card's: the card (the outer draggable) must not start one too.
        e.stopPropagation();
        e.dataTransfer.effectAllowed = "copyMove";
        e.dataTransfer.setData(SUBTASK_DRAG_TYPE, String(task.id));
        e.dataTransfer.setData("text/plain", task.title);
        c.setDrag({ kind: "subtask", taskId: task.id, parentId: task.parentId!, phaseId: task.phaseId });
      }}
      onDragEnd={(e) => {
        e.stopPropagation();
        c.endDrag();
      }}
      {...assignTarget.handlers}
      className={`group/sub relative flex flex-wrap items-center gap-x-1 rounded-md py-1.5 pr-1 hover:bg-zinc-800/60 ${dimmed ? "opacity-45" : ""} ${
        dragging ? "opacity-40" : ""
      } ${selected ? "bg-indigo-500/15 outline-2 -outline-offset-2 outline-indigo-400/60" : ""} ${
        c.canEdit ? "cursor-grab active:cursor-grabbing" : ""
      } ${
        assignTarget.over ? "bg-indigo-500/15 outline-2 -outline-offset-2 outline-indigo-400" : ""
      }`}
    >
      {c.canEdit && (
        // The grip is the only way to drag a sub-task: pressing it arms the row.
        <GripVertical
          size={12}
          data-subtask-grip
          onPointerDown={() => setGripHeld(true)}
          className="absolute top-1/2 -left-[14px] -translate-y-1/2 cursor-grab text-zinc-600 opacity-0 group-hover/sub:opacity-100 active:cursor-grabbing"
          aria-hidden
        />
      )}
      <SubtaskArrow compact />
      <StatusStepper
        steps={SUBTASK_STEPS}
        status={task.status}
        disabled={!c.canEdit}
        lockedReason={blocked ? "This phase is waiting on another phase" : undefined}
        label={`Status of ${task.title}`}
        showLabel={false}
        size="sm"
        onChange={(s) => c.setStatus(task, s)}
      />
      {/* The sub-task's own unread comments; they don't put a dot on its parent. */}
      {task.hasUnreadComments && <UnreadDot surround={c.projectColor} />}
      {/* Status, then the owner and menu at the right; the title takes the row below, where it can wrap. */}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {pinnedForMe && <PinnedIndicator size={12} />}
        <span title={`Owner: ${owner}`}>
          <Avatar name={owner} userId={task.ownerId} />
        </span>
        {c.canEdit && (
          <Menu
            label={`Actions for ${task.title}`}
            trigger={<Ellipsis size={14} />}
            items={items}
            className="shrink-0 rounded p-0.5 text-zinc-500 opacity-70 hover:bg-zinc-800 hover:text-zinc-200 group-hover/sub:opacity-100 focus-visible:opacity-100"
          />
        )}
      </span>
      {renaming ? (
        // On the title's own line below the stepper, indented as the title is.
        <div className="order-last min-w-0 basis-full pt-1 pl-6">
          <InlineRename
            value={task.title}
            label="Sub-task title"
            maxLength={TASK_TITLE_MAX}
            className="input px-2 py-0.5 text-[13px]"
            onSave={(next) => c.renameTask(task, next)}
            onDone={() => setRenaming(false)}
          />
        </div>
      ) : (
        <button
          type="button"
          data-task-open
          aria-haspopup="dialog"
          onClick={() => c.openTask(task)}
          className={`order-last min-w-0 basis-full truncate pl-6 text-left text-[13px] hover:text-indigo-300 ${done ? "text-zinc-500 line-through" : "text-zinc-200"}`}
          title={task.title}
        >
          {task.title}
        </button>
      )}
      {contextMenu.menu}
    </div>
  );
}
