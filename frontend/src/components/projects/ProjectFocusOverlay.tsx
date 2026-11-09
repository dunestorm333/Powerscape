import * as Dialog from "@radix-ui/react-dialog";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Pin, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion, type Transition, type Variants } from "motion/react";
import { useEffect, useLayoutEffect, useState, type CSSProperties } from "react";
import { contrastText } from "../../lib/color";
import { barSpring, crossFade, instant, pageIn, pageOut } from "../../lib/animations";
import { initialFilters, NO_FILTERS, type KanbanFilterState } from "../../lib/kanbanFilters";
import { detectDroppedFrames, rememberDroppedFrames, useLowPower } from "../../lib/lowPower";
import { progressLabel } from "../../lib/phaseCanvas";
import { usePersonalProject } from "../../queries/usePersonalBoard";
import { usePhaseList } from "../../queries/usePhases";
import { useProject, useProjects } from "../../queries/useProjects";
import { useUsers } from "../../queries/useTeam";
import { MenuPortal } from "../shared/Menu";
import { useUiStore } from "../../stores/uiStore";
import { ErrorText, formatDate, STATUS_LABEL } from "../shared/ui";
import { PhaseCanvas } from "./PhaseCanvas";
import { HEADER_H, LABEL_W } from "../timeline/TimelineView";
import { ArchiveButton, ProjectSections } from "./ProjectDetail";

/*
 * Project focus view (PROJECT_PLAN.md §5.5): the project's bar zooms out into a large panel
 * that inherits the project colour, while the roadmap behind dims and desaturates.
 * Mounted by the roadmap layout inside <AnimatePresence>, so closing (by route change)
 * plays the zoom in reverse back into the bar.
 */

const INSET = 24;
const MAX_WIDTH = 1600;
const FALLBACK_COLOR = "#6366f1";

/** Dropped-frame sampling runs once per module load, on the first time the focus view opens. */
let measured = false;

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Below the app's header (the search box), which stays visible and usable above the focus view. */
function panelRect(): Rect {
  const width = Math.min(window.innerWidth - INSET * 2, MAX_WIDTH);
  const headerBottom = document.querySelector("[data-app-header]")?.getBoundingClientRect().bottom ?? 0;
  const top = Math.max(INSET, headerBottom + INSET / 2);
  return { left: (window.innerWidth - width) / 2, top, width, height: window.innerHeight - top - INSET };
}

/** The visible part of a project's bar on the timeline, or null if it isn't on screen. */
function barRect(projectId: number): Rect | null {
  const bar = document.querySelector(`[data-project-bar="${projectId}"]`);
  const scroller = bar?.closest("[data-timeline-scroll]");
  if (!bar || !scroller) return null;
  const r = bar.getBoundingClientRect();
  const b = scroller.getBoundingClientRect();
  // The sticky label column and header cover the edges of the scroll area.
  const left = Math.max(r.left, b.left + LABEL_W);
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

const zoomSpring: Transition = { type: "spring", stiffness: 260, damping: 30, mass: 0.9 };

const panelVariants: Variants = {
  // Evaluated on open and again on close, so closing zooms into the bar's current position.
  bar: ({ projectId, reduced }: ZoomContext) => {
    const from = reduced ? null : barRect(projectId);
    if (!from) return { x: 0, y: 0, scaleX: 0.97, scaleY: 0.97, opacity: 0, transition: { duration: 0.2 } };
    const to = panelRect();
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
  // Measure dropped frames once on the first open and remember the result, so a single hiccup
  // keeps the focus view on the light cross-fade for the rest of the session.
  const [measuredDropped, setMeasuredDropped] = useState(false);
  useEffect(() => {
    if (measured || typeof window === "undefined") return;
    measured = true;
    void detectDroppedFrames().then((dropped) => {
      if (dropped) {
        rememberDroppedFrames(true);
        setMeasuredDropped(true);
      }
    });
  }, []);
  const reduced = lowPower || measuredDropped;
  // The Phases/Details switch is a cheap crossfade, so it only respects the OS reduced-motion
  // preference. The low-power fallback (dropped frames / reduced transparency) is for the heavy
  // panel zoom, and must not turn this switch into an instant swap for the rest of the session.
  const motionReduced = useReducedMotion() ?? false;
  const [rect, setRect] = useState(panelRect);
  const { data: list } = useProjects();
  const { data: detail, error, isLoading } = useProject(projectId);
  const { data: users = [] } = useUsers();
  const { data: phaseList } = usePhaseList(projectId);
  const [view, setView] = useState<"phases" | "details">("phases");
  // Filters live here, not in the canvas, so they survive a visit to the Details tab; the panel
  // is keyed per project, so closing it resets them.
  const [filters, setFilters] = useState<KanbanFilterState>(NO_FILTERS);
  // A task link (/projects/:id/tasks/:taskId) or a phase asked for from a notification lives on
  // the phase canvas: switch to it.
  const { taskId } = useParams({ strict: false }) as { taskId?: string };
  const phaseToFocus = useUiStore((s) => s.phaseToFocus);
  // A tag chosen in Search while this project is open filters its phases.
  const focusTagId = useUiStore((s) => s.focusTagId);
  const setFocusTagId = useUiStore((s) => s.setFocusTagId);
  useEffect(() => {
    if (focusTagId === null) return;
    setFilters(initialFilters(focusTagId));
    setView("phases");
    setFocusTagId(null);
  }, [focusTagId, setFocusTagId]);
  const [shownFor, setShownFor] = useState<string | number | null>(null);
  // The personal project is not on the roadmap: a link to it (an old Pinned or search link) goes to
  // the board. It is recognised by being absent from the project list while still readable.
  const listed = list?.projects.some((p) => p.id === projectId) ?? true;
  const personal = usePersonalProject({ enabled: !!detail && !listed });
  const isPersonal = personal.data?.project.id === projectId;
  useEffect(() => {
    if (isPersonal) void navigate({ to: "/board", search: taskId ? { task: Number(taskId) } : {}, replace: true });
  }, [isPersonal, taskId, navigate]);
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

  // The panel sits below the app header. On a direct visit to a project the header isn't in the page yet
  // when this first renders, so measure again once it is, and whenever the window or the header changes size.
  useLayoutEffect(() => {
    const onResize = () => setRect(panelRect());
    onResize();
    window.addEventListener("resize", onResize);
    const header = document.querySelector("[data-app-header]");
    const observer = header ? new ResizeObserver(onResize) : null;
    if (header) observer?.observe(header);
    return () => {
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, []);

  const project = detail?.project ?? list?.projects.find((p) => p.id === projectId);
  const color = project?.colorTag ?? FALLBACK_COLOR;
  const onColor = contrastText(color);
  const owner = users.find((u) => u.id === project?.ownerId);
  const close = () => void navigate({ to: "/" });
  const zoom: ZoomContext = { projectId, reduced };

  // Not modal, so the search box in the header above it keeps working (a modal dialog traps focus and
  // blocks clicks outside it); the dimming still catches clicks elsewhere and closes the panel.
  return (
    <Dialog.Root open modal={false} onOpenChange={(open) => !open && close()}>
      <Dialog.Portal forceMount>
        {/* Recede the roadmap behind with a dark shade (the header stays above it). Radix renders its own
            Dialog.Overlay only for modal dialogs, so this is a plain element; a click on it is outside the
            panel and closes it. */}
        <motion.div
          aria-hidden
          className="fixed inset-0 z-30 bg-black/[0.15]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: reduced ? 0.15 : 0.35 } }}
          exit={{ opacity: 0, transition: { duration: reduced ? 0.15 : 0.3 } }}
        />

        <Dialog.Content
          asChild
          forceMount
          aria-describedby={undefined}
          // Menus, inline editors and forms inside the panel handle Esc themselves (closing just them).
          onEscapeKeyDown={(e) => {
            if ((document.activeElement as HTMLElement | null)?.closest("[data-esc-local]")) {
              e.preventDefault();
            } else {
              // Esc closes the innermost level first (§5.5): an open task sheet before the panel.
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
            if ((e.target as HTMLElement | null)?.closest?.("[data-toaster], [data-app-header]")) e.preventDefault();
          }}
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
            {/* The block: starts as the bar's solid colour, then settles into a tinted surface. */}
            <div className="absolute inset-0 overflow-hidden rounded-2xl bg-zinc-950 shadow-2xl ring-1 ring-zinc-50/10">
              <div
                className="absolute inset-0"
                style={{ background: "color-mix(in oklab, var(--project-color) 9%, var(--color-zinc-950))" }}
              />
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
              className="relative flex h-full flex-col overflow-hidden rounded-2xl"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0, transition: { delay: reduced ? 0 : 0.28, duration: 0.3 } }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
            >
              {/* One slim row. As the panel narrows the details drop out: role, owner, dates, then progress. */}
              <header
                className="@container flex shrink-0 items-center px-4 py-1.5"
                style={{ background: color, color: onColor }}
              >
                <div className="flex min-w-0 flex-1 items-center gap-x-3">
                  <Dialog.Title className="min-w-0 truncate text-base font-semibold" title={project?.name}>
                    {project?.name ?? "Loading…"}
                  </Dialog.Title>
                  {project && (
                    <>
                      <span className="shrink-0 rounded-full bg-black/15 px-2 py-0.5 text-xs font-semibold whitespace-nowrap">
                        {STATUS_LABEL[project.status]}
                      </span>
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
                        className="h-1.5 w-24 overflow-hidden rounded-full bg-black/20"
                        role="progressbar"
                        aria-label="Project progress"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={phaseList.progress.percent ?? undefined}
                        aria-valuetext={progressLabel(phaseList.progress)}
                      >
                        <motion.div
                          className="h-full rounded-full"
                          style={{ background: onColor }}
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
                          className="absolute inset-0 rounded-md bg-black/15"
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
                    className="rounded-md p-1 opacity-80 transition hover:bg-black/15 hover:opacity-100"
                    aria-label="Close project"
                  >
                    <X size={18} />
                  </Dialog.Close>
                </div>
              </header>

              <div
                ref={setPortal}
                className="relative min-h-0 flex-1"
                role="tabpanel"
                id={`focus-panel-${view}`}
                aria-labelledby={`focus-tab-${view}`}
              >
                <MenuPortal container={portal}>
                  {!detail ? (
                    <div className="p-6">
                      {isLoading ? <p className="text-zinc-400">Loading…</p> : <ErrorText error={error ?? new Error("Project not found")} />}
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
                          <PhaseCanvas detail={detail} filters={filters} onFiltersChange={setFilters} />
                        ) : (
                          <div className="h-full overflow-y-auto p-6">
                            <div className="mx-auto max-w-6xl">
                              <ProjectSections detail={detail} />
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
