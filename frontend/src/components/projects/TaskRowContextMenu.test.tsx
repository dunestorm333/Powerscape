// @vitest-environment jsdom
/*
 * The task card's pin is an indicator only, and right-clicking a card or a sub-task row opens its
 * "…" menu at the cursor.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

function show(parent: TaskDTO, subs: TaskDTO[] = [], over: Partial<CanvasApi> = {}) {
  const c = canvas([parent, ...subs], over);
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
  return c;
}

const card = (id = 1) => document.querySelector<HTMLElement>(`[data-task-section="${id}"]`)!;
const subRow = (id: number) => document.querySelector<HTMLElement>(`[data-subtask-row="${id}"]`)!;

function rightClick(el: Element, x = 40, y = 60) {
  const ev = createEvent.contextMenu(el, { clientX: x, clientY: y, button: 2 });
  fireEvent(el, ev);
  return ev;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the pin on a task card", () => {
  it("is not shown on an unpinned task, and there is no pin button", () => {
    show(task(1));
    expect(within(card()).queryByRole("img", { name: "Pinned" })).toBeNull();
    expect(within(card()).queryByRole("button", { name: /pin/i })).toBeNull();
  });

  it("shows a non-interactive indicator on a task pinned for you", () => {
    const setPinned = vi.fn();
    show(task(1, { isPinned: true }), [], { setPinned });
    const pin = within(card()).getByRole("img", { name: "Pinned" });
    expect(pin.closest("button")).toBeNull();
    expect(pin.closest("[data-pinned-indicator]")!.hasAttribute("tabindex")).toBe(false);
    expect(within(card()).queryByRole("button", { name: /unpin/i })).toBeNull();
    fireEvent.click(pin);
    expect(setPinned).not.toHaveBeenCalled();
  });

  it("shows on a read-only card too", () => {
    show(task(1, { isPinned: true }), [], { canEdit: false });
    expect(within(card()).getByRole("img", { name: "Pinned" })).toBeTruthy();
  });

  it("is pinned and unpinned from the card's menu", () => {
    const setPinned = vi.fn();
    show(task(1), [], { setPinned });
    fireEvent.click(screen.getByRole("button", { name: "Actions for Task 1" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin for you" }));
    expect(setPinned).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), true);
    cleanup();

    const pinned = task(1, { isPinned: true });
    show(pinned, [], { setPinned });
    fireEvent.click(screen.getByRole("button", { name: "Actions for Task 1" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Unpin" }));
    expect(setPinned).toHaveBeenCalledWith(pinned, false);
  });
});

describe("right-clicking a task card", () => {
  it("opens the card's menu instead of the browser's", async () => {
    const openTask = vi.fn();
    const t = task(1, { description: "Some words" });
    show(t, [], { openTask });
    const ev = rightClick(card().querySelector("[data-task-description]")!);
    expect(ev.defaultPrevented).toBe(true);
    const menu = screen.getByRole("menu", { name: "Actions for Task 1" });
    await waitFor(() => expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: "Open…" })));
    // The same entries as the "…" button.
    expect(within(menu).getByRole("menuitem", { name: "Pin for you" })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: "Eliminate task…" })).toBeTruthy();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Open…" }));
    expect(openTask).toHaveBeenCalledWith(t);
  });

  it("shows exactly the items of the card's … button", async () => {
    show(task(1));
    const names = () => within(screen.getByRole("menu")).getAllByRole("menuitem").map((i) => i.textContent);
    fireEvent.click(screen.getByRole("button", { name: "Actions for Task 1" }));
    const fromButton = names();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    rightClick(card());
    expect(names()).toEqual(fromButton);
  });

  it("places the menu at the cursor", async () => {
    show(task(1));
    rightClick(card(), 120, 90);
    const menu = screen.getByRole("menu");
    await waitFor(() => expect(menu.style.left).toBe("120px"));
    expect(menu.style.top).toBe("90px");
  });

  it("flips and clamps the menu to stay inside the viewport", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("role") === "menu"
        ? ({ width: 200, height: 300, top: 0, left: 0, right: 200, bottom: 300, x: 0, y: 0, toJSON: () => ({}) } as DOMRect)
        : ({ width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    });
    show(task(1));
    // Near the bottom right corner: it opens up and to the left of the cursor.
    rightClick(card(), window.innerWidth - 10, window.innerHeight - 10);
    const menu = screen.getByRole("menu");
    await waitFor(() => expect(menu.style.left).toBe(`${window.innerWidth - 10 - 200}px`));
    expect(menu.style.top).toBe(`${window.innerHeight - 10 - 300}px`);
  });

  it("closes on Escape and on a click outside", async () => {
    show(task(1));
    rightClick(card());
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    rightClick(card());
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("does nothing on a read-only card, leaving the browser's menu", () => {
    show(task(1), [], { canEdit: false });
    const ev = rightClick(card());
    expect(ev.defaultPrevented).toBe(false);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("keeps the browser's menu in a text field", () => {
    show(task(1));
    const input = document.createElement("input");
    card().appendChild(input);
    const ev = rightClick(input);
    expect(ev.defaultPrevented).toBe(false);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("opens a sub-task's own menu on its row, not the card's", () => {
    const deleteTask = vi.fn();
    const sub = task(2, { parentId: 1, title: "Sub one" });
    show(task(1), [sub], { deleteTask });
    rightClick(subRow(2));
    const menus = screen.getAllByRole("menu");
    expect(menus).toHaveLength(1);
    expect(menus[0]!.getAttribute("aria-label")).toBe("Actions for Sub one");
    fireEvent.click(within(menus[0]!).getByRole("menuitem", { name: "Delete sub-task" }));
    expect(deleteTask).toHaveBeenCalledWith(sub);
  });
});
