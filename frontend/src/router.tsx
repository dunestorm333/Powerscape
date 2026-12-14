import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { ApiError, errorMessage } from "./api/client";
import { Button } from "./components/shared/ui";
import { AcceptInvitePage, ForgotPasswordPage, LoginPage, ResetPasswordPage } from "./components/auth/AuthPages";
import { ConfirmEmailPage } from "./components/auth/ConfirmEmailPage";
import { AppShell } from "./components/layout/AppShell";
import { useFaviconSync } from "./hooks/useFaviconSync";
import { usePageTitle } from "./hooks/usePageTitle";
import { useThemeSync } from "./lib/theme";
import { useAppName } from "./queries/useAppConfig";
import { meQuery } from "./queries/useAuth";

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: function Root() {
    useThemeSync();
    usePageTitle();
    useFaviconSync();
    return <Outlet />;
  },
  errorComponent: function RootError({ error, reset }) {
    const router = useRouter();
    const appName = useAppName();
    return (
      <div className="flex min-h-full items-center justify-center p-4">
        <div className="card max-w-sm text-center">
          <h1 className="mb-1 text-base font-semibold wrap-anywhere">Can't load {appName}</h1>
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
  // `next` is the in-app path to return to after signing in (an emailed link opened while signed out).
  validateSearch: (search: Record<string, unknown>): { justReset?: "1"; next?: string } => ({
    ...(search.justReset === "1" ? { justReset: "1" as const } : {}),
    ...(typeof search.next === "string" && /^\/(?!\/)/.test(search.next) ? { next: search.next } : {}),
  }),
  beforeLoad: async ({ context }) => {
    if (await context.queryClient.ensureQueryData(meQuery)) throw redirect({ to: "/" });
  },
  component: function Login() {
    const { justReset, next } = loginRoute.useSearch();
    return <LoginPage justReset={justReset === "1"} next={next} />;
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

/**
 * The page an email-change link opens. Signed out, it goes to sign-in and comes back here; the
 * token is redeemed only by the signed-in owner of the pending change.
 */
const confirmEmailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/confirm-email/$token",
  beforeLoad: async ({ context, params }) => {
    if (!(await context.queryClient.ensureQueryData(meQuery))) {
      throw redirect({ to: "/login", search: { next: `/confirm-email/${encodeURIComponent(params.token)}` } });
    }
  },
  component: function ConfirmEmailRoute() {
    const { token } = confirmEmailRoute.useParams();
    return <ConfirmEmailPage token={token} />;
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
 * Optional `comment` (a comment id): the open task sheet scrolls to that comment and
 * briefly highlights it (a mention notification's link, or the card's comment line). Optional
 * `section=description` does the same for the description (the card's description).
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

/** A task's detail sheet inside the project's panel (the URL reflects the focus state). */
const projectTaskRoute = createRoute({
  getParentRoute: () => roadmapRoute,
  path: "/projects/$projectId/tasks/$taskId",
  validateSearch: commentSearch,
  component: () => null,
});

/** Settings is everyone's; which of its tabs a user has depends on their role (see SettingsPage). */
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

/** The backlog: the same optional `task` search param as the board. */
const backlogRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/backlog",
  validateSearch: taskSearch,
});

/** The workspace's Team Board: the same optional `task` search param as the board. */
const teamBoardRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/team-board",
  validateSearch: taskSearch,
});

/** The page's former address: bookmarks and links still land on it. */
const oldTeamBoardRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/unscheduled",
  validateSearch: taskSearch,
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/team-board", search });
  },
});

/**
 * The Home dashboard: what needs the user, how the portfolio is doing and what changed. It is
 * experimental, so without the user's opt-in it goes to the roadmap.
 */
const dashboardRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/dashboard",
  beforeLoad: async ({ context }) => {
    if (!(await context.queryClient.ensureQueryData(meQuery))?.experimentalFeatures) throw redirect({ to: "/" });
  },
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
  confirmEmailRoute,
  inviteRoute,
  appRoute.addChildren([
    roadmapRoute.addChildren([timelineRoute, projectRoute, projectTaskRoute]),
    dashboardRoute,
    boardRoute,
    backlogRoute,
    teamBoardRoute,
    oldTeamBoardRoute,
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
