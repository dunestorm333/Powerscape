// @vitest-environment jsdom
/*
 * The newest-comment line on the expanded task card. Every card view (a project's
 * focus view, Personal Board, the backlog) renders the same TaskRow inside its CanvasContext, so the
 * card is rendered here with a stub canvas per view, as in UnreadDot.test.tsx.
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

describe("the newest comment on the expanded card", () => {
  for (const [view, over] of VIEWS) {
    it(`shows under the description, behind a divider, in ${view} — never while the card is collapsed`, () => {
      showCard([task(1)], over);
      // Collapsed: four clamped preview lines and no comment row.
      expect(screen.queryByRole("button", { name: /Latest comment by Sam/ })).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Expand Task 1" }));
      const line = screen.getByRole("button", { name: "Latest comment by Sam. Open Task 1 at this comment." });
      expect(line.textContent).toContain("Sam");
      expect(line.textContent).toContain("Blocked on !!Design");
      // A few lines show before the clamp, not just one.
      expect(line.querySelector(".line-clamp-3")?.textContent).toContain("next steps need a call");
      expect(line.querySelector("time")?.dateTime).not.toBe("");
      // It sits under the description directly: no divider between them.
      expect(line.parentElement?.className).not.toContain("border-t");
    });

    it(`opens the task's sheet at the comment in ${view}`, () => {
      const openTask = vi.fn();
      showCard([task(1)], { ...over, descriptionsOpen: true, openTask });
      fireEvent.click(screen.getByRole("button", { name: "Latest comment by Sam. Open Task 1 at this comment." }));
      expect(openTask).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 77);
    });
  }

  it("highlights only while moused over — no standing selection on the card", () => {
    showCard([task(1)], { descriptionsOpen: true });
    const classes = screen.getByRole("button", { name: /Latest comment by Sam/ }).className.split(" ");
    expect(classes).not.toContain("ring-2");
    expect(classes).not.toContain("bg-amber-500/15");
    expect(classes).toContain("hover:ring-2");
    expect(classes).toContain("hover:ring-amber-400/60");
    expect(classes).toContain("hover:bg-amber-500/15");
  });

  it("shows nothing when the thread has no active comment", () => {
    showCard([task(1, { latestComment: null, commentCount: 0 })], { descriptionsOpen: true });
    expect(screen.queryByRole("button", { name: /Latest comment by/ })).toBeNull();
  });

  it("shows on a card with no description too, once the board is expanded", () => {
    // A card without a description follows the board-wide control: collapsed shows nothing,
    // "Expand tasks" brings the comment line under where the description would have been.
    showCard([task(1, { description: "" })]);
    expect(screen.queryByRole("button", { name: /Latest comment by/ })).toBeNull();
    cleanup();
    showCard([task(1, { description: "" })], { descriptionsOpen: true });
    expect(screen.getByRole("button", { name: "Latest comment by Sam. Open Task 1 at this comment." })).toBeTruthy();
  });

  it("keeps the sub-task rows free of the line (it belongs to the card, not the row)", () => {
    const parent = task(1);
    const sub = task(2, { parentId: 1, title: "Sub", latestComment: null, commentCount: 0 });
    showCard([parent, sub], { descriptionsOpen: true });
    expect(screen.getAllByRole("button", { name: /Latest comment by/ })).toHaveLength(1);
  });
});
