import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { ApiError, errorMessage } from "./api/client";
import { Button } from "./components/shared/ui";
import { AcceptInvitePage, ForgotPasswordPage, LoginPage, ResetPasswordPage } from "./components/auth/AuthPages";
import { ConfirmEmailPage } from "./components/auth/ConfirmEmailPage";
import { AppShell } from "./components/layout/AppShell";
import { usePageTitle } from "./hooks/usePageTitle";
import { useThemeSync } from "./lib/theme";
import { meQuery } from "./queries/useAuth";
import { workspacesQuery } from "./queries/useWorkspaces";

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: function Root() {
    useThemeSync();
    usePageTitle();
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

/**
 * Settings is for the Global Admin and the current workspace's admins (who see only its Workspace
 * tab); anyone else who opens the URL lands on the roadmap.
 */
const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/settings",
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (me?.systemRole === "global_admin") return;
    const workspaces = me ? await context.queryClient.ensureQueryData(workspacesQuery) : [];
    const current = workspaces.find((w) => w.id === me?.currentWorkspaceId);
    if (current?.myRole !== "admin") throw redirect({ to: "/" });
  },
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

/** The workspace's shared Team board: the same optional `task` search param as the board. */
const teamBoardRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/team-board",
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
  confirmEmailRoute,
  inviteRoute,
  appRoute.addChildren([
    roadmapRoute.addChildren([timelineRoute, projectRoute, projectTaskRoute]),
    boardRoute,
    backlogRoute,
    teamBoardRoute,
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
