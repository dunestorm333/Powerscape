import * as Dialog from "@radix-ui/react-dialog";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Pin, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion, type Transition, type Variants } from "motion/react";
import { useEffect, useLayoutEffect, useState, type CSSProperties, type ReactNode } from "react";
import { contrastText } from "../../lib/color";
import { barSpring, crossFade, instant, pageIn, pageOut } from "../../lib/animations";
import { todayISO, viewFilterKey, type ProjectDTO } from "@powerscape/shared";
import { SCHEDULE_LABEL, scheduleState, type ScheduleState } from "../../lib/actualDates";
import { useLowPower } from "../../lib/lowPower";
import { progressLabel } from "../../lib/phaseCanvas";
import { usePersonalProject } from "../../queries/usePersonalBoard";
import { useTeamBoard } from "../../queries/useTeamBoard";
import { usePhaseList } from "../../queries/usePhases";
import { useProject, useProjects } from "../../queries/useProjects";
import { shownBackground } from "../../lib/background";
import { useMe } from "../../queries/useAuth";
import { useFollowWorkspace } from "../../queries/useWorkspaces";
import { useUsers } from "../../queries/useTeam";
import { useViewFilters } from "../../queries/useViewFilters";
import { MenuPortal } from "../shared/Menu";
import { contentRect } from "../../lib/contentArea";
import { useUiStore } from "../../stores/uiStore";
import { ErrorText, formatDate, STATUS_LABEL } from "../shared/ui";
import { PhaseCanvas } from "./PhaseCanvas";
import { HEADER_H } from "../timeline/timelineGrid";
import { ArchiveButton, ProjectSections } from "./ProjectDetail";
import { NEUTRAL_PROJECT_COLOR, projectColor } from "../../lib/projectColor";

/*
 * Project focus view: the project's bar zooms out into a view that fills
 * the window below the app header (which stays visible and usable above it) and inherits the
 * project colour. Mounted by the roadmap layout inside <AnimatePresence>, so closing (by route
 * change) plays the zoom in reverse back into the bar.
 */

const FALLBACK_COLOR = NEUTRAL_PROJECT_COLOR;

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The whole window under the app's header (the search box), which stays visible and usable above it. */
function fullRect(): Rect {
  return contentRect();
}

/** The visible part of a project's bar on the timeline, or null if it isn't on screen. */
function barRect(projectId: number): Rect | null {
  const bar = document.querySelector(`[data-project-bar="${projectId}"]`);
  const scroller = bar?.closest("[data-timeline-scroll]");
  if (!bar || !scroller) return null;
  const r = bar.getBoundingClientRect();
  const b = scroller.getBoundingClientRect();
  // The sticky label column (resizable, so measured) and header cover the edges of the scroll area.
  const labels = scroller.querySelector("[data-roadmap-labels]")?.getBoundingClientRect().width ?? 0;
  const left = Math.max(r.left, b.left + labels);
  const right = Math.min(r.right, b.right);
  const top = Math.max(r.top, b.top + HEADER_H);
  const bottom = Math.min(r.bottom, b.bottom);
  if (right - left < 4 || bottom - top < 4) return null;
  return { left, top, width: right - left, height: bottom - top };
}

interface ZoomContext {
  projectId: number;
  reduced: boolean;
}

const zoomSpring: Transition = { type: "spring", stiffness: 170, damping: 27, mass: 1 };

const panelVariants: Variants = {
  // Evaluated on open and again on close, so closing zooms into the bar's current position.
  bar: ({ projectId, reduced }: ZoomContext) => {
    const from = reduced ? null : barRect(projectId);
    if (!from) return { x: 0, y: 0, scaleX: 0.97, scaleY: 0.97, opacity: 0, transition: { duration: 0.2 } };
    const to = fullRect();
    return {
      x: from.left + from.width / 2 - (to.left + to.width / 2),
      y: from.top + from.height / 2 - (to.top + to.height / 2),
      scaleX: from.width / to.width,
      scaleY: from.height / to.height,
      opacity: 1,
      transition: zoomSpring,
    };
  },
  open: ({ reduced }: ZoomContext) => ({
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    opacity: 1,
    transition: reduced ? { duration: 0.2 } : zoomSpring,
  }),
};

export function ProjectFocusOverlay({ projectId }: { projectId: number }) {
  const navigate = useNavigate();
  const lowPower = useLowPower();
  // The zoom only falls back to a fade when the OS asks for reduced motion or transparency.
  // (A frame-drop heuristic used to switch it off for the session; it fired on ordinary one-off
  // stalls, so the zoom silently never played.)
  const reduced = lowPower;
  // The Phases/Details switch is a cheap crossfade, so it only respects the OS reduced-motion
  // preference. The low-power fallback (reduced transparency) is for the heavy panel zoom, and
  // must not turn this switch into an instant swap.
  const motionReduced = useReducedMotion() ?? false;
  const [rect, setRect] = useState(fullRect);
  const { data: list } = useProjects();
  const { data: detail, error, isLoading } = useProject(projectId);
  // A link to a project in another of the user's workspaces switches to that workspace first.
  useFollowWorkspace(detail?.project.workspaceId);
  const { data: users = [] } = useUsers();
  const { data: phaseList } = usePhaseList(projectId);
  // With a background, the view has no surface of its own: the app's background (AppShell) shows
  // through it, and the roadmap behind fades out instead (index.css, [data-project-open]).
  const seeThrough = shownBackground(useMe()) !== null;
  const [view, setView] = useState<"phases" | "details">("phases");
  // Filters live here, not in the canvas, so they survive a visit to the Details tab; they are
  // remembered for the user per project.
  const [filters, setFilters] = useViewFilters(viewFilterKey.project(projectId), "kanban");
  // A task link (/projects/:id/tasks/:taskId) or a phase asked for from a notification lives on
  // the phase canvas: switch to it.
  const { taskId } = useParams({ strict: false }) as { taskId?: string };
  const phaseToFocus = useUiStore((s) => s.phaseToFocus);
  const [shownFor, setShownFor] = useState<string | number | null>(null);
  // The personal project is not on the roadmap: a link to it (an old Pinned or search link) goes to
  // the board. It is recognised by being absent from the project list while still readable.
  const listed = list?.projects.some((p) => p.id === projectId) ?? true;
  const personal = usePersonalProject({ enabled: !!detail && !listed });
  const isPersonal = personal.data?.project.id === projectId;
  // The Team Board is hidden from the roadmap too: its links open it on /team-board.
  const teamBoard = useTeamBoard({ enabled: !!detail && !listed && !isPersonal && personal.isFetched });
  const isTeamBoard = teamBoard.data?.project.id === projectId;
  useEffect(() => {
    if (isPersonal) void navigate({ to: "/board", search: taskId ? { task: Number(taskId) } : {}, replace: true });
  }, [isPersonal, taskId, navigate]);
  useEffect(() => {
    if (isTeamBoard) void navigate({ to: "/team-board", search: taskId ? { task: Number(taskId) } : {}, replace: true });
  }, [isTeamBoard, taskId, navigate]);
  const wanted = taskId ?? phaseToFocus;
  if (wanted != null && wanted !== shownFor) {
    setShownFor(wanted);
    if (view !== "phases") setView("phases");
  }
  const [portal, setPortal] = useState<HTMLDivElement | null>(null);
  const [toastHost, setToastHostEl] = useState<HTMLDivElement | null>(null);
  const setToastHost = useUiStore((s) => s.setToastHost);

  // While the panel is open the app's toast region renders inside it: a modal dialog traps focus
  // and aria-hides everything outside, which would leave Undo unreachable and toasts unannounced.
  useEffect(() => {
    if (!toastHost) return;
    setToastHost(toastHost);
    return () => setToastHost(null);
  }, [toastHost, setToastHost]);

  // The full-screen view sits below the app header. On a direct visit to a project the header isn't in the
  // page yet when this first renders, so measure again once it is, and whenever the window or the header
  // changes size.
  useLayoutEffect(() => {
    const onResize = () => setRect(fullRect());
    onResize();
    window.addEventListener("resize", onResize);
    const header = document.querySelector("[data-app-header]");
    const sidebar = document.querySelector("[data-app-sidebar]");
    const observer = header || sidebar ? new ResizeObserver(onResize) : null;
    if (header) observer?.observe(header);
    if (sidebar) observer?.observe(sidebar);
    return () => {
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, []);

  const project = detail?.project ?? list?.projects.find((p) => p.id === projectId);
  const color = project ? projectColor(project) : FALLBACK_COLOR;
  const onColor = contrastText(color);
  const owner = users.find((u) => u.id === project?.ownerId);
  const close = () => void navigate({ to: "/" });
  const zoom: ZoomContext = { projectId, reduced };

  // The project's title bar: status, schedule, dates, owner, role, progress, the Phases/Details switch, Archive
  // and close. One slim row; as the room narrows the details drop out: role, owner, dates, then
  // progress. It floats: on the Phases tab at the top of the canvas's filter card (above a divider),
  // elsewhere in a card of its own.
  const titleBar = (
    <div data-focus-titlebar className="@container flex items-center">
      <div className="flex min-w-0 flex-1 items-center gap-x-3">
        {/* The name is in the breadcrumb in the app header, so it is only read out here. */}
        <Dialog.Title className="sr-only">{project?.name ?? "Loading…"}</Dialog.Title>
        {project && (
          <>
            {/* Dropped first on a narrow title bar: the badges read on their own. */}
            <span className="-mr-1.5 hidden shrink-0 text-xs whitespace-nowrap opacity-85 @min-[560px]:inline">Status:</span>
            <span className="shrink-0 rounded-full bg-zinc-800 px-2 py-0.5 text-xs font-semibold whitespace-nowrap">
              {STATUS_LABEL[project.status]}
            </span>
            <ScheduleBadge project={project} reduced={reduced} />
            {project.isPinned && (
              <span className="inline-flex shrink-0 items-center gap-1 text-xs opacity-85" title="Pinned">
                <Pin size={13} aria-label="Pinned" />
              </span>
            )}
            <span className="hidden shrink-0 text-xs whitespace-nowrap opacity-85 @min-[900px]:inline">
              {formatDate(project.startDate)} – {formatDate(project.predictedEndDate)}
            </span>
            {owner && <span className="hidden shrink-0 text-xs whitespace-nowrap opacity-85 @min-[1040px]:inline">Owner: {owner.displayName}</span>}
            <span className="hidden shrink-0 text-xs whitespace-nowrap opacity-85 @min-[1160px]:inline">Your role: {project.myRole}</span>
          </>
        )}
        {phaseList && (
          <div className="hidden shrink-0 items-center gap-2 text-xs @min-[660px]:flex">
            <div
              className="h-1.5 w-24 overflow-hidden rounded-full bg-zinc-800"
              role="progressbar"
              aria-label="Project progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={phaseList.progress.percent ?? undefined}
              aria-valuetext={progressLabel(phaseList.progress)}
            >
              <motion.div
                className="h-full rounded-full"
                style={{ background: color }}
                initial={false}
                animate={{ width: `${phaseList.progress.percent ?? 0}%` }}
                transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 200, damping: 30 }}
              />
            </div>
            <span className="font-semibold whitespace-nowrap tabular-nums">
              {phaseList.progress.percent === null ? "No tasks" : `${phaseList.progress.percent}%`}
            </span>
          </div>
        )}
      </div>
      <div role="tablist" aria-label="Project view" className="ml-3 flex shrink-0 gap-0.5">
        {(["phases", "details"] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            id={`focus-tab-${v}`}
            aria-selected={view === v}
            aria-controls={`focus-panel-${v}`}
            onClick={() => {
              setView(v);
              // The task sheet lives on the phase canvas: leaving it closes the task, so
              // the URL doesn't name a task that isn't shown (and Back/Esc stay right).
              if (v !== "phases" && taskId) {
                void navigate({ to: "/projects/$projectId", params: { projectId: String(projectId) } });
              }
            }}
            className={`relative rounded-md px-2.5 py-1 text-sm font-medium transition-opacity ${
              view === v ? "opacity-100" : "opacity-70 hover:opacity-100"
            }`}
          >
            {/* One pill that slides between the tabs, like the zoom switch on the roadmap. */}
            {view === v && (
              <motion.span
                layoutId="focus-view-pill"
                aria-hidden
                className="absolute inset-0 rounded-md bg-zinc-800"
                transition={motionReduced ? instant : barSpring}
              />
            )}
            <span className="relative">{v === "phases" ? "Phases" : "Details"}</span>
          </button>
        ))}
      </div>
      <div className="ml-3 flex shrink-0 items-center gap-1.5">
        {project?.myRole === "admin" && project.status !== "archived" && <ArchiveButton project={project} />}
        <Dialog.Close
          className="rounded-md p-1 opacity-80 transition hover:bg-zinc-800 hover:opacity-100"
          aria-label="Close project"
        >
          <X size={18} />
        </Dialog.Close>
      </div>
    </div>
  );

  // Not modal, so the search box in the header above it keeps working (a modal dialog traps focus and
  // blocks clicks outside it).
  return (
    <Dialog.Root open modal={false} onOpenChange={(open) => !open && close()}>
      <Dialog.Portal forceMount>
        <Dialog.Content
          asChild
          forceMount
          aria-describedby={undefined}
          // Menus, inline editors and forms inside the panel handle Esc themselves (closing just them).
          onEscapeKeyDown={(e) => {
            // The Pinned fly-in over the panel takes its own Esc.
            if ((document.activeElement as HTMLElement | null)?.closest("[data-esc-local], [data-pinned-flyout]")) {
              e.preventDefault();
            } else {
              // Esc closes the innermost level first: an open task sheet before the panel.
              // Only when the sheet is actually there; otherwise Esc closes the panel as usual.
              const closeSheet = taskId ? document.querySelector<HTMLElement>("[data-task-sheet-close]") : null;
              if (closeSheet) {
                e.preventDefault();
                closeSheet.click();
              }
            }
          }}
          // Toasts render inside the panel while it's open; this guards any shown before it opened.
          onInteractOutside={(e) => {
            // Radix judges a click once it has finished, so what was clicked may be gone by then: an item
            // of the collapsed sidebar's Pinned pop-up, which closes on the click. That was never outside.
            const target = e.target as HTMLElement | null;
            if (!target?.isConnected || target.closest?.("[data-toaster], [data-app-header], [data-app-sidebar], [data-pinned-flyout]")) e.preventDefault();
          }}
          // Focus leaving the panel never closes it. Clicking a link in the collapsed sidebar's pinned
          // panel unmounts the link, which drops focus to <body>; that counted as an outside interaction
          // and raced the link's own navigation by sending the user to the roadmap.
          onFocusOutside={(e) => e.preventDefault()}
        >
          <motion.div
            className="project-accent fixed z-[35] outline-none"
            style={
              {
                ...rect,
                transformOrigin: "50% 50%",
                "--project-color": color,
                "--on-accent": onColor,
              } as CSSProperties
            }
            custom={zoom}
            variants={panelVariants}
            initial="bar"
            animate="open"
            exit="bar"
          >
            {/* The block: starts as the bar's solid colour, then settles into a tinted surface (or, over the
                app's background, into nothing, leaving the background showing). */}
            <div className={`absolute inset-0 overflow-hidden ${seeThrough ? "" : "bg-zinc-950"}`}>
              {!seeThrough && (
                <div
                  className="absolute inset-0"
                  style={{ background: "color-mix(in oklab, var(--project-color) 9%, var(--color-zinc-950))" }}
                />
              )}
              <motion.div
                className="absolute inset-0"
                style={{ background: color }}
                initial={{ opacity: reduced ? 0 : 1 }}
                animate={{ opacity: 0, transition: { delay: 0.22, duration: 0.4 } }}
                exit={{ opacity: reduced ? 0 : 1, transition: { duration: 0.12 } }}
              />
            </div>

            {/* Contents arrive once the shape has nearly settled, and leave first. */}
            <motion.div
              className="relative flex h-full flex-col overflow-hidden"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0, transition: { delay: reduced ? 0 : 0.28, duration: 0.3 } }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
            >

              <div
                ref={setPortal}
                className="relative min-h-0 flex-1"
                role="tabpanel"
                id={`focus-panel-${view}`}
                aria-labelledby={`focus-tab-${view}`}
              >
                <MenuPortal container={portal}>
                  {!detail ? (
                    <div className="flex h-full flex-col">
                      <FloatingTitleBar>{titleBar}</FloatingTitleBar>
                      <div className="p-6">
                        {isLoading ? <p className="text-zinc-400">Loading…</p> : <ErrorText error={error ?? new Error("Project not found")} />}
                      </div>
                    </div>
                  ) : (
                    /* Crossfade between the Phases canvas and Details, like the tab pages (AppShell.tsx):
                       the current view lifts away and the next rises in; with reduced motion it is a
                       short fade with no travel. Frozen while exiting, so the canvas can't be
                       interacted with mid-fade. */
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.div
                        key={view}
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
                        {view === "phases" ? (
                          <PhaseCanvas detail={detail} filters={filters} onFiltersChange={setFilters} heading={titleBar} />
                        ) : (
                          <div className="flex h-full flex-col">
                            <FloatingTitleBar>{titleBar}</FloatingTitleBar>
                            <div className="min-h-0 flex-1 overflow-y-auto p-6">
                              <div className="mx-auto max-w-6xl">
                                <ProjectSections detail={detail} />
                              </div>
                            </div>
                          </div>
                        )}
                      </motion.div>
                    </AnimatePresence>
                  )}
                </MenuPortal>
              </div>
            </motion.div>

            {/* The app's toast region renders here while the panel is open (see setToastHost). */}
            <div ref={setToastHostEl} className="pointer-events-none absolute inset-0 z-50" />
          </motion.div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The title bar in a floating card of its own (the Details tab, and while the project loads), like the canvas's filter card, with the project's colour wash. */
function FloatingTitleBar({ children }: { children: ReactNode }) {
  return (
    <div data-filter-bounds data-project-card className="relative mt-2 mr-2 shrink-0 rounded-xl border border-(--island-border) bg-zinc-950 px-4 py-1.5">
      {children}
    </div>
  );
}

const SCHEDULE_DOT: Record<ScheduleState, string> = {
  "on-target": "bg-sky-400",
  overrunning: "bg-rose-400",
  "completed-early": "bg-emerald-400",
  "completed-late": "bg-amber-400",
};

/** How the project is doing against its planned end: on target, overrunning, or completed early or late. */
function ScheduleBadge({ project, reduced }: { project: ProjectDTO; reduced: boolean }) {
  const state = scheduleState(project, todayISO());
  if (state === null) return null;
  const planned = formatDate(project.predictedEndDate);
  const title =
    state === "overrunning"
      ? `Planned to end ${planned}`
      : project.status === "completed" && project.actualEndDate
        ? `Completed ${formatDate(project.actualEndDate)}, planned for ${planned}`
        : `Planned to end ${planned}`;
  return (
    <>
      {/* Divides it from the status badge before it; goes with it for an archived project. */}
      <span aria-hidden className="-mx-1.5 h-4 w-px shrink-0 bg-zinc-700" />
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={state}
          data-schedule={state}
          title={`${SCHEDULE_LABEL[state]}: ${title}`}
          initial={{ opacity: 0, scale: reduced ? 1 : 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: reduced ? 1 : 0.9 }}
          transition={crossFade}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-zinc-800 px-1.5 py-1.5 @min-[480px]:px-2 @min-[480px]:py-0.5 text-xs font-semibold whitespace-nowrap text-zinc-100"
        >
          <span className={`size-1.5 rounded-full ${SCHEDULE_DOT[state]}`} aria-hidden />
          {/* A narrow title bar keeps the dot; the label is in the tooltip and read out. */}
          <span className="sr-only @min-[480px]:not-sr-only">{SCHEDULE_LABEL[state]}</span>
        </motion.span>
      </AnimatePresence>
    </>
  );
}
