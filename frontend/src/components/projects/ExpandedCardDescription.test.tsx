// @vitest-environment jsdom
/*
 * The expanded task card shows at most five lines of the description (four while
 * collapsed). Every card view renders the same TaskRow, so it is checked per view as in
 * TaskCardComment.test.tsx. jsdom has no layout, so the clamp is checked by its class.
 */
import type { MeDTO, TaskDTO } from "@powerscape/shared";
import { NOTIFICATION_SETTING_DEFAULTS } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
    description: "A paragraph of work to do.",
    status: "todo",
    priority: null,
    reminderAt: null,
    isPinned: false,
    isBacklog: false,
    dueStatus: null,
    completedAt: null,
    commentCount: 2,
    hasUnreadComments: false,
    latestComment: {
      id: 77,
      authorName: "Sam",
      text: "Blocked on !!Design\nso next steps need a call",
      createdAt: new Date(Date.now() - 3_600_000).toISOString(),
    },
    createdAt: "",
    updatedAt: "",
    ...over,
  };
}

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

const LONG = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join("\n");

/** The clamp box inside the card's description. */
const clampBox = () => document.querySelector("[data-task-description] > div")!;

describe("the expanded card's description", () => {
  for (const [view, over] of VIEWS) {
    it(`clamps a long description to five lines when expanded and four when collapsed in ${view}`, () => {
      showCard([task(1, { description: LONG })], over);
      expect(clampBox().className).toBe("line-clamp-4");

      fireEvent.click(screen.getByRole("button", { name: "Expand Task 1" }));
      expect(clampBox().className).toBe("line-clamp-5");
      fireEvent.click(screen.getByRole("button", { name: "Collapse Task 1" }));
      expect(clampBox().className).toBe("line-clamp-4");
    });

    it(`opens the task's sheet from the description, as from the title, in ${view}`, () => {
      const openTask = vi.fn();
      showCard([task(1, { description: "See https://example.com for the brief" })], { ...over, openTask });
      fireEvent.click(document.querySelector("[data-task-description]")!);
      // At the description, which the sheet scrolls to and highlights (?section=description).
      expect(openTask).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), "description");
      // The card neither expands nor collapses.
      expect(clampBox().className).toBe("line-clamp-4");

      fireEvent.click(screen.getByRole("button", { name: "Task 1" }));
      expect(openTask).toHaveBeenCalledTimes(2);
      expect(openTask.mock.calls[1]![0]).toBe(openTask.mock.calls[0]![0]);

      // A link inside the description keeps its own click.
      fireEvent.click(screen.getByRole("link"));
      expect(openTask).toHaveBeenCalledTimes(2);
    });
  }
});
