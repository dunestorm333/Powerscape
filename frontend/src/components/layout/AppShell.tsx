import type { ReactNode } from "react";
import { APP_VERSION, DEFAULT_TEAM_BOARD_COLOR, type AppEnv, type PinnedTaskDTO } from "@powerscape/shared";
import { Link, useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { Archive, ChevronRight, GanttChart, House, Inbox, KanbanSquare, LayoutDashboard, LogOut, PanelLeftClose, PanelLeftOpen, Pin, Settings, Users } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { crossFade, pageIn, pageOut } from "../../lib/animations";
import { PAGE_LABEL, pageTab } from "../../lib/pageTab";
import { useMe, useLogout } from "../../queries/useAuth";
import { useAppEnv, useAppName } from "../../queries/useAppConfig";
import { usePinnedTasks } from "../../queries/usePhases";
import { useProjects } from "../../queries/useProjects";
import { useCurrentWorkspace, useWorkspaces } from "../../queries/useWorkspaces";
import { useWorkspaceSettings } from "../../queries/useWorkspaceSettings";
import { useOpenInWorkspace } from "../../hooks/useWorkspaceNavigation";
import { workspaceInitials } from "../workspaces/WorkspaceSwitcher";
import { NotificationBell } from "../notifications/NotificationBell";
import { PersonalBoardPage } from "../board/PersonalBoardPage";
import { BacklogPage } from "../backlog/BacklogPage";
import { TeamBoardPage } from "../board/TeamBoardPage";
import { ArchivedPage } from "../archive/ArchivedPage";
import { TeamOverviewPage } from "../overview/TeamOverviewPage";
import { DashboardPage } from "../dashboard/DashboardPage";
import { SETTINGS_TABS, SettingsPage, useSettingsTabs } from "../settings/SettingsPage";
import { ProfilePage } from "../settings/ProfilePage";
import { CreateProjectDialog } from "../projects/CreateProjectDialog";
import { DueBadge } from "../projects/TaskBadges";
import { SearchHud } from "../search/SearchHud";
import { RoadmapPage } from "../timeline/RoadmapPage";
import { AppLogo } from "../shared/AppLogo";
import { BoardBackground } from "../shared/BoardBackground";
import { Toaster } from "../shared/ui";
import { UnreadDot } from "../projects/UnreadDot";
import { useUiStore } from "../../stores/uiStore";
import { KeyboardShortcuts } from "./KeyboardShortcuts";
import { PinnedTaskFlyout, pinnedTaskRoute } from "./PinnedTaskFlyout";
import { ThemeButton } from "./ThemeButton";
import { WorkspaceSwitcher } from "../workspaces/WorkspaceSwitcher";
import { projectColor } from "../../lib/projectColor";
import { shownBackground } from "../../lib/background";

const navLinkBase = "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-zinc-400 transition-colors hover:text-zinc-100";
const navLink = `${navLinkBase} hover:bg-zinc-900`;
const navActive = "bg-zinc-900 text-zinc-100";
/** An active link tinted with `--nav-accent` (the user's profile colour), like the header avatar. */
const navAccentActive = "bg-[color-mix(in_oklab,var(--nav-accent)_20%,transparent)] text-zinc-100";
/** Its hover while not active: a fainter tint of the same colour. */
const navAccentHover = "hover:bg-[color-mix(in_oklab,var(--nav-accent)_10%,transparent)]";

/**
 * The page each tab renders. The roadmap tab covers project focus URLs too, and is keyed once for
 * the whole tab so moving from / to a project URL keeps the timeline mounted.
 */
const PAGES: Record<ReturnType<typeof pageTab>, React.ComponentType> = {
  home: DashboardPage,
  roadmap: RoadmapPage,
  board: PersonalBoardPage,
  backlog: BacklogPage,
  "team-board": TeamBoardPage,
  team: TeamOverviewPage,
  archived: ArchivedPage,
  settings: SettingsPage,
  profile: ProfilePage,
};

/**
 * The open project's colour (/projects/:id), or null. Null too while the project isn't in the list
 * yet; a personal project can't open here.
 */
function useFocusColor(): string | null {
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const { data: list } = useProjects();
  if (projectId === undefined) return null;
  const project = list?.projects.find((p) => p.id === Number(projectId));
  return project ? projectColor(project) : null;
}

/**
 * Without a background, an open project's tint fills the whole window, behind the header and the
 * sidebar islands and in the gaps around them, not just the focus view: the same mix as the view's
 * own surface (ProjectFocusOverlay), so the two read as one. It fades in and out with the view.
 */
function ProjectTint({ color }: { color: string | null }) {
  const reduced = useReducedMotion() ?? false;
  return (
    <AnimatePresence>
      {color && (
        <motion.div
          key="project-tint"
          aria-hidden
          data-project-tint
          className="pointer-events-none fixed inset-0 -z-10"
          style={{ background: `color-mix(in oklab, ${color} 9%, var(--color-zinc-950))` }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={reduced ? { duration: 0 } : { duration: 0.3 }}
        />
      )}
    </AnimatePresence>
  );
}

/** The label shown under the app's name for each non-production environment. */
const ENV_LABELS: Partial<Record<AppEnv, string>> = {
  development: "Dev Mode",
  staging: "Stg Mode",
};

/** The label's text colour per environment; development stays red. */
const ENV_TEXT: Partial<Record<AppEnv, string>> = {
  development: "text-red-600",
  staging: "text-green-600",
};

/**
 * A red second line under the app's name while this instance runs as development or staging
 * (APP_ENV on the server, GET /api/config), so nobody mistakes it for production. In production
 * it renders nothing and the name sits alone.
 *
 * It sits on a white rounded pill rather than directly on the header, because the header takes the
 * open project's colour and a red project colour makes red text unreadable. The white
 * surface keeps the label legible on every colour, and the border keeps it distinct on a light one.
 */
export function EnvLabel() {
  const env = useAppEnv();
  const appName = useAppName();
  const label = env ? ENV_LABELS[env] : undefined;
  if (!label) return null;
  return (
    <span
      title={`This ${appName} instance runs in ${env} mode`}
      className={`w-fit rounded-full border border-white/70 bg-white px-2 py-[2px] text-[10px] leading-none font-bold tracking-[0.18em] uppercase ${env ? ENV_TEXT[env] : ""}`}
    >
      {label}
    </span>
  );
}

/**
 * The signed-in user, the theme button and the sign-out button, at the far right of the header. The
 * avatar and name are one link: they open the personal settings (the Profile page). The avatar wears the user's
 * profile colour (see the [data-accent-avatar] rule in index.css).
 */
function UserBadge() {
  const me = useMe();
  const logout = useLogout();
  const navigate = useNavigate();
  return (
    <div className="flex items-center gap-2 border-l border-current/20 pl-3">
      <Link
        to="/profile"
        title={`Personal settings — ${me.displayName} (${me.email})`}
        className="flex min-w-0 items-center gap-2 rounded-full py-1 pr-1 transition-colors hover:bg-current/10"
      >
        <span
          data-app-avatar
          data-accent-avatar
          style={{ "--avatar-accent": me.accentColor } as React.CSSProperties}
          className="flex size-8 shrink-0 items-center justify-center rounded-full border border-current/50 text-xs font-semibold"
          aria-hidden
        >
          {me.displayName.slice(0, 1).toUpperCase()}
        </span>
        <span className="hidden max-w-32 truncate text-sm font-medium lg:inline">{me.displayName}</span>
        <span className="sr-only">Personal settings</span>
      </Link>
      <ThemeButton />
      <button
        type="button"
        aria-label="Sign out"
        title="Sign out"
        onClick={() => logout.mutate(undefined, { onSuccess: () => void navigate({ to: "/login" }) })}
        className="rounded p-1.5 opacity-70 hover:bg-black/10 hover:opacity-100"
      >
        <LogOut size={15} />
      </button>
    </div>
  );
}

/**
 * Where the user is, after the divider: the workspace switcher, the page (no chevron between them:
 * the switcher is a control, not a step), then the open project's name or the open Settings tab.
 * The project name shrinks and truncates first; the switcher and the page label always show.
 */
export function Breadcrumb() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const { data: list } = useProjects();
  const tab = pageTab(pathname);
  const project = projectId === undefined ? undefined : list?.projects.find((p) => p.id === Number(projectId));
  const page = PAGE_LABEL[tab];
  const reduced = useReducedMotion() ?? false;
  // On Settings, the open tab (Global or Workspace) is the last crumb.
  const settingsOpen = useSettingsTabs().tab;
  const settingsLabel = tab === "settings" ? SETTINGS_TABS.find((t) => t.value === settingsOpen)!.label : undefined;
  return (
    <nav aria-label="Breadcrumb" className="min-w-0 border-l border-current/20 pl-4 text-sm">
      <ol className="flex min-w-0 items-center gap-1.5">
        <li className="mr-1.5 flex shrink-0">
          <WorkspaceSwitcher />
        </li>
        <li className="shrink-0">
          {project ? (
            <Link to="/" className="font-bold hover:underline">
              {page}
            </Link>
          ) : (
            <span aria-current={settingsLabel ? undefined : "page"} className="font-bold">
              {page}
            </span>
          )}
        </li>
        {settingsLabel && (
          <>
            <li aria-hidden className="shrink-0 opacity-60">
              <ChevronRight size={14} />
            </li>
            <li aria-current="page" className="relative shrink-0">
              {/* The tab's name slides in as the tab changes. */}
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={settingsLabel}
                  data-settings-crumb
                  className="block"
                  initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  transition={crossFade}
                >
                  {settingsLabel}
                </motion.span>
              </AnimatePresence>
            </li>
          </>
        )}
        {project && (
          <>
            <li aria-hidden className="shrink-0 opacity-60">
              <ChevronRight size={14} />
            </li>
            <li aria-current="page" className="min-w-0 truncate font-normal" title={project.name}>
              {project.name}
            </li>
          </>
        )}
      </ol>
    </nav>
  );
}

export function AppShell() {
  const appName = useAppName();
  // The user's background (the Profile page) lies behind the whole app, on every page.
  const background = shownBackground(useMe());
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const focusColor = useFocusColor();
  return (
    // data-shell-bg frosts the header and the sidebar over the background (index.css); with a project's
    // focus view open (data-project-open), the roadmap fades out so the background shows through the view.
    <div
      className="flex h-full flex-col"
      data-shell-bg={background ? "" : undefined}
      data-project-open={projectId !== undefined ? "" : undefined}
    >
      {background ? <BoardBackground url={background} /> : <ProjectTint color={focusColor} />}
      {/* The titlebar: the app's name on the left, search in the middle, notifications on the right, across the whole
          window. It floats like the sidebar: an island inset 8px from the window's edges, frosted over a board
          background. (An open project's colour is on its own floating card, not here.) */}
      <header
        data-app-header
        className="relative z-40 mx-2 mt-2 flex shrink-0 items-center gap-4 rounded-xl border border-(--island-border) bg-zinc-950 px-4 py-2"
      >
        {/* The app's name and its environment label, before the divider. */}
        <div className="flex shrink-0 items-center gap-2.5">
          {/* Two versions of the logo: one for a dark header, one for a light header (see index.css). */}
          <AppLogo size="header" />
          <span className="flex min-w-0 flex-col items-start justify-center gap-0.5">
            <span title={appName} className="max-w-48 truncate text-base leading-none font-semibold tracking-tight">
              {appName}
            </span>
            <EnvLabel />
          </span>
        </div>
        <Breadcrumb />
        {/* The search box gives up width before the breadcrumb does, so the workspace name stays readable. */}
        <div className="ml-auto flex min-w-0 shrink-[8] items-center gap-2">
          {/* Below 900px the box folds into an icon and unfolds over the whole titlebar. */}
          {/* A small box that, open, grows leftwards over the breadcrumb to the results panel's width. */}
          <div className="flex min-w-0 shrink justify-end min-[900px]:w-40 min-[900px]:shrink-0">
            <SearchHud />
          </div>
          <NotificationBell />
          <UserBadge />
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <MainContent />
      </div>
      <PinnedTaskFlyout />
      <CreateProjectDialog />
      <Toaster />
      <KeyboardShortcuts />
    </div>
  );
}

/**
 * The tab content, with a transition between tabs: the current page fades out and the next
 * rises into place; with reduced motion it is a short cross-fade with no travel. The roadmap tab
 * also covers the project focus URLs, so they must not remount while a project is open — both key
 * on pageTab. A workspace switch from the switcher, a pin or a notification plays the same
 * transition on every page; a followed link keeps the page as it is.
 */
function MainContent() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const reduced = useReducedMotion() ?? false;
  const tab = pageTab(pathname);
  const Page = PAGES[tab];
  const workspaceSwitch = useUiStore((s) => s.workspaceSwitch);
  const hidden = useUiStore((s) => s.workspaceSwitching);
  return (
    <main className="min-h-0 min-w-0 flex-1">
      <AnimatePresence mode="wait" initial={false}>
        {hidden ? (
          // Empty while a workspace switch runs: the old page has faded out, the new one follows.
          <motion.div key="switching" className="h-full" exit={{ opacity: 0, transition: { duration: 0 } }} />
        ) : (
          <motion.div
            key={`${tab}:${workspaceSwitch}`}
            // relative: absolutely positioned descendants (sr-only labels, popovers) are placed in
            // this scroller rather than the document, so they can't make the window scroll too.
            className="relative h-full overflow-y-auto"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.994 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0, transition: crossFade } : { opacity: 0, y: -10, scale: 0.994, transition: pageOut }}
            transition={reduced ? crossFade : pageIn}
          >
            <Page />
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}

/**
 * A Pinned item: a click opens the task in the Pinned fly-in over the current page, which stays as it
 * is. The link still points at the task's own board (backlog tasks on /backlog, personal-board tasks
 * on /board, roadmap tasks in their project), so a modified or middle click opens it there in a new
 * tab. A task in another of the user's workspaces switches to that workspace and opens it there.
 */
function PinnedLink({ task, children }: { task: PinnedTaskDTO; children: ReactNode }) {
  const navigate = useNavigate();
  const me = useMe();
  const openIn = useOpenInWorkspace();
  const openFlyout = useUiStore((s) => s.openPinnedFlyout);
  const elsewhere = task.workspaceId !== null && task.workspaceId !== me.currentWorkspaceId;
  const onClick = (e: React.MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const target = { id: task.id, projectId: task.projectId, isBacklog: task.isBacklog, isPersonal: task.isPersonal };
    if (elsewhere) openIn(task.workspaceId, () => void navigate(pinnedTaskRoute(target)));
    else openFlyout(target);
  };
  return (
    <Link {...pinnedTaskRoute(task)} className="block rounded-md px-2.5 py-1.5 hover:bg-zinc-900" onClick={onClick}>
      {children}
    </Link>
  );
}

/** One Pinned entry: the title, then where it lives (with its workspace when not the current one) and when it's due. */
export function PinnedEntry({ task, workspaceNames }: { task: PinnedTaskDTO; workspaceNames: ReadonlyMap<number, string> }) {
  const me = useMe();
  const where = task.isBacklog ? "Backlog" : task.isPersonal ? "Personal Board" : task.projectName;
  const workspace = task.workspaceId !== null && task.workspaceId !== me.currentWorkspaceId ? workspaceNames.get(task.workspaceId) : undefined;
  const place = workspace ? `${workspace} · ${where}` : where;
  return (
    <PinnedLink task={task}>
      <span className="flex items-center gap-1.5">
        {/* Unread comments. The group glows red, so the dot wears the theme's ink with a red ring. */}
        {task.hasUnreadComments && <UnreadDot tone="ink" />}
        <span className="block min-w-0 truncate text-sm text-zinc-100" title={task.title}>
          {task.title}
        </span>
      </span>
      <span className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-500">
        <span className="min-w-0 truncate" title={place} data-pinned-place>
          {place}
        </span>
        <DueBadge task={task} />
      </span>
    </PinnedLink>
  );
}

/** Workspace names by id, for labelling things from other workspaces. */
function useWorkspaceNames(): ReadonlyMap<number, string> {
  const { data } = useWorkspaces();
  return useMemo(() => new Map((data ?? []).map((w) => [w.id, w.name])), [data]);
}

/**
 * The user's tasks in Do, across all projects of every workspace and Personal Board, soonest due first; a
 * click opens the task in its project. Anchored at the bottom of the sidebar, with one slowly pulsing red glow around the whole
 * group (not each task) while anything is pinned.
 */
function PinnedList({ collapsed }: { collapsed: boolean }) {
  const { data: pinned = [] } = usePinnedTasks();
  const workspaceNames = useWorkspaceNames();
  if (collapsed) return <PinnedPin pinned={pinned} workspaceNames={workspaceNames} />;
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
              <PinnedEntry task={t} workspaceNames={workspaceNames} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The collapsed sidebar's Pinned group: one glowing pin (only while something is pinned) that
 * opens the list in a floating panel beside the rail.
 */
function PinnedPin({ pinned, workspaceNames }: { pinned: PinnedTaskDTO[]; workspaceNames: ReadonlyMap<number, string> }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  useEffect(() => {
    if (pinned.length === 0) setOpen(false);
  }, [pinned.length]);
  if (pinned.length === 0) return null;
  return (
    <div ref={ref} className="relative mb-2 flex justify-center">
      <button
        type="button"
        data-pinned-pin
        aria-label={`Pinned tasks (${pinned.length})`}
        aria-expanded={open}
        title={`Pinned (${pinned.length})`}
        onClick={() => setOpen((o) => !o)}
        className="pinned-glow flex size-9 items-center justify-center rounded-xl border text-red-300 hover:text-red-200"
      >
        <Pin size={16} aria-hidden />
      </button>
      {open && (
        <div
          role="region"
          aria-label="Pinned"
          className="absolute bottom-0 left-full z-50 ml-2 max-h-80 w-64 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-950 p-1.5 shadow-xl"
          onClick={() => setOpen(false)}
        >
          <ul className="space-y-0.5">
            {pinned.map((t) => (
              <li key={t.id}>
                <PinnedEntry task={t} workspaceNames={workspaceNames} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * The running version, from the one APP_VERSION constant, at the very bottom of the
 * sidebar. Expanded, it sits below the Pinned group, outside its border and glow; the narrow rail
 * has no room for the text, so there the bottom strip only carries it as a tooltip.
 */
export function AppVersion({ collapsed }: { collapsed: boolean }) {
  if (collapsed) return <div data-app-version title={`Powerscape v${APP_VERSION}`} className="h-3 shrink-0" />;
  return (
    <p data-app-version className="shrink-0 px-4 pb-2 text-xs text-zinc-500">
      v{APP_VERSION}
    </p>
  );
}

function Sidebar() {
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const me = useMe();
  const items = [
    { to: "/dashboard", label: "Home", icon: House },
    { to: "/", label: "Roadmap", icon: GanttChart, exact: true },
    { to: "/board", label: "Personal Board", icon: KanbanSquare },
    { to: "/team-board", label: "Team Board", icon: LayoutDashboard },
    { to: "/backlog", label: "Backlog", icon: Inbox },
    { to: "/team", label: "Team", icon: Users },
    { to: "/archived", label: "Archived", icon: Archive },
    { to: "/settings", label: "Settings", icon: Settings },
  ] as const;
  // Home is experimental: only users who opted in see it.
  const pages = items.filter((item) => item.to !== "/dashboard" || me.experimentalFeatures);
  // The workspace's pages sit in a group under its badge; Personal Board is outside it, at the bottom.
  const GROUPED = new Set<string>(["/dashboard", "/", "/team-board", "/backlog", "/team", "/archived"]);
  const grouped = pages.filter((item) => GROUPED.has(item.to));
  const outside = pages.filter((item) => !GROUPED.has(item.to) && item.to !== "/board");
  const board = pages.filter((item) => item.to === "/board");
  const current = useCurrentWorkspace();
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";

  const teamColor = useWorkspaceSettings().data?.teamBoardColor ?? DEFAULT_TEAM_BOARD_COLOR;
  const renderLink = (item: (typeof items)[number]) => {
    const { to, label, icon: Icon } = item;
    // Personal Board is the user's own page, so its highlight wears their profile colour; the Team Board's
    // wears the colour its workspace's admins chose.
    const accent = to === "/board" ? me.accentColor : to === "/team-board" ? teamColor : undefined;
    const personal = accent !== undefined;
    return (
      <Link
        key={to}
        to={to}
        aria-label={collapsed ? label : undefined}
        title={collapsed ? label : undefined}
        className={`${personal ? navLinkBase : navLink} ${collapsed ? "justify-center px-0" : ""}`}
        style={personal ? ({ "--nav-accent": accent } as React.CSSProperties) : undefined}
        activeProps={{ className: personal ? navAccentActive : navActive }}
        inactiveProps={personal ? { className: navAccentHover } : undefined}
        activeOptions={"exact" in item ? { exact: true } : undefined}
      >
        <Icon size={16} className="shrink-0" />
        {!collapsed && label}
      </Link>
    );
  };

  return (
    <nav
      aria-label="Main"
      data-app-sidebar
      // Floats: a card inset from the window's edges, with a gap before the page (contentRect starts past it).
      className={`relative z-[36] m-2 flex shrink-0 flex-col rounded-xl border border-(--island-border) bg-zinc-950 transition-[width] duration-200 ${collapsed ? "w-14" : "w-60"}`}
    >
      <div className="space-y-0.5 px-2 pt-3">
        <div
          role="group"
          aria-label={current ? `${current.name} pages` : "Pages"}
          data-workspace-group
          className={`relative mt-1.5 space-y-0.5 rounded-lg border border-zinc-800 ${collapsed ? "p-0.5 pt-3" : "p-1 pt-3.5"}`}
        >
          {/* The badge is a tab on the group's top edge; its full name is in the tooltip and the group's label. */}
          {current && (
            // Straddles the top border; the opaque backing hides the border under the badge's tint.
            <span
              title={current.name}
              aria-hidden
              data-workspace-badge
              className={`absolute -top-2.5 rounded-md bg-zinc-950 ${collapsed ? "left-1/2 -translate-x-1/2" : "left-2"}`}
            >
              {/* The header badge's colours: a tint and border of the text colour. */}
              <span className="flex h-5 min-w-6 items-center justify-center rounded-md border border-current/30 bg-current/10 px-1 text-[11px] leading-none font-bold tracking-wide text-zinc-100">
                {workspaceInitials(current.name)}
              </span>
            </span>
          )}
          {grouped.map(renderLink)}
        </div>
        {/* mt-1.5 matches the separator's gap, so the group, these links and the rule are evenly spaced. */}
        <div className="mt-1.5 space-y-0.5">
          {outside.map(renderLink)}
          {board.map(renderLink)}
        </div>
        <div role="separator" className="mx-1 my-1.5 border-t border-zinc-800" />
        <button
          type="button"
          aria-label={collapsed ? toggleLabel : undefined}
          title={collapsed ? toggleLabel : undefined}
          aria-expanded={!collapsed}
          onClick={toggleSidebar}
          className={`${navLink} w-full ${collapsed ? "justify-center px-0" : ""}`}
        >
          <ToggleIcon size={16} className="shrink-0" />
          {!collapsed && toggleLabel}
        </button>
      </div>

      {/* Projects are opened from the roadmap itself; the workspace switcher lives in the header. */}
      <div className="min-h-0 flex-1" />

      <PinnedList collapsed={collapsed} />

      <AppVersion collapsed={collapsed} />
    </nav>
  );
}
