// @vitest-environment jsdom
/*
 * The task sheet's footer: Archive sits just before Save and archives the task; the task's other
 * actions live in the card's "..." menu, not in the sheet. The header's Share button copies a link.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type TaskCommentPageDTO, type TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

/** A canvas with the given fields; every other action is a no-op. */
function canvas(tasks: TaskDTO[], over: Partial<CanvasApi>): CanvasApi {
  const base: Partial<CanvasApi> = {
    canEdit: true,
    personal: false,
    teamBoard: false,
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
    for (const name of [/Move up/, /Move down/, /Eliminate/, /Delegate/, /Move to backlog/, /Make sub-task of/, /Duplicate/, /Link sub-tasks/, /Move to Team Board/, /Move to Personal Board/]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByRole("region", { name: "Task actions" })).toBeNull();
  });
});

describe("the task sheet's Share button", () => {
  it("sits first in the header and copies a link to the task", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    showSheet(sub);
    const share = screen.getByRole("button", { name: "Copy a link to Task 2" });
    const header = document.querySelector("header")!;
    const buttons = within(header).getAllByRole("button").filter((b) => b.parentElement === share.parentElement);
    expect(buttons[0]).toBe(share);
    fireEvent.click(share);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/projects/1/tasks/2`));
  });

  it("links a Personal Board task to the board", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    showSheet(parent, { personal: true });
    fireEvent.click(screen.getByRole("button", { name: "Copy a link to Task 1" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/board?task=1`));
  });
});

describe("the task sheet's Back button", () => {
  const a = task(1, { title: "Alpha" });
  const b = task(2, { title: "Beta", parentId: 1 });
  const c3 = task(3, { title: "Gamma" });
  const all = [a, b, c3];
  /** Each task's thread holds one comment referencing the next task: Alpha → Beta → Gamma. */
  const next: Record<number, number> = { 1: 2, 2: 3 };

  function commentsFor(id: number): TaskCommentPageDTO {
    const to = next[id];
    const comments =
      to === undefined
        ? []
        : [
            {
              id: id * 10,
              taskId: id,
              author: { id: 2, name: "Sam", avatarUrl: null, accentColor: null },
              body: `See ![task:${to}]`,
              mentions: [],
              references: [{ taskId: to, title: all.find((t) => t.id === to)!.title, archived: false, available: true }],
              createdAt: new Date().toISOString(),
              editedAt: null,
              deletedAt: null,
              viaKey: null,
              canEdit: false,
              canDelete: false,
            },
          ];
    return { taskId: id, comments, commentCount: comments.length, total: comments.length, hasOlder: false, nextBefore: null, canComment: true, threadTasks: [] };
  }

  function Harness({ open }: { open: { current: (id: number) => void } }) {
    const [id, setId] = useState(1);
    open.current = setId;
    const c = canvas(all, { openTask: (t) => setId(t.id) });
    return (
      <CanvasContext.Provider value={c}>
        <TaskSheet taskId={id} task={all.find((t) => t.id === id)} projectOwnerId={1} width={480} onWidthChange={() => {}} onClose={() => {}} onSave={async () => {}} />
      </CanvasContext.Provider>
    );
  }

  function showTrail() {
    // showSheet stubs every endpoint and the browser APIs the sheet needs; the harness replaces its render.
    showSheet(a);
    cleanup();
    vi.spyOn(endpoints, "taskComments").mockImplementation(async (id: number) => commentsFor(id));
    const open = { current: (_id: number) => {} };
    wrap(<Harness open={open} />, canvas(all, {}));
    return open;
  }

  const heading = () => screen.getByRole("heading", { level: 2 }).textContent;
  const back = () => document.querySelector<HTMLButtonElement>("[data-task-sheet-back]");
  const follow = async (title: string) => fireEvent.click(await screen.findByRole("button", { name: `!${title}` }));

  it("walks back along every comment link followed, then disappears", async () => {
    showTrail();
    expect(back()).toBeNull();
    await follow("Beta");
    await waitFor(() => expect(heading()).toBe("Beta"));
    expect(back()?.getAttribute("aria-label")).toBe("Back to Alpha");
    await follow("Gamma");
    await waitFor(() => expect(heading()).toBe("Gamma"));
    expect(back()?.getAttribute("aria-label")).toBe("Back to Beta");
    fireEvent.click(back()!);
    await waitFor(() => expect(heading()).toBe("Beta"));
    expect(back()?.getAttribute("aria-label")).toBe("Back to Alpha");
    fireEvent.click(back()!);
    await waitFor(() => expect(heading()).toBe("Alpha"));
    expect(back()).toBeNull();
  });

  it("goes back from a sub-task opened in its parent's sub-task list, and from the parent opened via Part of", async () => {
    showTrail();
    fireEvent.click(await screen.findByTitle("Open Beta"));
    await waitFor(() => expect(heading()).toBe("Beta"));
    expect(back()?.getAttribute("aria-label")).toBe("Back to Alpha");
    fireEvent.click(screen.getByRole("button", { name: "Part of Alpha" }));
    await waitFor(() => expect(heading()).toBe("Alpha"));
    expect(back()?.getAttribute("aria-label")).toBe("Back to Beta");
    fireEvent.click(back()!);
    await waitFor(() => expect(heading()).toBe("Beta"));
    expect(back()?.getAttribute("aria-label")).toBe("Back to Alpha");
    fireEvent.click(back()!);
    await waitFor(() => expect(heading()).toBe("Alpha"));
    expect(back()).toBeNull();
  });

  it("goes back from a sub-task opened from outside the sheet, such as a card's sub-task rows", async () => {
    const open = showTrail();
    await waitFor(() => expect(heading()).toBe("Alpha"));
    open.current(2);
    await waitFor(() => expect(heading()).toBe("Beta"));
    expect(back()?.getAttribute("aria-label")).toBe("Back to Alpha");
    fireEvent.click(back()!);
    await waitFor(() => expect(heading()).toBe("Alpha"));
    expect(back()).toBeNull();
  });

  it("forgets the trail when an unrelated task is opened from outside the sheet", async () => {
    const open = showTrail();
    await follow("Beta");
    await waitFor(() => expect(back()).not.toBeNull());
    open.current(3);
    await waitFor(() => expect(heading()).toBe("Gamma"));
    expect(back()).toBeNull();
  });
});
