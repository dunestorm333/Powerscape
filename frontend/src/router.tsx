import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { ApiError, errorMessage } from "./api/client";
import { Button } from "./components/shared/ui";
import { AcceptInvitePage, LoginPage } from "./components/auth/AuthPages";
import { AppShell } from "./components/layout/AppShell";
import { ProjectDetail } from "./components/projects/ProjectDetail";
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

const timelineRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  component: TimelineView,
});

const projectRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/projects/$projectId",
  component: function ProjectRoute() {
    const { projectId } = projectRoute.useParams();
    // Remount per project so forms reset.
    return <ProjectDetail key={projectId} projectId={Number(projectId)} />;
  },
});

const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/settings",
  component: SettingsPage,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  inviteRoute,
  appRoute.addChildren([timelineRoute, projectRoute, settingsRoute]),
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({ routeTree, context: { queryClient }, defaultPreload: "intent" });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
