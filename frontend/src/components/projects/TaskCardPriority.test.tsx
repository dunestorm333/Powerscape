// @vitest-environment jsdom
/*
 * A task card's priority: the dropdown beside the status slider, and a priority chip from the
 * filter bar dropped on the card (sub-task rows turn it away).
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_FILTERS } from "../../lib/kanbanFilters";
import { meQuery } from "../../queries/useAuth";
import { tagKeys } from "../../queries/useTags";
import { CanvasContext, type CanvasApi, type DragItem } from "./canvasContext";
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

function show(parent: TaskDTO, subs: TaskDTO[] = [], over: Partial<CanvasApi> = {}) {
  const tasks = [parent, ...subs];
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
  const c = new Proxy(base, { get: (t, k: string) => (k in t ? t[k as keyof CanvasApi] : () => {}) }) as CanvasApi;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, me);
  qc.setQueryData(tagKeys.all, []);
  render(
    <QueryClientProvider client={qc}>
      <CanvasContext.Provider value={c}>
        <ul>
          <TaskRow task={parent} index={0} count={1} blocked={false} subtasks={new Map([[parent.id, subs]])} />
        </ul>
      </CanvasContext.Provider>
    </QueryClientProvider>,
  );
}

const card = (id = 1) => document.querySelector<HTMLElement>(`[data-task-section="${id}"]`)!;
const subRow = (id: number) => document.querySelector<HTMLElement>(`[data-subtask-row="${id}"]`)!;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the priority dropdown on a task card", () => {
  it("shows the level as a coloured flag and sets another from its menu", () => {
    const setPriority = vi.fn();
    show(task(1, { priority: "medium" }), [], { setPriority });
    const trigger = within(card()).getByRole("button", { name: "Priority of Task 1: Medium" });
    const flag = trigger.querySelector("[data-priority]") as HTMLElement;
    expect(flag.textContent).not.toContain("Medium");
    expect(flag.style.color).not.toBe("");
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "High" }));
    expect(setPriority).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), "high");
  });

  it("offers No priority, and shows a quiet flag when there is none", () => {
    const setPriority = vi.fn();
    show(task(1, { priority: "high" }), [], { setPriority });
    fireEvent.click(within(card()).getByRole("button", { name: "Priority of Task 1: High" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "No priority" }));
    expect(setPriority).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), null);
    cleanup();
    show(task(1));
    expect(within(card()).getByRole("button", { name: "Priority of Task 1: No priority" })).toBeTruthy();
  });

  it("is read-only for a viewer, and absent when there is no priority", () => {
    show(task(1, { priority: "low" }), [], { canEdit: false });
    expect(within(card()).queryByRole("button", { name: /Priority of/ })).toBeNull();
    expect(within(card()).getByRole("img", { name: "Priority of Task 1: Low" })).toBeTruthy();
    cleanup();
    show(task(1), [], { canEdit: false });
    expect(within(card()).queryByRole("img", { name: /Priority of/ })).toBeNull();
  });
});

describe("a priority chip dropped on a card", () => {
  const drag: DragItem = { kind: "assign", what: "priority", priority: "high" };

  it("gives the task that priority", () => {
    const setPriority = vi.fn();
    const assign = vi.fn();
    show(task(1), [], { drag, setPriority, assign });
    fireEvent.dragOver(card(), { dataTransfer: { dropEffect: "" } });
    fireEvent.drop(card(), { dataTransfer: { dropEffect: "" } });
    expect(setPriority).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), "high");
    expect(assign).not.toHaveBeenCalled();
  });

  it("is turned away by a sub-task row", () => {
    const setPriority = vi.fn();
    show(task(1), [task(2, { parentId: 1 })], { drag, setPriority });
    fireEvent.dragOver(subRow(2), { dataTransfer: { dropEffect: "" } });
    fireEvent.drop(subRow(2), { dataTransfer: { dropEffect: "" } });
    expect(setPriority).not.toHaveBeenCalled();
  });
});
