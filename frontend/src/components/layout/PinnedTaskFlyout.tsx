import { useNavigate, useRouterState } from "@tanstack/react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { BoardScopeContext } from "../../lib/boardScope";
import { useContentRect } from "../../lib/contentArea";
import { browserStorage } from "../../lib/expandedProjects";
import { NO_FILTERS } from "../../lib/kanbanFilters";
import { FLYOUT_WIDTH_KEY, readSheetWidth, SHEET_FULLSCREEN_BELOW, writeSheetWidth } from "../../lib/sheetWidth";
import { useWindowShape } from "../../lib/phaseLayout";
import { useMe } from "../../queries/useAuth";
import { usePersonalProject } from "../../queries/usePersonalBoard";
import { useProject } from "../../queries/useProjects";
import { useTeamBoard } from "../../queries/useTeamBoard";
import { useUiStore, type PinnedFlyoutTask } from "../../stores/uiStore";
import { BacklogTaskFlyout } from "../backlog/BacklogPage";
import type { FlyoutControl } from "../projects/canvasContext";
import { PhaseCanvas } from "../projects/PhaseCanvas";
import { ResizeHandle } from "../projects/TaskSheet";
import type { SheetGuard } from "../projects/UnsavedChanges";
import { MenuPortal } from "../shared/Menu";
import { ErrorText } from "../shared/ui";

const passThrough: SheetGuard = (go) => go();
const noop = () => {};

/** Where clicking a Pinned task used to go, and where Go to task still does: the task on its own board. */
export function pinnedTaskRoute(task: PinnedFlyoutTask) {
  if (task.isBacklog) return { to: "/backlog", search: { task: task.id } } as const;
  if (task.isPersonal) return { to: "/board", search: { task: task.id } } as const;
  return { to: "/projects/$projectId/tasks/$taskId", params: { projectId: String(task.projectId), taskId: String(task.id) } } as const;
}

/**
 * The sidebar's Pinned fly-in: the task panel slides in from the left over the page, which dims
 * behind it, so a Pinned task can be read and edited without leaving where the user is (the page,
 * its scroll and the URL stay as they were). A click on the dimmed page, Esc or the close button
 * closes it and focus returns to what opened it; Go to task leaves for the task's own board. Its
 * right edge resizes it (remembered apart from the docked panel), and on a narrow window it covers
 * the whole content area. Unsaved edits are asked about before it closes or shows another task.
 * Leaving the page or switching workspace closes it.
 */
export function PinnedTaskFlyout() {
  const requested = useUiStore((s) => s.pinnedFlyout);
  const [shown, setShown] = useState<PinnedFlyoutTask | null>(requested);
  // The open panel's unsaved-changes check, set by the panel itself.
  const guard = useRef<SheetGuard>(passThrough);
  const navigate = useNavigate();
  const reduced = useReducedMotion() ?? false;
  const rect = useContentRect();
  const fullscreen = useWindowShape().width < SHEET_FULLSCREEN_BELOW;
  const [width, setWidth] = useState(() => readSheetWidth(browserStorage(), FLYOUT_WIDTH_KEY));
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const [toastHost, setToastHost] = useState<HTMLDivElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const returnFocus = useRef(true);

  // Another task asked for (a Pinned click) or closing: once any unsaved edits are dealt with, or put
  // the request back if the user stays.
  useEffect(() => {
    if (requested === shown) return;
    // Opened from outside the fly-in (a Pinned item): focus returns there once it closes.
    const active = document.activeElement;
    // (The collapsed sidebar's Pinned pop-up has closed by now, leaving focus on <body>: the pin then takes it.)
    if (requested !== null && active instanceof HTMLElement && active !== document.body && !active.closest("[data-pinned-flyout]")) opener.current = active;
    if (shown === null) {
      returnFocus.current = true;
      setShown(requested);
      return;
    }
    guard.current(
      () => setShown(requested),
      () => useUiStore.setState({ pinnedFlyout: shown }),
    );
  }, [requested, shown]);

  // Gone without asking: the page changed (the router's own guard has already asked) or the
  // workspace did (the task belongs to the one that was current).
  const closeNow = () => {
    useUiStore.setState({ pinnedFlyout: null });
    setShown(null);
  };
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const workspaceId = useMe().currentWorkspaceId;
  const place = `${pathname}|${workspaceId}`;
  const lastPlace = useRef(place);
  useEffect(() => {
    if (place === lastPlace.current) return;
    lastPlace.current = place;
    closeNow();
  }, [place]);

  // While open, the app's toasts (Undo) show above the fly-in rather than under its dimmed backdrop.
  useEffect(() => {
    if (!toastHost) return;
    const previous = useUiStore.getState().toastHost;
    useUiStore.getState().setToastHost(toastHost);
    return () => {
      if (useUiStore.getState().toastHost === toastHost) useUiStore.getState().setToastHost(previous?.isConnected ? previous : null);
    };
  }, [toastHost]);

  const close = useUiStore((s) => s.closePinnedFlyout);
  const control: FlyoutControl | null = useMemo(
    () =>
      shown && {
        taskId: shown.id,
        show: (id) => useUiStore.getState().openPinnedFlyout({ ...shown, id }),
        close,
        goTo: () =>
          guard.current(() => {
            returnFocus.current = false;
            closeNow();
            void navigate(pinnedTaskRoute(shown));
          }),
        guard,
      },
    // closeNow and navigate are stable in effect: they only touch the store and the router.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, close],
  );

  const changeWidth = (next: number) => {
    setWidth(next);
    writeSheetWidth(browserStorage(), next, FLYOUT_WIDTH_KEY);
  };

  // Esc while the board is still loading (the panel handles its own once it shows).
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    e.preventDefault();
    close();
  };

  return (
    <AnimatePresence
      onExitComplete={() => {
        if (returnFocus.current) (opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>("[data-pinned-pin]"))?.focus();
        opener.current = null;
      }}
    >
      {shown && control && (
        <motion.div
          key="pinned-flyout"
          ref={setFrame}
          data-pinned-flyout
          // Clipped to the content area, so the panel slides in from (and out behind) the sidebar's edge
          // instead of sweeping across the sidebar, where it would vanish while still covering it.
          className="fixed z-[38] overflow-hidden"
          style={rect}
          onKeyDown={onKeyDown}
        >
          {/* A click beside the panel closes it. Clear, not dimmed: the frosted panel stands out on its own. */}
          <div aria-hidden data-pinned-flyout-backdrop className="absolute inset-0" onClick={close} />
          {/* The panel floats (inset, rounded, frosted over the page: [data-pinned-sheet] in index.css),
              except on a narrow window, where it fills the content area. */}
          <motion.div
            data-pinned-sheet
            className={`absolute left-0 overflow-hidden ${
              fullscreen
                ? "inset-y-0 right-0"
                : "top-2 bottom-2 rounded-2xl border border-(--island-border) shadow-[32px_0_48px_-16px_rgb(0_0_0/0.5)]"
            }`}
            style={fullscreen ? undefined : { width: Math.min(width, rect.width) }}
            initial={reduced ? { opacity: 0 } : { x: "-100%" }}
            animate={reduced ? { opacity: 1 } : { x: 0 }}
            exit={reduced ? { opacity: 0 } : { x: "-100%" }}
            transition={reduced ? { duration: 0.15 } : { type: "spring", stiffness: 380, damping: 38 }}
          >
            {!fullscreen && <ResizeHandle width={width} onChange={changeWidth} edge="right" />}
            {/* Menus open inside the fly-in, so a click on one never counts as outside it (the project focus view behind closes on those). */}
            <MenuPortal container={frame}>
              <FlyoutBoard task={shown} control={control} />
            </MenuPortal>
          </motion.div>
          <div ref={setToastHost} className="pointer-events-none absolute inset-0 z-50" />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** The task's own board, drawing only its panel: the backlog, Personal Board, Team Board or a project. */
function FlyoutBoard({ task, control }: { task: PinnedFlyoutTask; control: FlyoutControl }) {
  if (task.isBacklog) return <BacklogTaskFlyout flyout={control} />;
  if (task.isPersonal) return <PersonalFlyout control={control} />;
  return <ProjectFlyout projectId={task.projectId} control={control} />;
}

function PersonalFlyout({ control }: { control: FlyoutControl }) {
  const project = usePersonalProject();
  // Personal Board's tags are the user's personal ones, as on /board.
  return (
    <BoardScopeContext.Provider value="personal">
      {project.data ? <PhaseCanvas detail={project.data} personal filters={NO_FILTERS} onFiltersChange={noop} flyout={control} /> : <Pending error={project.error} />}
    </BoardScopeContext.Provider>
  );
}

function ProjectFlyout({ projectId, control }: { projectId: number; control: FlyoutControl }) {
  // The Team Board is a hidden project with phases from other projects too: open it as /team-board does.
  const teamBoard = useTeamBoard();
  const project = useProject(projectId);
  if (teamBoard.data?.project.id === projectId)
    return <PhaseCanvas detail={teamBoard.data} teamBoard filters={NO_FILTERS} onFiltersChange={noop} flyout={control} />;
  if (!teamBoard.isFetched || !project.data) return <Pending error={project.error} />;
  return <PhaseCanvas detail={project.data} filters={NO_FILTERS} onFiltersChange={noop} flyout={control} />;
}

function Pending({ error }: { error: unknown }) {
  return error ? (
    <div className="p-6">
      <ErrorText error={error} />
    </div>
  ) : (
    <p className="p-6 text-zinc-400">Loading…</p>
  );
}
