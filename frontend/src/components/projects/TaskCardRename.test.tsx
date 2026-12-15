// @vitest-environment jsdom
/*
 * Renaming a task in place from its right-click menu: the card's (or sub-task row's) title turns
 * into a text field, as a phase's name does. Enter or clicking away saves, Esc puts it back, and a
 * blank title is refused.
 */
import { NOTIFICATION_SETTING_DEFAULTS, TASK_TITLE_MAX, type MeDTO, type TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_FILTERS } from "../../lib/kanbanFilters";
import { meQuery } from "../../queries/useAuth";
import { tagKeys } from "../../queries/useTags";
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

/** Right-clicks the element and chooses Rename from the menu that opens. */
function rename(el: HTMLElement) {
  fireEvent.contextMenu(el, { clientX: 10, clientY: 10 });
  fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
}

describe("renaming a task card from its right-click menu", () => {
  it("turns the title into a focused field with the whole title selected", () => {
    show(task(1, { title: "Write the brief" }));
    rename(card());
    const field = within(card()).getByRole<HTMLInputElement>("textbox", { name: "Task title" });
    expect(field.value).toBe("Write the brief");
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, "Write the brief".length]);
    expect(field.maxLength).toBe(TASK_TITLE_MAX);
    // The title button is gone while renaming, and the card can't be dragged meanwhile.
    expect(within(card()).queryByRole("button", { name: "Write the brief" })).toBeNull();
    expect(document.querySelector('[data-task-row="1"]')?.getAttribute("draggable")).toBe("false");
  });

  it("saves the trimmed title on Enter", () => {
    const renameTask = vi.fn();
    show(task(1), [], { renameTask });
    rename(card());
    const field = within(card()).getByRole("textbox", { name: "Task title" });
    fireEvent.change(field, { target: { value: "  Ship it  " } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(renameTask).toHaveBeenCalledTimes(1);
    expect(renameTask).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), "Ship it");
    expect(within(card()).queryByRole("textbox")).toBeNull();
    expect(document.querySelector('[data-task-row="1"]')?.getAttribute("draggable")).toBe("true");
  });

  it("saves when the field loses focus, as a phase's name does", () => {
    const renameTask = vi.fn();
    show(task(1), [], { renameTask });
    rename(card());
    const field = within(card()).getByRole("textbox", { name: "Task title" });
    fireEvent.change(field, { target: { value: "Blurred" } });
    fireEvent.blur(field);
    expect(renameTask).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), "Blurred");
  });

  it("puts the title back on Escape without saving", () => {
    const renameTask = vi.fn();
    show(task(1), [], { renameTask });
    rename(card());
    const field = within(card()).getByRole("textbox", { name: "Task title" });
    fireEvent.change(field, { target: { value: "Never mind" } });
    fireEvent.keyDown(field, { key: "Escape" });
    // A blur after Esc (the field going away) mustn't save it either.
    fireEvent.blur(field);
    expect(renameTask).not.toHaveBeenCalled();
    expect(within(card()).getByRole("button", { name: "Task 1" })).toBeTruthy();
  });

  it("refuses a blank title, and skips an unchanged one", () => {
    const renameTask = vi.fn();
    show(task(1), [], { renameTask });
    rename(card());
    let field = within(card()).getByRole("textbox", { name: "Task title" });
    fireEvent.change(field, { target: { value: "   " } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(renameTask).not.toHaveBeenCalled();
    expect(within(card()).getByRole("button", { name: "Task 1" })).toBeTruthy();
    rename(card());
    field = within(card()).getByRole("textbox", { name: "Task title" });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(renameTask).not.toHaveBeenCalled();
  });

  it("isn't offered to someone who can't edit the task", () => {
    show(task(1), [], { canEdit: false });
    // A viewer gets the browser's own menu, so no Rename item (or field) appears.
    fireEvent.contextMenu(card(), { clientX: 10, clientY: 10 });
    expect(screen.queryByRole("menuitem", { name: "Rename" })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("renaming a sub-task from its right-click menu", () => {
  it("edits the sub-task's title in its row and saves it on Enter", () => {
    const renameTask = vi.fn();
    show(task(1), [task(2, { parentId: 1, title: "Draft" })], { renameTask });
    rename(subRow(2));
    const field = within(subRow(2)).getByRole<HTMLInputElement>("textbox", { name: "Sub-task title" });
    expect(field.value).toBe("Draft");
    expect(document.activeElement).toBe(field);
    // Only the sub-task's title is being renamed, not its parent's.
    expect(within(card()).queryByRole("textbox", { name: "Task title" })).toBeNull();
    fireEvent.change(field, { target: { value: "Final draft" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(renameTask).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }), "Final draft");
  });

  it("puts the sub-task's title back on Escape", () => {
    const renameTask = vi.fn();
    show(task(1), [task(2, { parentId: 1, title: "Draft" })], { renameTask });
    rename(subRow(2));
    const field = within(subRow(2)).getByRole("textbox", { name: "Sub-task title" });
    fireEvent.change(field, { target: { value: "Other" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(renameTask).not.toHaveBeenCalled();
    expect(within(subRow(2)).getByRole("button", { name: "Draft" })).toBeTruthy();
  });
});

