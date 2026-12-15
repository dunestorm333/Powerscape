// @vitest-environment jsdom
/* The task sheet's priority: beside the status slider for a top-level task, saved with the form; none on a sub-task. */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { NO_FILTERS } from "../../lib/kanbanFilters";
import { meQuery } from "../../queries/useAuth";
import { tagKeys } from "../../queries/useTags";
import { CanvasContext, type CanvasApi } from "./canvasContext";
import { TaskSheet } from "./TaskSheet";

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

const parent = task(1, { priority: "low" });
const sub = task(2, { parentId: 1 });

function showSheet(t: TaskDTO, onSave = vi.fn(async () => {})) {
  const all = endpoints as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const key of Object.keys(all)) {
    if (typeof all[key] === "function") vi.spyOn(all, key).mockImplementation(() => new Promise(() => {}));
  }
  window.matchMedia = ((query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList) as typeof window.matchMedia;
  Element.prototype.scrollIntoView = () => {};
  const tasks = [parent, sub];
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
    findTask: (id) => tasks.find((x) => x.id === id),
    collapsedSubtasks: new Set(),
    descriptionsOpen: false,
    selectedTaskId: null,
    filters: NO_FILTERS,
  };
  const c = new Proxy(base, { get: (o, k: string) => (k in o ? o[k as keyof CanvasApi] : () => {}) }) as CanvasApi;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, me);
  qc.setQueryData(tagKeys.all, []);
  render(
    <QueryClientProvider client={qc}>
      <CanvasContext.Provider value={c}>
        <TaskSheet taskId={t.id} task={t} projectOwnerId={1} width={480} onWidthChange={() => {}} onClose={() => {}} onSave={onSave} />
      </CanvasContext.Provider>
    </QueryClientProvider>,
  );
  return onSave;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the task sheet's priority", () => {
  it("sits beside the status and is saved with the rest of the form", async () => {
    const onSave = showSheet(parent);
    fireEvent.click(screen.getByRole("button", { name: "Priority: Low" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "High" }));
    expect(screen.getByRole("button", { name: "Priority: High" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), { priority: "high" }));
  });

  it("is not offered on a sub-task", () => {
    showSheet(sub);
    expect(screen.queryByRole("button", { name: /^Priority/ })).toBeNull();
  });
});
