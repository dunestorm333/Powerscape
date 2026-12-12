// @vitest-environment jsdom
/*
 * The header's workspace switcher: the current workspace's initials with its full name on hover, the
 * list alphabetical with a tick on the current one and scrolling when long, the admin entries only
 * for the people who may use them, keyboard operation, and a switch that closes an open project.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type WorkspaceDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { meQuery } from "../../queries/useAuth";
import { workspaceKeys } from "../../queries/useWorkspaces";
import { useUiStore } from "../../stores/uiStore";
import { WorkspaceSwitcher, workspaceInitials } from "./WorkspaceSwitcher";

const LONG = "The quite remarkably long name of a workspace that will never fit in the header";

function makeMe(systemRole: MeDTO["systemRole"], currentWorkspaceId: number | null = 2): MeDTO {
  return {
    id: 1,
    email: "me@example.com",
    displayName: "Me",
    systemRole,
    isActive: true,
    avatarUrl: null,
    themePreference: "dark",
    accentColor: "#6366f1",
    hasPassword: true,
    currentWorkspaceId,
    notificationSettings: { ...NOTIFICATION_SETTING_DEFAULTS },
    notificationOverrides: {},
    notificationTemplate: { ...NOTIFICATION_SETTING_DEFAULTS },
    pendingEmailChange: null,
    backgroundUrl: null,
    backgroundEnabled: true,
    mailConfigured: true,
    experimentalFeatures: false,
  };
}

const WORKSPACES: WorkspaceDTO[] = [
  { id: 1, name: "zeta", myRole: "member" },
  { id: 2, name: LONG, myRole: "member" },
  { id: 3, name: "Alpha", myRole: "admin" },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function show({
  role = "member",
  workspaces = WORKSPACES,
  current = 2,
  path = "/",
}: { role?: MeDTO["systemRole"]; workspaces?: WorkspaceDTO[]; current?: number | null; path?: string } = {}) {
  vi.spyOn(endpoints, "workspaces").mockResolvedValue({ workspaces });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, makeMe(role, current));
  const root = createRootRoute({
    component: () => (
      <>
        <WorkspaceSwitcher />
        <Outlet />
      </>
    ),
  });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => <p>Roadmap</p> });
  const projectRoute = createRoute({ getParentRoute: () => root, path: "/projects/$projectId", component: () => <p>Project open</p> });
  const board = createRoute({ getParentRoute: () => root, path: "/board", component: () => <p>Board</p> });
  const router = createRouter({
    routeTree: root.addChildren([home, projectRoute, board]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  const trigger = await screen.findByRole("button", { name: /^Workspace: / });
  await waitFor(() => expect(qc.getQueryData(workspaceKeys.list())).toBeDefined());
  return { qc, router, trigger };
}

function openMenu(trigger: HTMLElement) {
  fireEvent.click(trigger);
  return screen.getByRole("menu", { name: "Workspaces" });
}

describe("WorkspaceSwitcher", () => {
  it("shows the current workspace's initials as a badge, with the full name as its title and label", async () => {
    const { trigger } = await show();
    await waitFor(() => expect(trigger.getAttribute("title")).toBe(LONG));
    // The loading dash rolls out as the initials roll in.
    await waitFor(() => expect(trigger.querySelector("[data-workspace-badge]")!.textContent).toBe("TQR"));
    expect(trigger.getAttribute("aria-label")).toBe(`Workspace: ${LONG}. Switch workspace`);
    // The full name sits beside the badge on a wide window only, truncating when long.
    const name = trigger.querySelector("[data-workspace-name]")!;
    expect(name.textContent).toBe(LONG);
    expect(name.className).toContain("hidden");
    expect(name.className).toContain("lg:block");
    expect(name.className).toContain("truncate");
  });

  it("makes one initial per unique word, at least one and at most three", () => {
    // One letter per unique word, from one up to three.
    expect(workspaceInitials("Default")).toBe("D");
    expect(workspaceInitials("My Project")).toBe("MP");
    expect(workspaceInitials("project alpha")).toBe("PA");
    expect(workspaceInitials("Research and Development")).toBe("RAD");
    expect(workspaceInitials("Research and Development Team")).toBe("RAD");
    expect(workspaceInitials("Team team TEAM")).toBe("T");
    expect(workspaceInitials("Sales and sales Ops")).toBe("SAO");
    expect(workspaceInitials("R&D — Labs")).toBe("RDL");
    expect(workspaceInitials("élan vital")).toBe("ÉV");
    expect(workspaceInitials("x")).toBe("X");
    expect(workspaceInitials("!!!")).toBe("?");
  });

  it("lists the workspaces alphabetically with a tick on the current one", async () => {
    const { trigger } = await show();
    await waitFor(() => expect(trigger.getAttribute("title")).toBe(LONG));
    const menu = openMenu(trigger);
    const items = within(menu).getAllByRole("menuitemradio");
    expect(items.map((i) => i.textContent)).toEqual(["Alpha", LONG, "zeta"]);
    expect(items.map((i) => i.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    expect(items[1]!.getAttribute("title")).toBe(LONG);
  });

  it("scrolls the list when there are many workspaces, keeping the actions in view", async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, name: `Workspace ${String(i + 1).padStart(2, "0")}`, myRole: "admin" as const }));
    const { trigger } = await show({ role: "global_admin", workspaces: many, current: 1 });
    await waitFor(() => expect(trigger.getAttribute("title")).toBe("Workspace 01"));
    const menu = openMenu(trigger);
    expect(within(menu).getAllByRole("menuitemradio")).toHaveLength(60);
    const list = menu.querySelector("[data-switcher-list]")!;
    expect(list.className).toContain("overflow-y-auto");
    expect(list.className).toContain("min-h-0");
    // The menu is capped to the window (a max height) and the actions sit outside the scroller.
    expect(menu.className).toContain("flex-col");
    const newItem = within(menu).getByRole("menuitem", { name: "New workspace…" });
    expect(list.contains(newItem)).toBe(false);
  });

  it("offers New workspace only to the Global Admin and Manage members to admins", async () => {
    // A plain member of the current workspace: neither entry.
    let { trigger } = await show();
    await waitFor(() => expect(trigger.getAttribute("title")).toBe(LONG));
    let menu = openMenu(trigger);
    expect(within(menu).queryByRole("menuitem", { name: "New workspace…" })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: "Manage members…" })).toBeNull();
    cleanup();

    // An admin of the current workspace: Manage members only.
    ({ trigger } = await show({ current: 3 }));
    await waitFor(() => expect(trigger.getAttribute("title")).toBe("Alpha"));
    menu = openMenu(trigger);
    expect(within(menu).queryByRole("menuitem", { name: "New workspace…" })).toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "Manage members…" })).toBeTruthy();
    cleanup();

    // The Global Admin: both, even in a workspace they are only a member of.
    ({ trigger } = await show({ role: "global_admin" }));
    await waitFor(() => expect(trigger.getAttribute("title")).toBe(LONG));
    menu = openMenu(trigger);
    expect(within(menu).getByRole("menuitem", { name: "New workspace…" })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: "Manage members…" })).toBeTruthy();
  });

  it("is keyboard operable: arrows move, Enter switches, Escape closes and returns focus", async () => {
    const put = vi.spyOn(endpoints, "switchWorkspace").mockResolvedValue({ currentWorkspaceId: 1 });
    const { trigger, qc } = await show();
    await waitFor(() => expect(trigger.getAttribute("title")).toBe(LONG));

    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const menu = await screen.findByRole("menu", { name: "Workspaces" });
    // Focus starts on the current workspace.
    await waitFor(() => expect(document.activeElement?.textContent).toBe(LONG));

    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);

    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const again = await screen.findByRole("menu", { name: "Workspaces" });
    await waitFor(() => expect(document.activeElement?.textContent).toBe(LONG));
    fireEvent.keyDown(again, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("zeta");
    fireEvent.keyDown(again, { key: "ArrowDown" });
    // Wraps round to the top.
    expect(document.activeElement?.textContent).toBe("Alpha");
    fireEvent.keyDown(again, { key: "End" });
    expect(document.activeElement?.textContent).toBe("zeta");
    // Enter on a focused button is its click.
    fireEvent.click(document.activeElement!);
    await waitFor(() => expect(put).toHaveBeenCalledWith(1));
    await waitFor(() => expect(qc.getQueryData<MeDTO>(meQuery.queryKey)?.currentWorkspaceId).toBe(1));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("closes an open project when switching, and stays on any other page", async () => {
    vi.spyOn(endpoints, "switchWorkspace").mockResolvedValue({ currentWorkspaceId: 3 });
    const first = await show({ path: "/projects/9" });
    await waitFor(() => expect(first.trigger.getAttribute("title")).toBe(LONG));
    fireEvent.click(within(openMenu(first.trigger)).getByRole("menuitemradio", { name: "Alpha" }));
    await waitFor(() => expect(first.router.state.location.pathname).toBe("/"));
    cleanup();

    const second = await show({ path: "/board" });
    await waitFor(() => expect(second.trigger.getAttribute("title")).toBe(LONG));
    fireEvent.click(within(openMenu(second.trigger)).getByRole("menuitemradio", { name: "Alpha" }));
    await waitFor(() => expect(second.qc.getQueryData<MeDTO>(meQuery.queryKey)?.currentWorkspaceId).toBe(3));
    expect(second.router.state.location.pathname).toBe("/board");
  });

  it("hides the page, switches once it has faded, then replays the page transition", async () => {
    const switchWorkspace = vi.spyOn(endpoints, "switchWorkspace").mockResolvedValue({ currentWorkspaceId: 3 });
    const before = useUiStore.getState().workspaceSwitch;
    const { trigger } = await show({ path: "/" });
    await waitFor(() => expect(trigger.getAttribute("title")).toBe(LONG));
    fireEvent.click(within(openMenu(trigger)).getByRole("menuitemradio", { name: "Alpha" }));
    // The old page fades out before the switch is sent.
    expect(useUiStore.getState().workspaceSwitching).toBe(true);
    expect(switchWorkspace).not.toHaveBeenCalled();
    await waitFor(() => expect(switchWorkspace).toHaveBeenCalledWith(3));
    await waitFor(() => expect(useUiStore.getState().workspaceSwitch).toBe(before + 1));
    expect(useUiStore.getState().workspaceSwitching).toBe(false);
    await waitFor(() => expect(trigger.querySelector("[data-workspace-badge]")!.textContent).toBe("A"));
  });

  it("plays the same transition on the Personal Board and the other pages that aren't a workspace's", async () => {
    const switchWorkspace = vi.spyOn(endpoints, "switchWorkspace").mockResolvedValue({ currentWorkspaceId: 3 });
    const before = useUiStore.getState().workspaceSwitch;
    const { trigger } = await show({ path: "/board" });
    await waitFor(() => expect(trigger.getAttribute("title")).toBe(LONG));
    fireEvent.click(within(openMenu(trigger)).getByRole("menuitemradio", { name: "Alpha" }));
    expect(useUiStore.getState().workspaceSwitching).toBe(true);
    await waitFor(() => expect(switchWorkspace).toHaveBeenCalledWith(3));
    await waitFor(() => expect(useUiStore.getState().workspaceSwitch).toBe(before + 1));
  });

  it("shows the page again when the switch fails", async () => {
    vi.spyOn(endpoints, "switchWorkspace").mockRejectedValue(new Error("Nope"));
    const before = useUiStore.getState().workspaceSwitch;
    const { trigger } = await show({ path: "/" });
    await waitFor(() => expect(trigger.getAttribute("title")).toBe(LONG));
    fireEvent.click(within(openMenu(trigger)).getByRole("menuitemradio", { name: "Alpha" }));
    expect(useUiStore.getState().workspaceSwitching).toBe(true);
    await waitFor(() => expect(useUiStore.getState().workspaceSwitching).toBe(false));
    expect(useUiStore.getState().workspaceSwitch).toBe(before);
  });

  it("drops the old workspace's cached data on a switch but keeps the account and personal data", async () => {
    vi.spyOn(endpoints, "switchWorkspace").mockResolvedValue({ currentWorkspaceId: 3 });
    const { trigger, qc } = await show();
    await waitFor(() => expect(trigger.getAttribute("title")).toBe(LONG));
    qc.setQueryData(["backlog"], { tasks: ["old"] });
    qc.setQueryData(["tags", "personal"], [{ id: 1, name: "Mine", color: "#ef4444" }]);
    fireEvent.click(within(openMenu(trigger)).getByRole("menuitemradio", { name: "Alpha" }));
    await waitFor(() => expect(qc.getQueryData(["backlog"])).toBeUndefined());
    expect(qc.getQueryData(["tags", "personal"])).toBeDefined();
    expect(qc.getQueryData<MeDTO>(meQuery.queryKey)?.currentWorkspaceId).toBe(3);
  });

  it("tells someone in no workspace to ask an admin", async () => {
    const { trigger } = await show({ workspaces: [], current: null });
    await waitFor(() => expect(trigger.getAttribute("title")).toBe("No workspace"));
    const menu = openMenu(trigger);
    expect(within(menu).getByText(/aren't in any workspace/)).toBeTruthy();
  });
});
