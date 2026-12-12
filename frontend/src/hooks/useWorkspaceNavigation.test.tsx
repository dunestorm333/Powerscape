// @vitest-environment jsdom
/*
 * Things from another of the user's workspaces: a pin is labelled with its workspace and opening
 * it switches there first; a notification (or anything else opened the same way) switches too; and
 * a link to a project in another workspace switches once its workspace is known, while one outside
 * the user's workspaces is left alone.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type PinnedTaskDTO, type WorkspaceDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../api/endpoints";
import { PinnedEntry } from "../components/layout/AppShell";
import { meQuery } from "../queries/useAuth";
import { useFollowWorkspace, workspaceKeys } from "../queries/useWorkspaces";
import { useOpenInWorkspace } from "./useWorkspaceNavigation";
import { useUiStore } from "../stores/uiStore";

const me: MeDTO = {
  id: 1,
  email: "me@example.com",
  displayName: "Me",
  systemRole: "member",
  isActive: true,
  avatarUrl: null,
  themePreference: "dark",
  accentColor: "#6366f1",
  hasPassword: true,
  currentWorkspaceId: 1,
  notificationSettings: { ...NOTIFICATION_SETTING_DEFAULTS },
  notificationOverrides: {},
  notificationTemplate: { ...NOTIFICATION_SETTING_DEFAULTS },
  pendingEmailChange: null,
  backgroundUrl: null,
  backgroundEnabled: true,
  mailConfigured: true,
  experimentalFeatures: false,
};

const WORKSPACES: WorkspaceDTO[] = [
  { id: 1, name: "Home", myRole: "member" },
  { id: 2, name: "Research", myRole: "member" },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show(content: ReactNode) {
  vi.spyOn(endpoints, "workspaces").mockResolvedValue({ workspaces: WORKSPACES });
  const switchWorkspace = vi
    .spyOn(endpoints, "switchWorkspace")
    .mockImplementation(async (workspaceId: number) => ({ currentWorkspaceId: workspaceId }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, me);
  qc.setQueryData(workspaceKeys.list(), WORKSPACES);
  const root = createRootRoute({ component: Outlet });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => <>{content}</> });
  const task = createRoute({ getParentRoute: () => root, path: "/projects/$projectId/tasks/$taskId", component: () => <p>Task open</p> });
  const backlog = createRoute({ getParentRoute: () => root, path: "/backlog", component: () => <p>Backlog open</p> });
  const router = createRouter({ routeTree: root.addChildren([home, task, backlog]), history: createMemoryHistory({ initialEntries: ["/"] }) });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, switchWorkspace, qc };
}

const pin = (over: Partial<PinnedTaskDTO>): PinnedTaskDTO =>
  ({
    id: 5,
    projectId: 9,
    title: "Ship it",
    projectName: "Alpha",
    isBacklog: false,
    isPersonal: false,
    workspaceId: 2,
    workspaceName: "Research",
    hasUnreadComments: false,
    dueDate: null,
    status: "todo",
    ...over,
  }) as PinnedTaskDTO;

const names = new Map(WORKSPACES.map((w) => [w.id, w.name]));

describe("pins from other workspaces", () => {
  it("labels a pin with its workspace and switches there before opening it", async () => {
    const { router, switchWorkspace } = show(<PinnedEntry task={pin({})} workspaceNames={names} />);
    const place = await screen.findByText("Research · Alpha");
    fireEvent.click(place);
    await waitFor(() => expect(switchWorkspace).toHaveBeenCalledWith(2));
    await waitFor(() => expect(router.state.location.pathname).toBe("/projects/9/tasks/5"));
  });

  it("opens a pin from the current workspace in the Pinned fly-in, staying on the page, without a switch or a label", async () => {
    useUiStore.setState({ pinnedFlyout: null });
    const { router, switchWorkspace } = show(<PinnedEntry task={pin({ workspaceId: 1, workspaceName: "Home" })} workspaceNames={names} />);
    const pathname = router.state.location.pathname;
    const link = (await screen.findByText("Alpha")).closest("a")!;
    // The link still names the task's own page, for a new tab.
    expect(link.getAttribute("href")).toBe("/projects/9/tasks/5");
    fireEvent.click(link);
    expect(useUiStore.getState().pinnedFlyout).toEqual({ id: 5, projectId: 9, isBacklog: false, isPersonal: false });
    expect(router.state.location.pathname).toBe(pathname);
    expect(switchWorkspace).not.toHaveBeenCalled();
    useUiStore.setState({ pinnedFlyout: null });
  });
});

function OpenProbe({ workspaceId, go }: { workspaceId: number | null; go: () => void }) {
  const openIn = useOpenInWorkspace();
  return (
    <button type="button" onClick={() => openIn(workspaceId, go)}>
      Open
    </button>
  );
}

describe("opening something from another workspace", () => {
  it("switches first, then opens it", async () => {
    const go = vi.fn();
    const before = useUiStore.getState().workspaceSwitch;
    const { switchWorkspace, qc } = show(<OpenProbe workspaceId={2} go={go} />);
    fireEvent.click(await screen.findByRole("button", { name: "Open" }));
    await waitFor(() => expect(go).toHaveBeenCalled());
    // The page transition replays for the new workspace.
    expect(useUiStore.getState().workspaceSwitch).toBe(before + 1);
    expect(switchWorkspace).toHaveBeenCalledWith(2);
    expect(qc.getQueryData<MeDTO>(meQuery.queryKey)?.currentWorkspaceId).toBe(2);
  });

  it("opens Personal Board things and the current workspace's at once", async () => {
    const go = vi.fn();
    const { switchWorkspace } = show(
      <>
        <OpenProbe workspaceId={null} go={go} />
        <OpenProbe workspaceId={1} go={go} />
      </>,
    );
    for (const button of await screen.findAllByRole("button", { name: "Open" })) fireEvent.click(button);
    expect(go).toHaveBeenCalledTimes(2);
    expect(switchWorkspace).not.toHaveBeenCalled();
  });
});

function FollowProbe({ workspaceId }: { workspaceId: number }) {
  useFollowWorkspace(workspaceId);
  return <p>Linked project</p>;
}

describe("a link into another workspace", () => {
  it("switches to the workspace of the project it opened", async () => {
    const { switchWorkspace } = show(<FollowProbe workspaceId={2} />);
    await screen.findByText("Linked project");
    const before = useUiStore.getState().workspaceSwitch;
    await waitFor(() => expect(switchWorkspace).toHaveBeenCalledWith(2));
    expect(switchWorkspace).toHaveBeenCalledTimes(1);
    // The linked page stays as it is: no page transition.
    expect(useUiStore.getState().workspaceSwitch).toBe(before);
  });

  it("leaves a workspace the user isn't in alone", async () => {
    const { switchWorkspace } = show(<FollowProbe workspaceId={7} />);
    await screen.findByText("Linked project");
    await new Promise((r) => setTimeout(r, 20));
    expect(switchWorkspace).not.toHaveBeenCalled();
  });
});
