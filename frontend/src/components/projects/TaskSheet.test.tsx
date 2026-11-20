// @vitest-environment jsdom
/*
 * The task sheet's footer: Archive sits just before Save and archives the task; the task's other
 * actions live in the card's "..." menu, not in the sheet.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
  mailConfigured: true,
};

function task(id: number, over: Partial<TaskDTO> = {}): TaskDTO {
  return {
    id,
    projectId: 1,
    workspaceId: 1,
    phaseId: 1,
    parentId: null,
    linkedWithId: null,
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
const TAGS = [{ id: 7, name: "Bug", color: "#ef4444" }];

function wrap(ui: React.ReactNode, c: CanvasApi) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, me);
  qc.setQueryData(tagKeys.all, TAGS);
  return render(
    <QueryClientProvider client={qc}>
      <CanvasContext.Provider value={c}>{ui}</CanvasContext.Provider>
    </QueryClientProvider>,
  );
}

const parent = task(1);
const sub = task(2, { parentId: 1 });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function showSheet(t: TaskDTO, over: Partial<CanvasApi> = {}, onClose = () => {}) {
  const all = endpoints as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const key of Object.keys(all)) {
    if (typeof all[key] === "function") vi.spyOn(all, key).mockImplementation(() => new Promise(() => {}));
  }
  window.matchMedia = ((query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList) as typeof window.matchMedia;
  Element.prototype.scrollIntoView = () => {};
  wrap(
    <TaskSheet taskId={t.id} task={t} projectOwnerId={1} width={480} onWidthChange={() => {}} onClose={onClose} onSave={async () => {}} />,
    canvas([parent, sub], over),
  );
  return document.querySelector("footer")!;
}

describe("the task sheet's footer", () => {
  it("shows Archive just before Save, and nothing else", () => {
    const footer = showSheet(parent);
    const names = within(footer).getAllByRole("button").map((b) => b.textContent?.trim());
    expect(names).toEqual(["Archive", "Save"]);
  });

  it("archives the task with Archive, closing the sheet once it is archived", () => {
    const onClose = vi.fn();
    const archive = vi.fn((_t: TaskDTO, opts?: { onArchived?: () => void }) => opts?.onArchived?.());
    const footer = showSheet(parent, { archive } as Partial<CanvasApi>, onClose);
    fireEvent.click(within(footer).getByRole("button", { name: "Archive" }));
    expect(archive).toHaveBeenCalledWith(parent, expect.objectContaining({ onArchived: expect.any(Function) }));
    expect(onClose).toHaveBeenCalled();
  });

  it("has no Archive on a sub-task", () => {
    const footer = showSheet(sub);
    expect(within(footer).queryByRole("button", { name: "Archive" })).toBeNull();
    expect(within(footer).getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("has only Close when the task is read-only", () => {
    const footer = showSheet(parent, { canEdit: false });
    expect(within(footer).getAllByRole("button").map((b) => b.textContent?.trim())).toEqual(["Close"]);
  });

  it("drops the actions the card's menu already offers", () => {
    showSheet(parent);
    for (const name of [/Move up/, /Move down/, /Eliminate/, /Delegate/, /Move to backlog/, /Make sub-task of/, /Duplicate/, /Link sub-tasks/, /Move to Team board/, /Move to my board/]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByRole("region", { name: "Task actions" })).toBeNull();
  });
});
