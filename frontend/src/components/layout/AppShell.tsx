import type { ReactNode } from "react";
import type { PinnedTaskDTO } from "@powerscape/shared";
import { Link, useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { GanttChart, Inbox, KanbanSquare, LogOut, Pin, Settings, Users } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { crossFade, pageIn, pageOut } from "../../lib/animations";
import { contrastText } from "../../lib/color";
import { pageTab } from "../../lib/pageTab";
import { useMe, useLogout } from "../../queries/useAuth";
import { usePinnedTasks } from "../../queries/usePhases";
import { useProjects } from "../../queries/useProjects";
import { NotificationBell } from "../notifications/NotificationBell";
import { PersonalBoardPage } from "../board/PersonalBoardPage";
import { BacklogPage } from "../backlog/BacklogPage";
import { TeamOverviewPage } from "../overview/TeamOverviewPage";
import { SettingsPage } from "../settings/SettingsPage";
import { CreateProjectDialog } from "../projects/CreateProjectDialog";
import { DueBadge } from "../projects/TaskBadges";
import { SearchHud } from "../search/SearchHud";
import { RoadmapPage } from "../timeline/RoadmapPage";
import { Toaster } from "../shared/ui";
import { KeyboardShortcuts } from "./KeyboardShortcuts";

const navLink =
  "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-100";
const navActive = "bg-zinc-900 text-zinc-100";

/**
 * The page each tab renders. The roadmap tab covers project focus URLs too, and is keyed once for
 * the whole tab so moving from / to a project URL keeps the timeline mounted (§5.5).
 */
const PAGES: Record<ReturnType<typeof pageTab>, React.ComponentType> = {
  roadmap: RoadmapPage,
  board: PersonalBoardPage,
  backlog: BacklogPage,
  team: TeamOverviewPage,
  settings: SettingsPage,
};

/**
 * While the project focus view is open (/projects/:id, §5.5) the header takes the project's
 * colour, so the titlebar reads as the top edge of the view. Null (no focus URL, project not
 * in the list yet — a personal project can't open here) keeps the header in the theme colour.
 */
function useFocusColor(): string | null {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const { data: list } = useProjects();
  if (projectId === undefined) return null;
  const id = Number(projectId);
  if (Number.isNaN(id)) return null;
  // The same source as the focus view: the list entry, kept in step when the colour is edited
  // while the view is open (useProjects).
  const project = list?.projects.find((p) => p.id === id);
  return project?.colorTag ?? null;
}

/** Background is the project colour, text is whatever contrasts, the border a darker mix of it. */
function headerStyle(color: string | null): React.CSSProperties | undefined {
  if (!color) return undefined;
  return {
    background: color,
    color: contrastText(color),
    borderColor: `color-mix(in oklab, ${color} 78%, black)`,
  };
}

export function AppShell() {
  const focusColor = useFocusColor();
  return (
    <div className="flex h-full flex-col">
      {/* The titlebar: the app's name on the left, search in the middle, notifications on the right, across the whole
          window. While a project's focus view is open (§5.5) the header takes the project's colour, so it reads as the
          top edge of the view; the search box (§5.3) stays usable above it. The colour eases in and out. */}
      <header
        data-app-header
        className={`relative z-40 grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-4 border-b border-zinc-800 bg-zinc-950 px-4 py-2 transition-colors duration-300 ${focusColor ? "project-colour-header" : ""}`}
        style={headerStyle(focusColor)}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <img src="/favicon.svg" alt="" className="size-7 shrink-0" />
          <span className="truncate text-base font-semibold tracking-tight">Powerscape</span>
        </div>
        <div className="w-[min(28rem,45vw)]">
          <SearchHud />
        </div>
        <div className="flex justify-end">
          <NotificationBell />
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <MainContent />
      </div>
      <CreateProjectDialog />
      <Toaster />
      <KeyboardShortcuts />
    </div>
  );
}

/**
 * The tab content, with a transition between tabs (§5.3): the current page fades out and the next
 * rises into place; with reduced motion it is a short cross-fade with no travel. The roadmap tab
 * also covers the project focus URLs, so they must not remount while a project is open — both key
 * on pageTab.
 */
function MainContent() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const reduced = useReducedMotion() ?? false;
  const tab = pageTab(pathname);
  const Page = PAGES[tab];
  return (
    <main className="min-h-0 min-w-0 flex-1">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={tab}
          className="h-full overflow-y-auto"
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.994 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduced ? { opacity: 0, transition: crossFade } : { opacity: 0, y: -10, scale: 0.994, transition: pageOut }}
          transition={reduced ? crossFade : pageIn}
        >
          <Page />
        </motion.div>
      </AnimatePresence>
    </main>
  );
}

/** A Pinned item: personal-board tasks open on /board, roadmap tasks in their project. */
function PinnedLink({ task, children }: { task: PinnedTaskDTO; children: ReactNode }) {
  const className = "block rounded-md px-2.5 py-1.5 hover:bg-zinc-900";
  if (task.isBacklog)
    return (
      <Link to="/backlog" search={{ task: task.id }} className={className}>
        {children}
      </Link>
    );
  return task.isPersonal ? (
    <Link to="/board" search={{ task: task.id }} className={className}>
      {children}
    </Link>
  ) : (
    <Link to="/projects/$projectId/tasks/$taskId" params={{ projectId: String(task.projectId), taskId: String(task.id) }} className={className}>
      {children}
    </Link>
  );
}

/**
 * The user's tasks in Do, across all projects, soonest due first; a click opens the task in its
 * project. Anchored at the bottom of the sidebar, with one slowly pulsing red glow around the whole
 * group (not each task) while anything is pinned.
 */
function PinnedList() {
  const { data: pinned = [] } = usePinnedTasks();
  return (
    <section
      aria-labelledby="pinned-heading"
      className={`mx-2 mb-2 flex max-h-[40%] min-h-0 shrink-0 flex-col rounded-xl border p-1.5 ${pinned.length > 0 ? "pinned-glow" : "border-zinc-800"}`}
    >
      <h2 id="pinned-heading" className="flex items-center gap-1.5 px-2.5 pb-1 text-xs font-semibold tracking-wide text-zinc-500 uppercase">
        <Pin size={12} aria-hidden /> Pinned
      </h2>
      {pinned.length === 0 ? (
        <p className="px-2.5 text-xs text-zinc-500">Tasks you pin show up here.</p>
      ) : (
        <ul className="min-h-0 space-y-0.5 overflow-y-auto">
          {pinned.map((t) => (
            <li key={t.id}>
              <PinnedLink task={t}>
                <span className="block truncate text-sm text-zinc-100">{t.title}</span>
                <span className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-500">
                  <span className="min-w-0 truncate">{t.isBacklog ? "Backlog" : t.isPersonal ? "My board" : t.projectName}</span>
                  <DueBadge task={t} />
                </span>
              </PinnedLink>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Sidebar() {
  const me = useMe();
  const logout = useLogout();
  const navigate = useNavigate();

  return (
    <nav aria-label="Main" className="flex w-60 shrink-0 flex-col border-r border-zinc-800 bg-zinc-950">
      <div className="space-y-0.5 px-2 pt-3">
        <Link to="/" className={navLink} activeProps={{ className: navActive }} activeOptions={{ exact: true }}>
          <GanttChart size={16} /> Roadmap
        </Link>
        <Link to="/board" className={navLink} activeProps={{ className: navActive }}>
          <KanbanSquare size={16} /> My board
        </Link>
        <Link to="/backlog" className={navLink} activeProps={{ className: navActive }}>
          <Inbox size={16} /> Backlog
        </Link>
        <Link to="/team" className={navLink} activeProps={{ className: navActive }}>
          <Users size={16} /> Team
        </Link>
        <Link to="/settings" className={navLink} activeProps={{ className: navActive }}>
          <Settings size={16} /> Settings
        </Link>
      </div>

      {/* Reserved for a team / roadmap switcher; projects are opened from the roadmap itself. */}
      <div className="min-h-0 flex-1" />

      <PinnedList />

      <div className="flex items-center gap-2 border-t border-zinc-800 p-3">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-indigo-500/20 text-xs font-semibold text-indigo-200">
          {me.displayName.slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{me.displayName}</div>
          <div className="truncate text-xs text-zinc-500">{me.email}</div>
        </div>
        <button
          type="button"
          aria-label="Sign out"
          title="Sign out"
          onClick={() => logout.mutate(undefined, { onSuccess: () => void navigate({ to: "/login" }) })}
          className="rounded p-1.5 text-zinc-500 hover:bg-zinc-900 hover:text-zinc-100"
        >
          <LogOut size={15} />
        </button>
      </div>
    </nav>
  );
}
