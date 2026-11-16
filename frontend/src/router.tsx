import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { ApiError, errorMessage } from "./api/client";
import { Button } from "./components/shared/ui";
import { AcceptInvitePage, ForgotPasswordPage, LoginPage, ResetPasswordPage } from "./components/auth/AuthPages";
import { AppShell } from "./components/layout/AppShell";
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
  // `justReset=1` arrives from the reset page: the sign-in card says so, since nothing else
  // explains why the old password stopped working.
  validateSearch: (search: Record<string, unknown>): { justReset?: "1" } => (search.justReset === "1" ? { justReset: "1" } : {}),
  beforeLoad: async ({ context }) => {
    if (await context.queryClient.ensureQueryData(meQuery)) throw redirect({ to: "/" });
  },
  component: function Login() {
    const { justReset } = loginRoute.useSearch();
    return <LoginPage justReset={justReset === "1"} />;
  },
});

/** The "Forgot password?" form; the login page only links here when mail is on. */
const forgotPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/forgot-password",
  beforeLoad: async ({ context }) => {
    if (await context.queryClient.ensureQueryData(meQuery)) throw redirect({ to: "/" });
  },
  component: ForgotPasswordPage,
});

/** The page a reset link opens. No sign-in redirect: a link lands here from an email, and
 * redeeming one signs every session out anyway — including a session this browser still holds. */
const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reset/$token",
  component: function ResetPasswordRoute() {
    const { token } = resetPasswordRoute.useParams();
    return <ResetPasswordPage token={token} />;
  },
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
 * Layout route for the roadmap tab. What's on screen is rendered by AppShell's page transition
 * (AppShell.tsx) from RoadmapPage, so this route and its children below are URL matchers only.
 */
const roadmapRoute = createRoute({
  getParentRoute: () => appRoute,
  id: "roadmap",
});

// URL matchers only; AppShell renders what's on screen.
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

/** A positive integer id from a search param, or undefined. */
function idParam(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** Where the open task sheet starts: a comment (by id) or the description. */
type SheetSearch = { comment?: number; section?: "description" };

/**
 * Optional `comment` (a comment id, Phase 6.17): the open task sheet scrolls to that comment and
 * briefly highlights it (a mention notification's link, or the card's comment line). Optional
 * `section=description` does the same for the description (the card's description, Phase 6.22).
 */
function commentSearch(search: Record<string, unknown>): SheetSearch {
  const comment = idParam(search.comment);
  return {
    ...(comment === undefined ? {} : { comment }),
    ...(search.section === "description" ? { section: "description" as const } : {}),
  };
}

/** Optional `task` (task id) opens that task's sheet, and `comment` or `section` scrolls it to a part. */
function taskSearch(search: Record<string, unknown>): { task?: number } & SheetSearch {
  const task = idParam(search.task);
  return { ...(task === undefined ? {} : { task }), ...(task === undefined ? {} : commentSearch(search)) };
}

/** A task's detail sheet inside the project's panel (§5.5: the URL reflects the focus state). */
const projectTaskRoute = createRoute({
  getParentRoute: () => roadmapRoute,
  path: "/projects/$projectId/tasks/$taskId",
  validateSearch: commentSearch,
  component: () => null,
});

const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/settings",
});

/** The personal settings page, opened from the header's user badge rather than the sidebar. */
const profileRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/profile",
});

/** Optional `task` (task id) opens that task's sheet. The search bar's filters never reach the views. */
const boardRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/board",
  validateSearch: taskSearch,
});

/** The shared backlog: the same optional `task` search param as the board. */
const backlogRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/backlog",
  validateSearch: taskSearch,
});

const teamRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/team",
});

const archivedRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/archived",
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  forgotPasswordRoute,
  resetPasswordRoute,
  inviteRoute,
  appRoute.addChildren([
    roadmapRoute.addChildren([timelineRoute, projectRoute, projectTaskRoute]),
    boardRoute,
    backlogRoute,
    teamRoute,
    archivedRoute,
    settingsRoute,
    profileRoute,
  ]),
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({ routeTree, context: { queryClient }, defaultPreload: "intent" });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
