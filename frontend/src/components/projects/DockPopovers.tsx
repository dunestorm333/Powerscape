import type { PhaseDTO, ProjectListItemDTO, TaskDTO } from "@powerscape/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, CornerDownRight } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useId, useLayoutEffect, useState, type DragEvent, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { errorMessage } from "../../api/client";
import { endpoints } from "../../api/endpoints";
import { crossFade, pageIn } from "../../lib/animations";
import { nestRefusal, type DockDestination } from "../../lib/dockLosses";
import { invalidateActivity } from "../../queries/useActivity";
import { invalidateMoves, personalProjectKey, useMoveToBoard, useMoveToRoadmap, useMoveToTeamBoard } from "../../queries/usePersonalBoard";
import { phaseKeys } from "../../queries/usePhases";
import { projectKeys } from "../../queries/useProjects";
import { teamBoardKey } from "../../queries/useTeamBoard";
import { useUiStore } from "../../stores/uiStore";

/** The dock targets that open a picker of destinations. */
export type PickerTarget = "mine" | "team" | "roadmap";

/** Where a dock button sits on screen, measured again on resize and once the dock has settled. */
function useAnchorRect(el: HTMLElement | null): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => setRect(el.getBoundingClientRect());
    measure();
    // The dock grows a little when a drag starts; measure again once that transition is over.
    const settle = window.setTimeout(measure, 250);
    window.addEventListener("resize", measure);
    return () => {
      window.clearTimeout(settle);
      window.removeEventListener("resize", measure);
    };
  }, [el]);
  return el ? rect : null;
}

/** A box `width` wide centred above `rect`, kept inside the viewport with an 8px margin. */
function placeAbove(rect: DOMRect, width: number) {
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const w = Math.min(width, vw - 16);
  const left = Math.min(Math.max(rect.left + rect.width / 2 - w / 2, 8), vw - 8 - w);
  return { left, width: w, bottom: vh - rect.top + 10, maxHeight: Math.max(rect.top - 18, 140) };
}

function usePopIn() {
  const reduce = useReducedMotion();
  return {
    initial: reduce ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.97 },
    animate: { opacity: 1, y: 0, scale: 1 },
    exit: reduce ? { opacity: 0, transition: crossFade } : { opacity: 0, y: 6, scale: 0.97, transition: crossFade },
    transition: reduce ? crossFade : pageIn,
  };
}

function LossList({ lines, refused }: { lines: string[]; refused?: string | null }) {
  if (refused) return <p className="text-amber-300">{refused}</p>;
  if (lines.length === 0) return <p className="text-zinc-500">Nothing is lost</p>;
  return (
    <ul className="space-y-1">
      {lines.map((line) => (
        <li key={line} className="flex gap-1.5 text-zinc-200">
          <span aria-hidden className="mt-[5px] size-1 shrink-0 rounded-full bg-amber-400" />
          <span className="min-w-0 break-words">{line}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The "what you'd lose" note above a dock button a card is dragged close to: every change the
 * drop would make to that card. It never takes the pointer, so the drag passes through to the button.
 */
export function LossPopup({ anchor, label, lines }: { anchor: HTMLElement | null; label: string; lines: string[] }) {
  const rect = useAnchorRect(anchor);
  const pop = usePopIn();
  if (!rect) return null;
  const place = placeAbove(rect, 288);
  return createPortal(
    <motion.div
      {...pop}
      role="status"
      aria-live="polite"
      data-dock-losses
      style={{ left: place.left, bottom: place.bottom, width: place.width, maxHeight: place.maxHeight }}
      className="pointer-events-none fixed z-[60] origin-bottom overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-900/95 p-2.5 text-xs shadow-xl shadow-black/50 backdrop-blur"
    >
      <p className="mb-1.5 truncate text-[11px] font-semibold tracking-wide text-zinc-400 uppercase" title={label}>
        {label}
      </p>
      <LossList lines={lines} />
    </motion.div>,
    document.body,
  );
}

/**
 * Runs the picker's drops: a column of a board, a roadmap phase, or nesting under a roadmap task.
 * Called by the dock, which outlives the picker, so a failed move still shows its error.
 */
export function usePickerMoves() {
  const qc = useQueryClient();
  const toast = useUiStore((s) => s.toast);
  const toMine = useMoveToBoard();
  const toTeam = useMoveToTeamBoard();
  const toRoadmap = useMoveToRoadmap();
  const fail = (err: unknown) => toast({ message: errorMessage(err), tone: "error" });
  const refresh = () => void Promise.all([invalidateMoves(qc), invalidateActivity(qc)]);
  return {
    board: (which: "mine" | "team", task: TaskDTO, phaseId: number) =>
      which === "mine"
        ? toMine.mutate({ id: task.id, input: { phaseId } }, { onError: fail })
        : toTeam.mutate({ id: task.id, input: { phaseId } }),
    phase: (task: TaskDTO, project: ProjectListItemDTO, phaseId: number) =>
      toRoadmap.mutate({ id: task.id, projectName: project.name, input: { projectId: project.id, phaseId } }, { onError: fail }),
    /**
     * Moves the card into the parent's phase, then nests it there; when nesting fails the move is
     * undone, so the card never ends up half moved. Undo reverses both.
     */
    nest: async (task: TaskDTO, project: ProjectListItemDTO, parent: TaskDTO) => {
      try {
        const moved = await endpoints.moveTaskToRoadmap(task.id, { projectId: project.id, phaseId: parent.phaseId });
        let nested: { batchId: string };
        try {
          nested = await endpoints.nestTask(task.id, { parentId: parent.id });
        } catch (err) {
          if (moved.batchId) await endpoints.undo(moved.batchId).catch(() => undefined);
          throw err;
        }
        toast({
          message: `“${task.title}” is now a sub-task of “${parent.title}” in ${project.name}`,
          action: {
            label: "Undo",
            onClick: () =>
              void endpoints
                .undo(nested.batchId)
                .then(() => (moved.batchId ? endpoints.undo(moved.batchId) : undefined))
                .catch(fail)
                .finally(refresh),
          },
        });
      } catch (err) {
        fail(err);
      } finally {
        refresh();
      }
    },
  };
}

export type PickerMoves = ReturnType<typeof usePickerMoves>;

/** Whether the card (with its sub-tasks) would be started work landing in a blocked phase. */
function blockedFor(phase: PhaseDTO, task: TaskDTO, tasks: readonly TaskDTO[], nesting: boolean): string | null {
  if (!phase.isBlocked) return null;
  const started = nesting ? task.status === "done" : task.status !== "todo" || tasks.some((t) => t.parentId === task.id && t.status !== "todo");
  if (!started) return null;
  const waiting = phase.waitingOn.length > 0 ? ` (waiting on ${phase.waitingOn.join(", ")})` : "";
  return `“${phase.name}” is blocked${waiting}, so only To-do tasks can go there`;
}

interface Hint {
  title: string;
  lines: string[];
  refused?: string | null;
}

/** One destination row: hovering it shows what the drop would change; rows with `onDrop` take the card. */
function PickItem({
  label,
  group,
  active,
  refused,
  onOver,
  onDrop,
  children,
}: {
  label: string;
  group: string;
  active: boolean;
  refused?: string | null;
  onOver: () => void;
  onDrop?: () => void;
  children?: ReactNode;
}) {
  const reduce = useReducedMotion();
  const takes = onDrop !== undefined && !refused;
  return (
    <li
      data-picker-item={label}
      aria-disabled={refused ? true : undefined}
      title={refused ? `${label}: ${refused}` : label}
      onDragOver={(e) => {
        e.stopPropagation();
        onOver();
        if (!takes) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      }}
      onDrop={(e) => {
        e.stopPropagation();
        if (!takes) return;
        e.preventDefault();
        onDrop();
      }}
      className={`relative flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs ${
        refused ? "text-zinc-500" : active ? "text-white" : "text-zinc-300"
      }`}
    >
      {active && (
        <motion.span
          layoutId={reduce ? undefined : `dock-pick-${group}`}
          transition={pageIn}
          aria-hidden
          className={`absolute inset-0 rounded-lg ${refused ? "bg-zinc-800/60" : "bg-indigo-500/25 ring-1 ring-indigo-400/60"}`}
        />
      )}
      <span className="relative min-w-0 flex-1 truncate">{label}</span>
      {children && <span className="relative shrink-0 text-zinc-500">{children}</span>}
    </li>
  );
}

function Column({ heading, children, status }: { heading: string; children?: ReactNode; status?: string | null }) {
  const id = useId();
  const pop = usePopIn();
  return (
    <motion.div {...pop} className="flex min-h-0 min-w-0 flex-1 basis-0 flex-col">
      <p id={id} className="truncate px-2 pb-1 text-[10px] font-semibold tracking-wide text-zinc-500 uppercase">
        {heading}
      </p>
      {status ? (
        <p className="px-2 py-1.5 text-xs text-zinc-500">{status}</p>
      ) : (
        <ul aria-labelledby={id} className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain">
          {children}
        </ul>
      )}
    </motion.div>
  );
}

const loadStatus = (q: { isLoading: boolean; isError: boolean }, empty: boolean, emptyText: string) =>
  q.isLoading ? "Loading…" : q.isError ? "Couldn't load" : empty ? emptyText : null;

interface PickerProps {
  target: PickerTarget;
  anchor: HTMLElement | null;
  task: TaskDTO;
  /** The view's tasks, for the card's sub-tasks. */
  tasks: readonly TaskDTO[];
  lossesFor: (to: DockDestination) => string[];
  /** Called as a destination takes the drop, before the move runs: ends the drag and closes the picker. */
  onPicked: () => void;
  moves: PickerMoves;
  ref?: Ref<HTMLDivElement>;
}

/**
 * The stack of destinations a dock button pops out while a card is dragged with Shift held (or
 * held over the button): Personal Board's or the Team Board's columns, or the roadmap's projects, then a
 * project's phases, then a phase's tasks. Each row is a drop target; the footer shows what the
 * hovered one would change. Long lists scroll inside their column and long names are truncated.
 */
export function DockPicker({ target, anchor, task, tasks, lossesFor, onPicked, moves, ref }: PickerProps) {
  const rect = useAnchorRect(anchor);
  const pop = usePopIn();
  const [hint, setHint] = useState<Hint | null>(null);
  const label = target === "mine" ? "Personal Board" : target === "team" ? "Team Board" : "Roadmap";
  if (!rect) return null;
  const place = placeAbove(rect, target === "roadmap" ? 640 : 288);
  return createPortal(
    <motion.div
      {...pop}
      ref={ref}
      role="dialog"
      aria-label={`Move to ${label}: pick where`}
      data-dock-picker={target}
      data-drag-shrink=""
      // Pinned by its bottom edge, so a change in height would slide the rows under the pointer onto
      // another row, which then changes the height back. The roadmap's columns come and go as rows are
      // hovered, so it keeps one fixed height; the board pickers' lists never change.
      style={{
        left: place.left,
        bottom: place.bottom,
        width: place.width,
        ...(target === "roadmap" ? { height: Math.min(place.maxHeight, 440) } : { maxHeight: Math.min(place.maxHeight, 440) }),
      }}
      // Drops on the rows are handled there; nothing here reaches the canvas underneath.
      onDragOver={(e: DragEvent) => e.stopPropagation()}
      onDrop={(e: DragEvent) => e.stopPropagation()}
      className="fixed z-[60] flex origin-bottom flex-col gap-2 rounded-xl border border-zinc-700 bg-zinc-900/95 p-2 shadow-2xl shadow-black/60 backdrop-blur"
    >
      <p className="truncate px-1 text-[11px] text-zinc-400" title={`Move “${task.title}” to ${label}`}>
        <span className="font-semibold text-zinc-200">{label}</span>
        {target === "roadmap" ? " · drop on a phase, or on a task to nest it as a sub-task" : " · drop on a column"}
      </p>
      <div className="flex min-h-0 flex-1 gap-1.5">
        {target === "roadmap" ? (
          <RoadmapCascade task={task} tasks={tasks} lossesFor={lossesFor} setHint={setHint} onPicked={onPicked} moves={moves} />
        ) : (
          <BoardColumns which={target} task={task} lossesFor={lossesFor} setHint={setHint} onPicked={onPicked} moves={moves} />
        )}
      </div>
      {/* A fixed height for the same reason: what a destination changes scrolls here rather than resizing the picker. */}
      <div className="h-24 shrink-0 overflow-y-auto overscroll-contain border-t border-zinc-800 px-1 pt-2 text-xs" data-picker-hint>
        {hint ? (
          <>
            <p className="mb-1 truncate text-[11px] font-semibold tracking-wide text-zinc-400 uppercase" title={hint.title}>
              {hint.title}
            </p>
            <LossList lines={hint.lines} refused={hint.refused} />
          </>
        ) : (
          <p className="text-zinc-500">Hover a destination to see what changes</p>
        )}
      </div>
    </motion.div>,
    document.body,
  );
}


interface ColumnsProps {
  task: TaskDTO;
  lossesFor: (to: DockDestination) => string[];
  setHint: (hint: Hint) => void;
  onPicked: () => void;
  moves: PickerMoves;
}

function BoardColumns({ which, task, lossesFor, setHint, onPicked, moves }: ColumnsProps & { which: "mine" | "team" }) {
  const board = useQuery({
    queryKey: which === "mine" ? personalProjectKey : teamBoardKey,
    queryFn: which === "mine" ? endpoints.personalProject : endpoints.teamBoard,
  });
  const boardId = board.data?.project.id;
  const phases = useQuery({
    queryKey: phaseKeys.list(boardId ?? 0),
    queryFn: () => endpoints.phases(boardId!),
    enabled: boardId !== undefined,
  });
  const [active, setActive] = useState<number | null>(null);
  const list = phases.data?.phases ?? [];
  const status = board.isError ? "Couldn't load" : boardId === undefined ? "Loading…" : loadStatus(phases, list.length === 0, "No columns yet");
  return (
    <Column heading="Column" status={status}>
      {list.map((p) => (
        <PickItem
          key={p.id}
          group={`${which}-column`}
          label={p.name}
          active={active === p.id}
          onOver={() => {
            if (active === p.id) return;
            setActive(p.id);
            setHint({ title: `Into ${p.name}`, lines: lossesFor(which) });
          }}
          onDrop={() => {
            onPicked();
            moves.board(which, task, p.id);
          }}
        />
      ))}
    </Column>
  );
}

function RoadmapCascade({ task, tasks, lossesFor, setHint, onPicked, moves }: ColumnsProps & { tasks: readonly TaskDTO[] }) {
  const projects = useQuery({ queryKey: projectKeys.list(), queryFn: endpoints.projects });
  const editable = (projects.data?.projects ?? []).filter((p) => p.myRole !== "viewer" && p.status !== "archived");
  const [projectId, setProjectId] = useState<number | null>(null);
  const [phaseId, setPhaseId] = useState<number | null>(null);
  const [taskId, setTaskId] = useState<number | null>(null);
  const project = editable.find((p) => p.id === projectId);
  const phaseList = useQuery({
    queryKey: phaseKeys.list(projectId ?? 0),
    queryFn: () => endpoints.phases(projectId!),
    enabled: projectId !== null,
  });
  const phases = phaseList.data?.phases ?? [];
  const phase = phases.find((p) => p.id === phaseId);
  const phaseTasks = (phaseList.data?.tasks ?? []).filter((t) => t.phaseId === phaseId && t.parentId === null);
  const cantNest = nestRefusal(task, tasks);

  return (
    <>
      <Column heading="Project" status={loadStatus(projects, editable.length === 0, "No projects you can edit")}>
        {editable.map((p) => (
          <PickItem
            key={p.id}
            group="roadmap-project"
            label={p.name}
            active={projectId === p.id}
            onOver={() => {
              if (projectId === p.id) return;
              setProjectId(p.id);
              setPhaseId(null);
              setTaskId(null);
            }}
          >
            <ChevronRight size={12} aria-hidden />
          </PickItem>
        ))}
      </Column>
      {project && (
        <Column key={`phases-${project.id}`} heading="Phase" status={loadStatus(phaseList, phases.length === 0, "No phases yet")}>
          {phases.map((p) => {
            const refused = blockedFor(p, task, tasks, false);
            return (
              <PickItem
                key={p.id}
                group="roadmap-phase"
                label={p.name}
                active={phaseId === p.id && taskId === null}
                refused={refused}
                onOver={() => {
                  if (phaseId === p.id && taskId === null) return;
                  setPhaseId(p.id);
                  setTaskId(null);
                  setHint({ title: `Into ${project.name} · ${p.name}`, lines: lossesFor("roadmap"), refused });
                }}
                onDrop={() => {
                  onPicked();
                  moves.phase(task, project, p.id);
                }}
              >
                <ChevronRight size={12} aria-hidden />
              </PickItem>
            );
          })}
        </Column>
      )}
      {project && phase && (
        <Column key={`tasks-${phase.id}`} heading="Task (nest as sub-task)" status={phaseTasks.length === 0 ? "No tasks in this phase" : null}>
          {phaseTasks.map((t) => {
            const refused = cantNest ?? blockedFor(phase, task, tasks, true);
            return (
              <PickItem
                key={t.id}
                group="roadmap-task"
                label={t.title}
                active={taskId === t.id}
                refused={refused}
                onOver={() => {
                  if (taskId === t.id) return;
                  setTaskId(t.id);
                  setHint({ title: `Sub-task of ${t.title}`, lines: lossesFor({ nestInto: t }), refused });
                }}
                onDrop={() => {
                  onPicked();
                  void moves.nest(task, project, t);
                }}
              >
                <CornerDownRight size={12} aria-hidden />
              </PickItem>
            );
          })}
        </Column>
      )}
    </>
  );
}
