// @vitest-environment jsdom
/*
 * Home: the Needs you groups and their order, the Show all control, Team load only for those who
 * may see it, the Mine / Workspace toggle (remembered per person), and a task row opening the
 * task panel over the page.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type DashboardDTO, type DashboardScope, type DashboardTaskDTO, type MeDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { meQuery } from "../../queries/useAuth";
import { workspaceKeys } from "../../queries/useWorkspaces";
import { useUiStore } from "../../stores/uiStore";
import { DashboardPage } from "./DashboardPage";

const ME: MeDTO = {
  id: 7,
  email: "me@example.com",
  displayName: "Robin",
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

function task(id: number, patch: Partial<DashboardTaskDTO> = {}): DashboardTaskDTO {
  return {
    id,
    title: `Task ${id}`,
    status: "todo",
    priority: null,
    reminderAt: null,
    dueStatus: null,
    reason: "high_priority",
    isPinned: false,
    ownerId: 7,
    ownerName: "Robin",
    projectId: 9,
    projectName: "Apollo",
    phaseId: 3,
    phaseName: "Build",
    phaseLocked: false,
    blockedBy: null,
    tags: [],
    ...patch,
  };
}

function dashboard(scope: DashboardScope, patch: Partial<DashboardDTO> = {}): DashboardDTO {
  return {
    scope,
    now: "2026-12-14T09:30",
    tiles: { openTasks: 12, overdueTasks: 2, dueTodayTasks: 1, behindPhases: 1, overduePhases: 1, blockedOnTask: 3, blockedOnPhase: 0, unread: 4, unreadMentions: 1 },
    needsYou: [],
    needsYouTotal: 0,
    projects: [],
    upcoming: [],
    moved: [],
    teamLoad: null,
    ...patch,
  };
}

const store = new Map<string, string>();

async function show(byScope: Partial<Record<DashboardScope, DashboardDTO>>) {
  const fetchDashboard = vi.spyOn(endpoints, "dashboard").mockImplementation((scope) => Promise.resolve(byScope[scope] ?? dashboard(scope)));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, ME);
  qc.setQueryData(workspaceKeys.list(), [{ id: 1, name: "Default", myRole: "member" }]);
  const router = createRouter({
    routeTree: createRootRoute({ component: DashboardPage }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { name: "Home" });
  return fetchDashboard;
}

beforeEach(() => {
  vi.restoreAllMocks();
  store.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  act(() => useUiStore.setState({ pinnedFlyout: null }));
});

describe("Home", () => {
  it("shows the tiles and groups Needs you by reason, pinned first", async () => {
    await show({
      mine: dashboard("mine", {
        needsYou: [
          task(1, { reason: "in_review", status: "review" }),
          task(2, { reason: "overdue", dueStatus: "overdue" }),
          task(3, { reason: "overdue", dueStatus: "overdue", isPinned: true }),
          task(4, { reason: "due_today", dueStatus: "due_today", phaseLocked: true, blockedBy: [{ kind: "task", id: 8, title: "Get sign-off" }] }),
        ],
        needsYouTotal: 4,
      }),
    });
    await screen.findByText("Task 1");
    expect(screen.getByText("My open tasks")).toBeTruthy();
    expect(screen.getByText("2 overdue · 1 today")).toBeTruthy();
    expect(screen.getByText("1 mention")).toBeTruthy();

    const groups = [...document.querySelectorAll("[data-needs-you-group]")];
    expect(groups.map((g) => g.getAttribute("data-needs-you-group"))).toEqual(["overdue", "due_today", "in_review"]);
    expect(groups.map((g) => g.querySelector("h3")!.textContent)).toEqual(["Overdue", "Due today", "In review"]);
    const overdue = [...groups[0]!.querySelectorAll("[data-needs-you-task]")].map((r) => r.getAttribute("data-needs-you-task"));
    expect(overdue).toEqual(["3", "2"]);

    const blocked = within(groups[1] as HTMLElement);
    expect(blocked.getByText("waits on Get sign-off")).toBeTruthy();
    expect(blocked.getByRole("img", { name: "Phase locked" })).toBeTruthy();
  });

  it("cuts a long list to its first rows behind Show all", async () => {
    const many = Array.from({ length: 12 }, (_, i) => task(i + 1));
    await show({ mine: dashboard("mine", { needsYou: many, needsYouTotal: 30 }) });
    await screen.findByText("Task 1");
    expect(document.querySelectorAll("[data-needs-you-task]").length).toBe(8);
    fireEvent.click(screen.getByRole("button", { name: "+22 more · Show all" }));
    expect(document.querySelectorAll("[data-needs-you-task]").length).toBe(12);
    expect(screen.getByText("and 18 more not listed here")).toBeTruthy();
  });

  it("names a blocker the viewer can't see generically", async () => {
    await show({ mine: dashboard("mine", { needsYou: [task(6, { blockedBy: [{ kind: "task", id: 99, title: "" }] })], needsYouTotal: 1 }) });
    expect(await screen.findByText("waits on a task in another project")).toBeTruthy();
  });

  it("indents the projects a delay shifted, leaving out the delayed project itself", async () => {
    await show({
      mine: dashboard("mine", {
        moved: [
          {
            kind: "project_delayed",
            at: "2026-12-13T10:00:00.000Z",
            text: "Apollo slipped 3 working days",
            projectId: 9,
            phaseId: null,
            shifted: [
              { projectId: 9, projectName: "Apollo", days: 3 },
              { projectId: 10, projectName: "Gemini", days: 2 },
            ],
          },
        ],
      }),
    });
    await screen.findByText("Apollo slipped 3 working days");
    const shifted = [...document.querySelectorAll("[data-shifted-project]")].map((b) => b.getAttribute("data-shifted-project"));
    expect(shifted).toEqual(["10"]);
    expect(screen.getByText("+2 working days")).toBeTruthy();
  });

  it("says when nothing needs the viewer", async () => {
    await show({});
    expect(await screen.findByText("Nothing needs you right now.")).toBeTruthy();
  });

  it("shows Team load only when the server sends it", async () => {
    await show({ mine: dashboard("mine") });
    await screen.findByText("My open tasks");
    expect(screen.queryByRole("heading", { name: "Team load" })).toBeNull();
    cleanup();

    await show({
      mine: dashboard("mine", { teamLoad: { averageOpen: 3, people: [{ userId: 2, displayName: "Sam", openTasks: 5, overdueTasks: 1 }] } }),
    });
    expect(await screen.findByRole("heading", { name: "Team load" })).toBeTruthy();
    expect(screen.getByText("Sam")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Team →" }).getAttribute("href")).toBe("/team");
  });

  it("switches between Mine and Workspace and remembers the choice per person", async () => {
    const fetchDashboard = await show({
      mine: dashboard("mine"),
      workspace: dashboard("workspace", { tiles: { ...dashboard("mine").tiles, openTasks: 40 } }),
    });
    await screen.findByText("My open tasks");
    const mine = screen.getByRole("radio", { name: "Mine" });
    expect(mine.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByRole("radio", { name: "Workspace" }));
    expect(await screen.findByText("Open tasks")).toBeTruthy();
    expect(screen.getByText("40")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Workspace" }).getAttribute("aria-checked")).toBe("true");
    expect(fetchDashboard).toHaveBeenCalledWith("workspace");
    expect(store.get("powerscape-dashboard-scope:7")).toBe("workspace");
    cleanup();
    fetchDashboard.mockClear();

    // Opening Home again starts on the remembered scope.
    const again = await show({ workspace: dashboard("workspace") });
    await screen.findByText("Open tasks");
    expect(again).toHaveBeenCalledWith("workspace");
    expect(again).not.toHaveBeenCalledWith("mine");
  });

  it("opens a task in the panel over the page, like a pinned task", async () => {
    await show({ mine: dashboard("mine", { needsYou: [task(5)], needsYouTotal: 1 }) });
    fireEvent.click(await screen.findByText("Task 5"));
    await waitFor(() => expect(useUiStore.getState().pinnedFlyout).toEqual({ id: 5, projectId: 9, isBacklog: false, isPersonal: false }));
  });
});
