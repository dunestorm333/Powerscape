// @vitest-environment jsdom
/*
 * Unsaved edits in the task sheet: closing it or opening another task first asks whether to save,
 * discard or stay, and the browser warns before the tab is closed or reloaded.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider, useRouter, useSearch } from "@tanstack/react-router";
import { AnimatePresence } from "motion/react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { NO_FILTERS } from "../../lib/kanbanFilters";
import { meQuery } from "../../queries/useAuth";
import { tagKeys } from "../../queries/useTags";
import { CanvasContext, type CanvasApi } from "./canvasContext";
import { TaskSheet } from "./TaskSheet";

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
    priority: null,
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

const alpha = task(1, { title: "Alpha" });
const beta = task(2, { title: "Beta", parentId: 1 });
const all = [alpha, beta];

/** A canvas over the tasks above; every action not given is a no-op. */
function canvas(over: Partial<CanvasApi>): CanvasApi {
  const base: Partial<CanvasApi> = {
    canEdit: true,
    personal: false,
    backlog: false,
    projectColor: "#6366f1",
    layout: "columns",
    phases: [],
    tasks: all,
    dependencies: [],
    owners: [{ id: 1, name: "Me" }],
    ownerName: () => "Me",
    drag: null,
    drop: null,
    findTask: (id) => all.find((t) => t.id === id),
    collapsedSubtasks: new Set(),
    descriptionsOpen: false,
    selectedTaskId: null,
    filters: NO_FILTERS,
    ...over,
  };
  return new Proxy(base, { get: (t, k: string) => (k in t ? t[k as keyof CanvasApi] : () => {}) }) as CanvasApi;
}

let onSave: ReturnType<typeof vi.fn<(t: TaskDTO, changes: unknown) => Promise<unknown>>>;

/** The page: the sheet follows ?task=, as on the boards; closing drops it, opening a task sets it. */
function Page() {
  const router = useRouter();
  const { task: id } = useSearch({ strict: false }) as { task?: number };
  const go = (path: string) => router.history.push(path);
  const c = canvas({ openTask: (t) => go(`/?task=${t.id}`) });
  return (
    <CanvasContext.Provider value={c}>
      <AnimatePresence>
        {id !== undefined && (
          <TaskSheet
            key="sheet"
            taskId={id}
            task={all.find((t) => t.id === id)}
            projectOwnerId={1}
            width={480}
            onWidthChange={() => {}}
            onClose={() => go("/")}
            onSave={onSave}
          />
        )}
      </AnimatePresence>
    </CanvasContext.Provider>
  );
}

const makeRouter = () => createRouter({ routeTree: createRootRoute({ component: Page }), history: createMemoryHistory({ initialEntries: ["/?task=1"] }) });
let router: ReturnType<typeof makeRouter>;

beforeEach(async () => {
  const stubs = endpoints as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const key of Object.keys(stubs)) {
    if (typeof stubs[key] === "function") vi.spyOn(stubs, key).mockImplementation(() => new Promise(() => {}));
  }
  window.matchMedia = ((query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList) as typeof window.matchMedia;
  Element.prototype.scrollIntoView = () => {};
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  onSave = vi.fn(async () => {});
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, me);
  qc.setQueryData(tagKeys.all, []);
  router = makeRouter();
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { level: 2, name: "Alpha" });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const title = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Title" });
const edit = () => fireEvent.change(title(), { target: { value: "Alpha, renamed" } });
const close = () => fireEvent.click(screen.getByRole("button", { name: "Close task" }));
const prompt = () => screen.queryByRole("dialog", { name: "Save your changes?" });
const shownTask = () => (router.state.location.search as { task?: number }).task;

describe("unsaved edits in the task sheet", () => {
  it("closes straight away when nothing has changed", async () => {
    close();
    await waitFor(() => expect(shownTask()).toBeUndefined());
    expect(prompt()).toBeNull();
  });

  it("asks before closing with unsaved edits, and stays open while it asks", async () => {
    edit();
    close();
    expect(await screen.findByRole("dialog", { name: "Save your changes?" })).toBeTruthy();
    expect(shownTask()).toBe(1);
  });

  it("asks when Esc closes the sheet too", async () => {
    edit();
    fireEvent.keyDown(title(), { key: "Escape" });
    expect(await screen.findByRole("dialog", { name: "Save your changes?" })).toBeTruthy();
  });

  it("Cancel keeps the sheet open with the edits", async () => {
    edit();
    close();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(prompt()).toBeNull());
    expect(shownTask()).toBe(1);
    expect(title().value).toBe("Alpha, renamed");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("Esc in the prompt is Cancel", async () => {
    edit();
    close();
    const dialog = await screen.findByRole("dialog", { name: "Save your changes?" });
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(prompt()).toBeNull());
    expect(shownTask()).toBe(1);
    expect(title().value).toBe("Alpha, renamed");
  });

  it("Discard drops the edits and closes", async () => {
    edit();
    close();
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(shownTask()).toBeUndefined());
    expect(onSave).not.toHaveBeenCalled();
  });

  it("Save saves the edits, then closes", async () => {
    edit();
    close();
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() => expect(shownTask()).toBeUndefined());
    expect(onSave).toHaveBeenCalledWith(alpha, { title: "Alpha, renamed" });
  });

  it("stays open with the edits when the save fails", async () => {
    onSave.mockRejectedValueOnce(new Error("Server said no"));
    edit();
    close();
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    expect(await screen.findByText("Server said no")).toBeTruthy();
    await waitFor(() => expect(prompt()).toBeNull());
    expect(shownTask()).toBe(1);
    expect(title().value).toBe("Alpha, renamed");
  });

  it("asks before switching to another task, and switches once answered", async () => {
    edit();
    fireEvent.click(screen.getByRole("button", { name: "Beta" }));
    await screen.findByRole("dialog", { name: "Save your changes?" });
    expect(shownTask()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(shownTask()).toBe(2));
    expect(await screen.findByRole("heading", { level: 2, name: "Beta" })).toBeTruthy();
  });

  it("lets navigation that keeps the same task open through", async () => {
    edit();
    await act(() => router.history.push("/?task=1&comment=5"));
    await waitFor(() => expect((router.state.location.search as { comment?: number }).comment).toBe(5));
    expect(prompt()).toBeNull();
  });

  it("has the browser warn before the tab closes only while there are unsaved edits", async () => {
    const unload = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(unload()).toBe(false);
    edit();
    expect(unload()).toBe(true);
  });
});
