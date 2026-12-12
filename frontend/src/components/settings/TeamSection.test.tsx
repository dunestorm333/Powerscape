// @vitest-environment jsdom
/*
 * Settings for the Global Admin: Team lists each user's workspaces and roles and marks the Global
 * Admin, has no system role picker, deletes a deactivated account for good after a confirmation,
 * and hands the role over with "Transfer Global Admin…" after
 * the password, which closes Settings; Workspaces creates, renames and deletes workspaces; General
 * edits the current workspace's time zone; the invite form picks workspaces with roles.
 */
import type { MeDTO, TeamUserDTO } from "@powerscape/shared";
import { NOTIFICATION_SETTING_DEFAULTS } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { appConfigQuery } from "../../queries/useAppConfig";
import { meQuery } from "../../queries/useAuth";
import { SettingsPage } from "./SettingsPage";

const me: MeDTO = {
  id: 1,
  email: "admin@example.com",
  displayName: "Ada Admin",
  systemRole: "global_admin",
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
  mailConfigured: false,
  experimentalFeatures: false,
};

const teamUser = (id: number, displayName: string, workspaces: TeamUserDTO["workspaces"], systemRole: TeamUserDTO["systemRole"] = "member"): TeamUserDTO => ({
  id,
  email: `${displayName.toLowerCase().replace(/ /g, ".")}@example.com`,
  displayName,
  systemRole,
  isActive: true,
  avatarUrl: null,
  themePreference: "system",
  accentColor: "#6366f1",
  hasPassword: true,
  currentWorkspaceId: workspaces[0]?.id ?? null,
  workspaces,
});

const TEAM: TeamUserDTO[] = [
  teamUser(1, "Ada Admin", [], "global_admin"),
  teamUser(2, "Bo Builder", [
    { id: 1, name: "Default", role: "admin" },
    { id: 2, name: "Research", role: "member" },
  ]),
];

beforeEach(() => {
  vi.spyOn(endpoints, "workspaceSettings").mockResolvedValue({ workingWeekends: false, timeZone: "Europe/Berlin", teamBoardColor: "#6366f1", emailNotifications: true });
  vi.spyOn(endpoints, "notificationTemplate").mockResolvedValue({ settings: { ...NOTIFICATION_SETTING_DEFAULTS }, customised: {} });
  vi.spyOn(endpoints, "invitations").mockResolvedValue([]);
  vi.spyOn(endpoints, "backups").mockResolvedValue({ enabled: false, backups: [], lastRun: null } as never);
  vi.spyOn(endpoints, "projects").mockResolvedValue({ projects: [] } as never);
  vi.spyOn(endpoints, "team").mockResolvedValue(TEAM);
  vi.spyOn(endpoints, "workspaces").mockResolvedValue({
    workspaces: [
      { id: 2, name: "Research", myRole: null },
      { id: 1, name: "Default", myRole: "admin" },
    ],
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function show(who: MeDTO = me, ready: "People" | "General" | "Personal Board tags" | null = "People") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, who);
  qc.setQueryData(appConfigQuery.queryKey, { env: "development", mailEnabled: false, branding: { appName: null, logoUrl: null, logoLightUrl: null } });
  const root = createRootRoute({ component: Outlet });
  const settings = createRoute({ getParentRoute: () => root, path: "/settings", component: SettingsPage });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => <p>Roadmap home</p> });
  const router = createRouter({ routeTree: root.addChildren([settings, home]), history: createMemoryHistory({ initialEntries: ["/settings"] }) });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  if (ready) await screen.findByRole("heading", { name: ready });
  return { qc, router };
}

describe("Settings > Team", () => {
  it("shows each user's workspaces and roles, marks the Global Admin, and has no role picker", async () => {
    await show();
    const people = screen.getByRole("region", { name: "People" });
    const bo = await within(people).findByText("Bo Builder");
    const row = bo.closest("li")!;
    expect(within(row).getByText("Default · Admin")).toBeTruthy();
    expect(within(row).getByText("Research")).toBeTruthy();
    const adaRow = within(people).getByText("Ada Admin").closest("li")!;
    expect(within(adaRow).getByText("Global Admin")).toBeTruthy();
    expect(within(people).queryByRole("combobox")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Workspace Admin/);
  });

  it("transfers Global Admin after the password, then closes Settings", async () => {
    const transfer = vi.spyOn(endpoints, "transferGlobalAdmin").mockResolvedValue(TEAM[1]!);
    vi.spyOn(endpoints, "me").mockResolvedValue({ ...me, systemRole: "member" });
    const { router } = await show();
    fireEvent.click(await screen.findByRole("button", { name: "Transfer Global Admin to Bo Builder" }));
    const dialog = await screen.findByRole("dialog", { name: "Transfer Global Admin" });
    expect(dialog.textContent).toContain("Make Bo Builder the Global Admin?");
    const confirm = within(dialog).getByRole("button", { name: "Transfer Global Admin" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Your password"), { target: { value: "hunter2hunter2" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(transfer).toHaveBeenCalledWith({ targetUserId: 2, password: "hunter2hunter2" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });

  it("offers a permanent delete only for a deactivated account, after a confirmation", async () => {
    vi.spyOn(endpoints, "team").mockResolvedValue([...TEAM, { ...teamUser(3, "Cy Gone", []), isActive: false }]);
    const remove = vi.spyOn(endpoints, "deleteUser").mockResolvedValue(undefined);
    await show();
    fireEvent.click(await screen.findByRole("button", { name: "Delete Cy Gone permanently" }));
    expect(screen.queryByRole("button", { name: "Delete Bo Builder permanently" })).toBeNull();
    const dialog = await screen.findByRole("dialog", { name: "Delete user permanently?" });
    expect(dialog.textContent).toContain("can't be undone");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete permanently" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(3));
  });
});

describe("Settings > Workspaces", () => {
  it("lists every workspace alphabetically, renames and creates", async () => {
    const rename = vi.spyOn(endpoints, "renameWorkspace").mockResolvedValue({ id: 2, name: "Lab", myRole: null });
    const create = vi.spyOn(endpoints, "createWorkspace").mockResolvedValue({ id: 3, name: "Ops", myRole: "admin" });
    await show();
    const section = screen.getByRole("region", { name: "Workspaces" });
    await waitFor(() => expect(within(section).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["DefaultCurrent", "Research"]));

    fireEvent.click(within(section).getByRole("button", { name: "Rename Research" }));
    const input = within(section).getByLabelText("Name of Research");
    fireEvent.change(input, { target: { value: "Lab" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(rename).toHaveBeenCalledWith(2, "Lab"));

    fireEvent.change(within(section).getByLabelText("New workspace"), { target: { value: "Ops" } });
    fireEvent.click(within(section).getByRole("button", { name: "Create workspace" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith("Ops"));
  });

  it("deletes a workspace after a confirmation", async () => {
    const remove = vi.spyOn(endpoints, "deleteWorkspace").mockResolvedValue(undefined);
    await show();
    const section = screen.getByRole("region", { name: "Workspaces" });
    fireEvent.click(await within(section).findByRole("button", { name: "Delete Research" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete workspace?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete workspace" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(2));
  });
});

describe("Settings tabs", () => {
  it("opens on Global, with the app-wide sections and not the workspace's", async () => {
    await show();
    const global = await screen.findByRole("tab", { name: "Global" });
    expect(global.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "Workspace" }).getAttribute("aria-selected")).toBe("false");
    expect(await screen.findByRole("heading", { name: "Workspaces" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "General" })).toBeNull();
    expect(screen.queryByLabelText("Time zone")).toBeNull();
  });

  it("shows only the current workspace's settings on Workspace, kept in the URL; arrows switch tabs", async () => {
    const { router } = await show();
    fireEvent.click(await screen.findByRole("tab", { name: "Workspace" }));
    expect(await screen.findByRole("heading", { name: "General" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Workspaces" })).toBeNull();
    expect((router.state.location.search as { tab?: string }).tab).toBe("workspace");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Workspace" }), { key: "ArrowLeft" });
    await waitFor(() => expect(screen.getByRole("tab", { name: "Global" }).getAttribute("aria-selected")).toBe("true"));
    expect((router.state.location.search as { tab?: string }).tab).toBeUndefined();
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Global" }));
  });
});

describe("Settings for a workspace admin", () => {
  const workspaceAdmin: MeDTO = { ...me, id: 2, systemRole: "member", currentWorkspaceId: 1 };

  it("shows the current workspace's settings and the Tags tab, and lets them change them", async () => {
    const update = vi.spyOn(endpoints, "updateWorkspaceSettings").mockResolvedValue({ workingWeekends: true, timeZone: "Europe/Berlin", teamBoardColor: "#6366f1", emailNotifications: true });
    await show(workspaceAdmin, "General");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Workspace", "Tags"]);
    expect(screen.queryByRole("heading", { name: "People" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Workspaces" })).toBeNull();
    const weekends = screen.getByRole("switch", { name: "Working weekends" }) as HTMLButtonElement;
    await waitFor(() => expect(weekends.disabled).toBe(false));
    fireEvent.click(weekends);
    await waitFor(() => expect(update).toHaveBeenCalledWith({ workingWeekends: true }));
  });

  it("shows a plain member of the current workspace only the tags, with no tabs", async () => {
    vi.spyOn(endpoints, "tags").mockResolvedValue([]);
    vi.spyOn(endpoints, "personalTags").mockResolvedValue([]);
    vi.spyOn(endpoints, "projectTags").mockResolvedValue([]);
    const member: MeDTO = { ...me, id: 3, systemRole: "member", currentWorkspaceId: 2 };
    const { router } = await show(member, "Personal Board tags");
    expect(router.state.location.pathname).toBe("/settings");
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("heading", { name: "General" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "People" })).toBeNull();
  });
});

describe("Settings > General", () => {
  it("edits the current workspace's time zone", async () => {
    const update = vi.spyOn(endpoints, "updateWorkspaceSettings").mockResolvedValue({ workingWeekends: false, timeZone: "UTC", teamBoardColor: "#6366f1", emailNotifications: true });
    await show();
    fireEvent.click(await screen.findByRole("tab", { name: "Workspace" }));
    const zone = (await screen.findByLabelText("Time zone")) as HTMLSelectElement;
    await waitFor(() => expect(zone.value).toBe("Europe/Berlin"));
    fireEvent.change(zone, { target: { value: "UTC" } });
    await waitFor(() => expect(update).toHaveBeenCalledWith({ timeZone: "UTC" }));
  });
});

describe("Settings > Invite people", () => {
  it("invites into the picked workspaces, each with its role", async () => {
    const invite = vi.spyOn(endpoints, "createInvitation").mockResolvedValue({ appliedDirectly: true });
    await show();
    const form = screen.getByRole("form", { name: "Invite by email" });
    fireEvent.change(within(form).getByLabelText("Email"), { target: { value: "cy@example.com" } });
    fireEvent.click(await within(form).findByRole("checkbox", { name: "Research" }));
    // There is one Global Admin: the form offers only workspace roles.
    const roles = within(form).getByLabelText("Role in Research") as HTMLSelectElement;
    expect(Array.from(roles.options).map((o) => o.textContent)).toEqual(["Member", "Admin"]);
    expect(form.textContent).not.toMatch(/Global Admin/);
    fireEvent.change(roles, { target: { value: "admin" } });
    fireEvent.click(within(form).getByRole("checkbox", { name: "Default" }));
    fireEvent.submit(form);
    await waitFor(() =>
      expect(invite).toHaveBeenCalledWith({
        email: "cy@example.com",
        workspaces: [
          { workspaceId: 2, role: "admin" },
          { workspaceId: 1, role: "member" },
        ],
      }),
    );
    expect(await screen.findByText(/so they were added straight away/)).toBeTruthy();
  });
});
