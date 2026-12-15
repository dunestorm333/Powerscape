// @vitest-environment jsdom
/*
 * The unread-comments dot on task cards and sub-task rows, and the card menu's
 * Comment… entry. Every card view (a project's focus view, Personal Board, the backlog) renders the same
 * TaskRow inside its CanvasContext, so the card is rendered here with a stub canvas per view.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_FILTERS } from "../../lib/kanbanFilters";
import { meQuery } from "../../queries/useAuth";
import { tagKeys } from "../../queries/useTags";
import { useUiStore } from "../../stores/uiStore";
import { CanvasContext, type CanvasApi } from "./canvasContext";
import { TaskRow } from "./TaskRow";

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

function task(id: number, over: Partial<TaskDTO> = {}): TaskDTO {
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
    isBacklog: false,
    dueStatus: null,
    completedAt: null,
    commentCount: 0,
    hasUnreadComments: false,
    latestComment: null,
    createdAt: "",
    updatedAt: "",
    ...over,
  };
}

/** A canvas with the given fields; every other action is a no-op. */
function canvas(tasks: TaskDTO[], over: Partial<CanvasApi>): CanvasApi {
  const base: Partial<CanvasApi> = {
    canEdit: true,
    personal: false,
    backlog: false,
    projectColor: "#6366f1",
    layout: "columns",
    phases: [],
    tasks,
    dependencies: [],
    owners: [{ id: 1, name: "Me" }],
    ownerName: () => "Me",
    drag: null,
    drop: null,
    findTask: (id) => tasks.find((t) => t.id === id),
    collapsedSubtasks: new Set(),
    descriptionsOpen: false,
    selectedTaskId: null,
    filters: NO_FILTERS,
    ...over,
  };
  return new Proxy(base, { get: (t, k: string) => (k in t ? t[k as keyof CanvasApi] : () => {}) }) as CanvasApi;
}

function showCard(tasks: TaskDTO[], over: Partial<CanvasApi> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, me);
  qc.setQueryData(tagKeys.all, []);
  const c = canvas(tasks, over);
  const parent = tasks[0]!;
  const subtasks = new Map([[parent.id, tasks.filter((t) => t.parentId === parent.id)]]);
  render(
    <QueryClientProvider client={qc}>
      <CanvasContext.Provider value={c}>
        <ul>
          <TaskRow task={parent} index={0} count={1} blocked={false} subtasks={subtasks} />
        </ul>
      </CanvasContext.Provider>
    </QueryClientProvider>,
  );
  return c;
}

beforeEach(() => useUiStore.setState({ composeTaskId: null }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const VIEWS: [string, Partial<CanvasApi>][] = [
  ["a project's focus view", {}],
  ["Personal Board", { personal: true, projectColor: "#22c55e" }],
  ["the backlog", { backlog: true, projectColor: null }],
];

describe("unread dot", () => {
  for (const [view, over] of VIEWS) {
    it(`shows before the title of a card with unread comments in ${view}, labelled`, () => {
      showCard([task(1, { hasUnreadComments: true })], over);
      const dot = screen.getByRole("img", { name: "Unread comments" });
      expect(dot.getAttribute("title")).toBe("Unread comments");
      expect(dot.getAttribute("data-unread-dot")).toBe("red");
      // Just before the title.
      expect(dot.nextElementSibling?.textContent).toBe("Task 1");
    });
  }

  it("shows nothing on a card whose comments are read", () => {
    showCard([task(1, { commentCount: 3 })]);
    expect(screen.queryByRole("img", { name: "Unread comments" })).toBeNull();
  });

  it("marks a sub-task row with its own dot and doesn't roll it up to the parent", () => {
    showCard([task(1), task(2, { parentId: 1, title: "Sub", hasUnreadComments: true }), task(3, { parentId: 1, title: "Other" })]);
    const dots = screen.getAllByRole("img", { name: "Unread comments" });
    expect(dots).toHaveLength(1);
    const row = dots[0]!.closest("[data-subtask-row]")!;
    expect(row.getAttribute("data-subtask-row")).toBe("2");
    expect(within(row as HTMLElement).getByRole("button", { name: "Sub" })).toBeTruthy();
  });

  it("swaps to the theme's ink with a red ring on a red, rose or pink project colour or accent", () => {
    for (const color of ["#ef4444", "#f43f5e", "#ec4899"]) {
      for (const personal of [false, true]) {
        showCard([task(1, { hasUnreadComments: true }), task(2, { parentId: 1, hasUnreadComments: true })], { projectColor: color, personal });
        for (const dot of screen.getAllByRole("img", { name: "Unread comments" })) {
          expect(dot.getAttribute("data-unread-dot")).toBe("ink");
          expect(dot.className).toContain("bg-zinc-50");
          expect(dot.className).toContain("ring-red-500");
        }
        cleanup();
      }
    }
  });
});

describe("Comment… in the card menu", () => {
  for (const sub of [false, true]) {
    it(`opens the ${sub ? "sub-task" : "task"}'s sheet and asks for the composer to be focused`, () => {
      const openTask = vi.fn();
      const tasks = [task(1), task(2, { parentId: 1, title: "Sub" })];
      showCard(tasks, { openTask });
      fireEvent.click(screen.getByRole("button", { name: `Actions for ${sub ? "Sub" : "Task 1"}` }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Comment…" }));
      const target = tasks[sub ? 1 : 0]!;
      expect(openTask).toHaveBeenCalledWith(target);
      expect(useUiStore.getState().composeTaskId).toBe(target.id);
    });
  }
});

describe("the card's chain handle", () => {
  it("is offered on a board, but not on the backlog, which draws no chains", () => {
    showCard([task(1)]);
    expect(document.querySelector("[data-blocker-handle]")).toBeTruthy();
    cleanup();
    showCard([task(1, { isBacklog: true })], { backlog: true });
    expect(document.querySelector("[data-blocker-handle]")).toBeNull();
  });
});
