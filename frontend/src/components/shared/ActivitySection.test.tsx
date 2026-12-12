// @vitest-environment jsdom
/*
 * The activity section is collapsed by default on the task sheet and open on a
 * project's Details tab, remembers its state for the session (for every task, not per task),
 * shows undone entries struck through, pages with "Show older", and Include tasks adds task
 * entries to the project log. The API is the real `endpoints` object with its calls spied.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type ActivityEntryDTO, type ActivityPageDTO, type MeDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { meQuery } from "../../queries/useAuth";
import { ACTIVITY_DEFAULTS, useUiStore } from "../../stores/uiStore";
import { ProjectActivity, TaskActivity } from "./ActivitySection";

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

const sam = { id: 2, name: "Sam", avatarUrl: null, accentColor: "#22c55e" };

function entry(id: string, over: Partial<ActivityEntryDTO> = {}): ActivityEntryDTO {
  return {
    id,
    batchId: id,
    createdAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
    actor: sam,
    subject: { type: "task", id: 10, name: "Build" },
    changes: [{ type: "status", from: "todo", to: "review" }],
    cause: null,
    undone: null,
    viaKey: null,
    ...over,
  };
}

async function show(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, me);
  const router = createRouter({
    routeTree: createRootRoute({ component: () => ui }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const view = render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("button", { name: /Activity/ });
  return view;
}

beforeEach(() => {
  useUiStore.setState({ activityPrefs: { ...ACTIVITY_DEFAULTS, userId: null } });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("task activity", () => {
  beforeEach(() => {
    vi.spyOn(endpoints, "taskActivity").mockImplementation(async (_id, { before } = {}): Promise<ActivityPageDTO> =>
      before
        ? { entries: [entry("c", { changes: [{ type: "title_edited" }] })], total: 3, nextCursor: null }
        : {
            entries: [
              entry("a"),
              entry("b", {
                changes: [{ type: "pinned", pinned: true }],
                undone: { by: { id: 3, name: "Alex", avatarUrl: null, accentColor: null }, at: new Date().toISOString() },
              }),
            ],
            total: 3,
            nextCursor: "b",
          },
    );
  });

  it("is collapsed by default, with the count and latest change in its header", async () => {
    await show(<TaskActivity taskId={10} />);
    const toggle = await screen.findByRole("button", { name: /3 · Sam moved it to Review 2 h ago/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Show older")).toBeNull();
  });

  it("opens to the entries, marks undone ones and loads older pages", async () => {
    await show(<TaskActivity taskId={10} />);
    fireEvent.click(await screen.findByRole("button", { name: /Activity/ }));
    const list = await screen.findByRole("list");
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toContain("Sam moved it to Review");
    expect(items[1]!.textContent).toContain("Sam pinned it");
    expect(items[1]!.textContent).toContain("undone by Alex just now");
    expect(items[1]!.querySelector(".line-through")).not.toBeNull();
    // The exact time is on hover.
    expect(items[0]!.querySelector("time")?.getAttribute("title")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    expect(await screen.findByText(/edited the title/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("remembers being opened for every task this session", async () => {
    const view = await show(<TaskActivity taskId={10} />);
    fireEvent.click(await screen.findByRole("button", { name: /Activity/ }));
    view.unmount();
    await show(<TaskActivity taskId={11} />);
    expect((await screen.findByRole("button", { name: /Activity/ })).getAttribute("aria-expanded")).toBe("true");
  });
});

describe("changes made through MCP", () => {
  it("carry an MCP badge with the key in its tooltip instead of via text", async () => {
    vi.spyOn(endpoints, "taskActivity").mockResolvedValue({
      entries: [entry("m", { viaKey: "Claude desktop" }), entry("a")],
      total: 2,
      nextCursor: null,
    });
    await show(<TaskActivity taskId={10} />);
    fireEvent.click(await screen.findByRole("button", { name: /Activity/ }));
    const [mcp, app] = within(await screen.findByRole("list")).getAllByRole("listitem");
    expect(mcp!.textContent).toContain("Sam moved it to Review");
    expect(mcp!.textContent).not.toContain("via");
    const badge = within(mcp!).getByText("MCP");
    expect(badge.getAttribute("tabindex")).toBe("0");
    const tip = document.getElementById(badge.getAttribute("aria-describedby")!);
    expect(tip?.getAttribute("role")).toBe("tooltip");
    expect(tip?.textContent).toBe("Made through MCP with the key \u201cClaude desktop\u201d");
    expect(within(app!).queryByText("MCP")).toBeNull();
  });
});

describe("project activity", () => {
  it("is open by default and Include tasks adds task entries", async () => {
    const spy = vi.spyOn(endpoints, "projectActivity").mockImplementation(async (_id, { includeTasks } = {}) => ({
      entries: includeTasks
        ? [entry("t"), entry("p", { subject: { type: "project", id: 5, name: "Website" }, changes: [{ type: "project_created" }] })]
        : [entry("p", { subject: { type: "project", id: 5, name: "Website" }, changes: [{ type: "project_created" }] })],
      total: includeTasks ? 2 : 1,
      nextCursor: null,
    }));
    await show(<ProjectActivity projectId={5} />);
    expect((await screen.findByRole("button", { name: /Activity/ })).getAttribute("aria-expanded")).toBe("true");
    expect((await screen.findByRole("list")).textContent).toContain("Sam created the project");
    expect(screen.queryByRole("link", { name: "Build" })).toBeNull();

    fireEvent.click(screen.getByRole("switch", { name: "Include tasks" }));
    const link = await screen.findByRole("link", { name: "Build" });
    expect(link.getAttribute("href")).toBe("/projects/5/tasks/10");
    expect(spy).toHaveBeenLastCalledWith(5, { before: undefined, includeTasks: true });
  });
});
