import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect, useParams, useRouter } from "@tanstack/react-router";
import { AnimatePresence } from "motion/react";
import { ApiError, errorMessage } from "./api/client";
import { Button } from "./components/shared/ui";
import { AcceptInvitePage, LoginPage } from "./components/auth/AuthPages";
import { PersonalBoardPage } from "./components/board/PersonalBoardPage";
import { AppShell } from "./components/layout/AppShell";
import { TeamOverviewPage } from "./components/overview/TeamOverviewPage";
import { ProjectFocusOverlay } from "./components/projects/ProjectFocusOverlay";
import { SettingsPage } from "./components/settings/SettingsPage";
import { TimelineView } from "./components/timeline/TimelineView";
import { useThemeSync } from "./lib/theme";
import { meQuery } from "./queries/useAuth";

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: function Root() {
    useThemeSync();
    return <Outlet />;
  },
  errorComponent: function RootError({ error, reset }) {
    const router = useRouter();
    return (
      <div className="flex min-h-full items-center justify-center p-4">
        <div className="card max-w-sm text-center">
          <h1 className="mb-1 text-base font-semibold">Can't load Powerscape</h1>
          <p className="mb-4 text-zinc-400">
            {error instanceof ApiError && error.status >= 500 ? "The server isn't responding. It may still be starting up." : errorMessage(error)}
          </p>
          <Button
            variant="primary"
            onClick={() => {
              reset();
              void router.invalidate();
            }}
          >
            Try again
          </Button>
        </div>
      </div>
    );
  },
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  beforeLoad: async ({ context }) => {
    if (await context.queryClient.ensureQueryData(meQuery)) throw redirect({ to: "/" });
  },
  component: LoginPage,
});

const inviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invite/$token",
  component: function InviteRoute() {
    const { token } = inviteRoute.useParams();
    return <AcceptInvitePage token={token} />;
  },
});

/** Everything below requires a signed-in user. */
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: async ({ context }) => {
    if (!(await context.queryClient.ensureQueryData(meQuery))) throw redirect({ to: "/login" });
  },
  component: AppShell,
});

/**
 * The roadmap stays mounted under project URLs: opening a project shows it as a focus panel
 * over the (defocused) roadmap rather than navigating to another page (PROJECT_PLAN.md §5.5).
 */
const roadmapRoute = createRoute({
  getParentRoute: () => appRoute,
  id: "roadmap",
  component: function RoadmapLayout() {
    const { projectId } = useParams({ strict: false }) as { projectId?: string };
    const focused = projectId ? Number(projectId) : null;
    return (
      <>
        <TimelineView />
        <AnimatePresence>
          {/* Keyed per project so forms reset and switching projects zooms out and back in. */}
          {focused !== null && <ProjectFocusOverlay key={focused} projectId={focused} />}
        </AnimatePresence>
        <Outlet />
      </>
    );
  },
});

// URL matchers only; the roadmap layout renders what's on screen.
const timelineRoute = createRoute({
  getParentRoute: () => roadmapRoute,
  path: "/",
  component: () => null,
});

const projectRoute = createRoute({
  getParentRoute: () => roadmapRoute,
  path: "/projects/$projectId",
  component: () => null,
});

/** A task's detail sheet inside the project's panel (§5.5: the URL reflects the focus state). */
const projectTaskRoute = createRoute({
  getParentRoute: () => roadmapRoute,
  path: "/projects/$projectId/tasks/$taskId",
  component: () => null,
});

const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/settings",
  component: SettingsPage,
});

/** Optional `tag` (tag id) pre-filters the board; `task` (task id) opens that task's sheet. */
const boardRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/board",
  validateSearch: (search: Record<string, unknown>): { tag?: number; task?: number } => {
    const tag = Number(search.tag);
    const task = Number(search.task);
    return { ...(Number.isInteger(tag) && tag > 0 ? { tag } : {}), ...(Number.isInteger(task) && task > 0 ? { task } : {}) };
  },
  component: PersonalBoardPage,
});

const teamRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/team",
  component: TeamOverviewPage,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  inviteRoute,
  appRoute.addChildren([roadmapRoute.addChildren([timelineRoute, projectRoute, projectTaskRoute]), boardRoute, teamRoute, settingsRoute]),
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({ routeTree, context: { queryClient }, defaultPreload: "intent" });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
