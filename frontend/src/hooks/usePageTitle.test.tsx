// @vitest-environment jsdom
/*
 * The browser tab's title: the route and the open task sheet, most specific first, ending with the
 * current workspace's name (the app's name until it loads, and on the sign-in pages).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appConfigQuery } from "../queries/useAppConfig";
import { backlogKey } from "../queries/useBacklog";
import { personalProjectKey } from "../queries/usePersonalBoard";
import { phaseKeys } from "../queries/usePhases";
import { projectKeys } from "../queries/useProjects";
import { meQuery } from "../queries/useAuth";
import { workspaceKeys } from "../queries/useWorkspaces";
import { usePageTitle } from "./usePageTitle";

vi.mock("../api/endpoints", () => ({
  endpoints: {
    projects: () => new Promise(() => {}),
    personalProject: () => new Promise(() => {}),
    backlog: () => new Promise(() => {}),
    phases: () => new Promise(() => {}),
    me: () => new Promise(() => {}),
    workspaces: () => new Promise(() => {}),
    appConfig: () => new Promise(() => {}),
  },
}));

const task = (id: number, title: string, parentId: number | null = null) => ({ id, title, parentId });

let qc: QueryClient;

function seed() {
  qc.setQueryData(projectKeys.list(), { projects: [{ id: 5, name: "Project Y" }] });
  qc.setQueryData(phaseKeys.list(5), { tasks: [task(9, "Task X"), task(10, "Sub-task", 9)] });
  qc.setQueryData(personalProjectKey, { project: { id: 77 } });
  qc.setQueryData(phaseKeys.list(77), { tasks: [task(20, "Task Z")] });
  qc.setQueryData(backlogKey, { tasks: [task(30, "Backlog task")] });
}

async function open(url: string) {
  const history = createMemoryHistory({ initialEntries: [url] });
  const router = createRouter({
    routeTree: createRootRoute({
      component: function Root() {
        usePageTitle();
        return null;
      },
    }),
    history,
  });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await act(async () => {
    await router.load();
  });
  return { router, history };
}

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  document.title = "Powerscape";
});
afterEach(cleanup);

describe("the page title", () => {
  it.each([
    ["/", "Roadmap – Powerscape"],
    ["/board", "Personal Board – Powerscape"],
    ["/backlog", "Backlog – Powerscape"],
    ["/team", "Team – Powerscape"],
    ["/archived", "Archived – Powerscape"],
    ["/settings", "Settings – Powerscape"],
    ["/profile", "Profile – Powerscape"],
  ])("%s is %s", async (url, title) => {
    await open(url);
    expect(document.title).toBe(title);
  });

  it.each([
    ["/login", "Sign in – Powerscape"],
    ["/forgot-password", "Forgot password – Powerscape"],
    ["/reset/abc", "Reset password – Powerscape"],
    ["/invite/abc", "Accept invitation – Powerscape"],
    ["/confirm-email/abc", "Confirm email – Powerscape"],
  ])("%s is %s", async (url, title) => {
    await open(url);
    expect(document.title).toBe(title);
  });

  it("uses the custom app name in place of Powerscape", async () => {
    qc.setQueryData(appConfigQuery.queryKey, {
      env: "production",
      mailEnabled: false,
      branding: { appName: "Acme Plans", logoUrl: null, logoLightUrl: null },
    });
    await open("/login");
    expect(document.title).toBe("Sign in – Acme Plans");
    cleanup();
    await open("/backlog");
    expect(document.title).toBe("Backlog – Acme Plans");
  });

  it("ends with the current workspace's name in place of Powerscape, following a switch", async () => {
    seed();
    qc.setQueryData(meQuery.queryKey, { id: 1, currentWorkspaceId: 2 } as never);
    qc.setQueryData(workspaceKeys.list(), [
      { id: 1, name: "Default" },
      { id: 2, name: "My Project" },
    ] as never);
    await open("/projects/5/tasks/9");
    expect(document.title).toBe("Task X < Project Y – My Project");
    act(() => {
      qc.setQueryData(meQuery.queryKey, { id: 1, currentWorkspaceId: 1 } as never);
    });
    await waitFor(() => expect(document.title).toBe("Task X < Project Y – Default"));
    cleanup();
    await open("/board");
    expect(document.title).toBe("Personal Board – Default");
    cleanup();
    await open("/login");
    expect(document.title).toBe("Sign in – Powerscape");
  });

  it("names the project in its focus view", async () => {
    seed();
    await open("/projects/5");
    expect(document.title).toBe("Project Y < Roadmap – Powerscape");
  });

  it("names a task opened from a project, Personal Board and the backlog", async () => {
    seed();
    await open("/projects/5/tasks/9");
    expect(document.title).toBe("Task X < Project Y – Powerscape");
    cleanup();
    await open("/board?task=20");
    expect(document.title).toBe("Task Z < Personal Board – Powerscape");
    cleanup();
    await open("/backlog?task=30");
    expect(document.title).toBe("Backlog task < Backlog – Powerscape");
  });

  it("chains a sub-task to its parent task", async () => {
    seed();
    await open("/projects/5/tasks/10");
    expect(document.title).toBe("Sub-task < Task X < Project Y – Powerscape");
  });

  it("follows renames and the sheet closing", async () => {
    seed();
    const { router } = await open("/projects/5/tasks/9");
    act(() => {
      qc.setQueryData(phaseKeys.list(5), { tasks: [task(9, "Renamed task")] });
    });
    await waitFor(() => expect(document.title).toBe("Renamed task < Project Y – Powerscape"));
    act(() => {
      qc.setQueryData(projectKeys.list(), { projects: [{ id: 5, name: "Renamed project" }] });
    });
    await waitFor(() => expect(document.title).toBe("Renamed task < Renamed project – Powerscape"));
    await act(async () => {
      await router.navigate({ to: "/projects/$projectId", params: { projectId: "5" } } as never);
    });
    expect(document.title).toBe("Renamed project < Roadmap – Powerscape");
  });

  it("shows no id or name while loading", async () => {
    await open("/projects/5/tasks/9");
    expect(document.title).toBe("Roadmap – Powerscape");
    cleanup();
    await open("/board?task=20");
    expect(document.title).toBe("Personal Board – Powerscape");
    cleanup();
    await open("/backlog?task=30");
    expect(document.title).toBe("Backlog – Powerscape");
  });

  it("falls back to the view for a missing or inaccessible project or task", async () => {
    seed();
    await open("/projects/6/tasks/9");
    expect(document.title).toBe("Roadmap – Powerscape");
    cleanup();
    await open("/projects/5/tasks/99");
    expect(document.title).toBe("Project Y < Roadmap – Powerscape");
    cleanup();
    await open("/backlog?task=99");
    expect(document.title).toBe("Backlog – Powerscape");
  });
});
