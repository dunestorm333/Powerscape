// @vitest-environment jsdom
/*
 * The task sheet as the sidebar's Pinned fly-in: it closes or shows another task without a
 * navigation, so its own guard asks about unsaved edits first; Go to task leaves for its board.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { NO_FILTERS } from "../../lib/kanbanFilters";
import { meQuery } from "../../queries/useAuth";
import { tagKeys } from "../../queries/useTags";
import { CanvasContext, type CanvasApi, type FlyoutControl } from "./canvasContext";
import { TaskSheet } from "./TaskSheet";
import type { SheetGuard } from "./UnsavedChanges";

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

let goTo: ReturnType<typeof vi.fn<() => void>>;

/** Like PinnedTaskFlyout: the shown task is state, and every change goes through the panel's guard. */
function Flyout() {
  const [id, setId] = useState<number | null>(1);
  const guard = useRef<SheetGuard>((go) => go());
  const control: FlyoutControl | null =
    id === null
      ? null
      : { taskId: id, show: (next) => guard.current(() => setId(next)), close: () => guard.current(() => setId(null)), goTo, guard };
  const c = canvas({ openTask: (t) => control?.show(t.id) });
  return (
    <CanvasContext.Provider value={c}>
      {control ? (
        <TaskSheet
          taskId={control.taskId}
          task={all.find((t) => t.id === control.taskId)}
          projectOwnerId={1}
          width={480}
          onWidthChange={() => {}}
          onClose={control.close}
          onSave={async () => {}}
          flyout={control}
        />
      ) : (
        <p>Closed</p>
      )}
    </CanvasContext.Provider>
  );
}

beforeEach(async () => {
  const stubs = endpoints as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const key of Object.keys(stubs)) {
    if (typeof stubs[key] === "function") vi.spyOn(stubs, key).mockImplementation(() => new Promise(() => {}));
  }
  window.matchMedia = ((query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList) as typeof window.matchMedia;
  Element.prototype.scrollIntoView = () => {};
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  goTo = vi.fn<() => void>();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, me);
  qc.setQueryData(tagKeys.all, []);
  const router = createRouter({ routeTree: createRootRoute({ component: Flyout }), history: createMemoryHistory({ initialEntries: ["/"] }) });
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

describe("the task sheet in the Pinned fly-in", () => {
  it("closes straight away when nothing has changed", async () => {
    close();
    expect(await screen.findByText("Closed")).toBeTruthy();
    expect(prompt()).toBeNull();
  });

  it("asks before closing with unsaved edits; Cancel keeps it open with them", async () => {
    edit();
    close();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(prompt()).toBeNull());
    expect(title().value).toBe("Alpha, renamed");
  });

  it("Discard closes it", async () => {
    edit();
    fireEvent.keyDown(title(), { key: "Escape" });
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    expect(await screen.findByText("Closed")).toBeTruthy();
  });

  it("offers Go to task, which leaves for the task's board", () => {
    fireEvent.click(screen.getByRole("button", { name: "Go to Alpha" }));
    expect(goTo).toHaveBeenCalled();
  });
});
