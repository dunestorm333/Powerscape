// @vitest-environment jsdom
/*
 * The backlog's new-task form: it opens in the grid cell the new card will take (the last one,
 * since new backlog tasks join the end), not above the grid, for the + button and the n shortcut.
 * The API is the real `endpoints` object with each call spied.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type BacklogDTO, type MeDTO, type PhaseDTO, type TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { useUiStore } from "../../stores/uiStore";
import { BacklogPage } from "./BacklogPage";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => ({}),
  useSearch: () => ({}),
  useNavigate: () => () => Promise.resolve(),
}));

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
  mailConfigured: false,
  experimentalFeatures: false,
};

const phase = {
  id: 1,
  projectId: 1,
  name: "Backlog",
  description: "",
  orderIndex: 0,
  startDate: null,
  endDate: null,
  unblockedAt: null,
  progress: { done: 0, total: 0, percent: null },
  isBlocked: false,
  waitingOn: [],
  waitingOnIds: [],
  waitingOnIndirectIds: [],
  escalation: "on_track",
  createdAt: "",
  updatedAt: "",
} as PhaseDTO;

function task(id: number): TaskDTO {
  return {
    id,
    projectId: 1,
    workspaceId: 1,
    phaseId: 1,
    parentId: null,
    linkRootId: null,
    linkedIds: [],
    blockedBy: [],
    blockedByPhases: [],
    blocking: [],
    orderIndex: id,
    ownerId: 1,
    tagIds: [],
    keptTagIds: [],
    title: `Task ${id}`,
    description: "",
    status: "todo",
    priority: null,
    reminderAt: null,
    isPinned: false,
    isBacklog: true,
    dueStatus: null,
    completedAt: null,
    commentCount: 0,
    hasUnreadComments: false,
    latestComment: null,
    createdAt: "",
    updatedAt: "",
  };
}

function show(tasks: TaskDTO[]) {
  // Anything the page asks for that a test doesn't set up just never answers.
  const all = endpoints as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const key of Object.keys(all)) {
    if (typeof all[key] === "function") vi.spyOn(all, key).mockImplementation(() => new Promise(() => {}));
  }
  const backlog: BacklogDTO = { projectId: 1, phase, tasks };
  vi.spyOn(endpoints, "backlog").mockResolvedValue(backlog);
  vi.spyOn(endpoints, "users").mockResolvedValue([me]);
  vi.spyOn(endpoints, "viewFilters").mockResolvedValue({});
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(["me"], me);
  render(
    <QueryClientProvider client={qc}>
      <BacklogPage />
    </QueryClientProvider>,
  );
}

const form = () => screen.queryByRole("form", { name: "New backlog task" });
const addButton = () => screen.getByRole("button", { name: "Add task to the backlog" });

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useUiStore.getState().requestNewTask(null);
});

describe("adding a backlog task", () => {
  it("opens the form in the grid's last cell, where the new card will appear", async () => {
    show([task(1), task(2)]);
    await screen.findByText("Task 2");
    fireEvent.click(addButton());
    const list = screen.getByRole("list", { name: "Backlog tasks" });
    expect(list.lastElementChild!.contains(form())).toBe(true);
    expect(list.querySelectorAll(":scope > [data-task-row]")).toHaveLength(2);
    expect(document.activeElement).toBe(screen.getByLabelText("Task title"));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();

    fireEvent.keyDown(screen.getByLabelText("Task title"), { key: "Escape" });
    await waitFor(() => expect(form()).toBeNull());
    expect(document.activeElement).toBe(addButton());
  });

  it("takes the empty backlog's place as its first cell", async () => {
    show([]);
    await screen.findByText(/The backlog is empty/);
    fireEvent.click(addButton());
    expect(screen.queryByText(/The backlog is empty/)).toBeNull();
    expect(screen.getByRole("list", { name: "Backlog tasks" }).contains(form())).toBe(true);
  });

  it("opens in the same cell for the n shortcut", async () => {
    show([task(1)]);
    await screen.findByText("Task 1");
    act(() => useUiStore.getState().requestNewTask({ target: "backlog", atStart: false }));
    await waitFor(() => expect(form()).not.toBeNull());
    expect(screen.getByRole("list", { name: "Backlog tasks" }).lastElementChild!.contains(form())).toBe(true);
  });
});
