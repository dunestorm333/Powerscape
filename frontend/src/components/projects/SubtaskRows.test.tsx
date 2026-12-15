// @vitest-environment jsdom
/*
 * Sub-task rows on the card and in the task sheet: a compact status toggle, titles that wrap in
 * the sheet and truncate on the card, a pin, and no tags (kept tags show only in the sheet).
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { NO_FILTERS } from "../../lib/kanbanFilters";
import { meQuery } from "../../queries/useAuth";
import { tagKeys } from "../../queries/useTags";
import { CanvasContext, type CanvasApi } from "./canvasContext";
import { SheetSubtasks } from "./SheetSubtasks";
import { TaskRow } from "./TaskRow";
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

const LONG = "A sub-task title long enough that it would never fit on one line of the task sheet's sub-task list";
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

const parent = task(1, { tagIds: [7] });
const sub = task(2, { parentId: 1, title: LONG, keptTagIds: [7] });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("sub-task rows on the card", () => {
  function showCard(over: Partial<CanvasApi> = {}) {
    const c = canvas([parent, sub], over);
    wrap(
      <ul>
        <TaskRow task={parent} index={0} count={1} blocked={false} subtasks={new Map([[1, [sub]]])} />
      </ul>,
      c,
    );
    return c;
  }
  const row = () => document.querySelector<HTMLElement>('[data-subtask-row="2"]')!;

  it("show one line of their title on a row of its own, with the full text as a tooltip and a compact toggle", () => {
    showCard();
    const title = within(row()).getByRole("button", { name: LONG });
    expect(title.className).toContain("truncate");
    expect(title.className).toContain("basis-full");
    expect(title.getAttribute("title")).toBe(LONG);
    const done = within(row()).getByRole("radio", { name: "Done" });
    expect(done.className).toContain("h-5");
    expect(done.className).toContain("w-6");
  });

  it("show no tags, even a sub-task that kept some from when it was a task", () => {
    showCard();
    expect(within(row()).queryByText("Bug")).toBeNull();
  });

  it("offer Pin for you in their menu, and once pinned show a pin that is only an indicator", () => {
    const setPinned = vi.fn();
    showCard({ setPinned });
    expect(within(row()).queryByRole("img", { name: "Pinned" })).toBeNull();
    fireEvent.click(within(row()).getByRole("button", { name: `Actions for ${LONG}` }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin for you" }));
    expect(setPinned).toHaveBeenCalledWith(sub, true);
    cleanup();

    const pinnedSub = { ...sub, isPinned: true };
    const c = canvas([parent, pinnedSub], { setPinned });
    wrap(
      <ul>
        <TaskRow task={parent} index={0} count={1} blocked={false} subtasks={new Map([[1, [pinnedSub]]])} />
      </ul>,
      c,
    );
    const pin = within(row()).getByRole("img", { name: "Pinned" });
    expect(pin.closest("button")).toBeNull();
    expect(within(row()).queryByRole("button", { name: `Unpin ${LONG}` })).toBeNull();
    setPinned.mockClear();
    fireEvent.click(pin);
    expect(setPinned).not.toHaveBeenCalled();
    fireEvent.click(within(row()).getByRole("button", { name: `Actions for ${LONG}` }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Unpin" }));
    expect(setPinned).toHaveBeenCalledWith(pinnedSub, false);
  });

  it("turn away a dropped tag, while a member is still accepted", () => {
    const assign = vi.fn();
    showCard({ drag: { kind: "assign", what: "tag", id: 7 }, assign });
    const over = createEvent.dragOver(row(), { dataTransfer: { dropEffect: "" } });
    fireEvent(row(), over);
    expect(over.defaultPrevented).toBe(false);
    fireEvent.drop(row());
    expect(assign).not.toHaveBeenCalled();
    cleanup();

    showCard({ drag: { kind: "assign", what: "member", id: 1 }, assign });
    const memberOver = createEvent.dragOver(row(), { dataTransfer: { dropEffect: "" } });
    fireEvent(row(), memberOver);
    expect(memberOver.defaultPrevented).toBe(true);
    fireEvent.drop(row());
    expect(assign).toHaveBeenCalledWith(sub, "member", 1);
  });
});

describe("sub-tasks on a card in horizontal phases", () => {
  function showMany(count: number, over: Partial<CanvasApi> = {}) {
    const subs = Array.from({ length: count }, (_, i) => task(10 + i, { parentId: 1, title: `Sub ${i + 1}` }));
    wrap(
      <ul>
        <TaskRow task={parent} index={0} count={1} blocked={false} subtasks={new Map([[1, subs]])} />
      </ul>,
      canvas([parent, ...subs], { layout: "rows", ...over }),
    );
  }
  const list = () => screen.getByRole("list", { name: `Sub-tasks of ${parent.title}` });
  const more = () => screen.queryByRole("list", { name: `More sub-tasks of ${parent.title}` });
  const card = () => document.querySelector<HTMLElement>('[data-task-row="1"]')!;
  const titles = (ul: HTMLElement) => [...ul.querySelectorAll("[data-subtask-row]")].map((r) => within(r as HTMLElement).getByRole("button", { name: /^Sub \d+$/ }).textContent);

  it("stay one list on a normal-width card with four or fewer", () => {
    showMany(4);
    expect(more()).toBeNull();
    expect(card().className).toContain("w-72");
  });

  it("put the first four on the card and the rest in a second, full-height column, the only part that scrolls", () => {
    showMany(10);
    expect(card().className).toContain("w-[36rem]");
    expect(titles(list())).toEqual(["Sub 1", "Sub 2", "Sub 3", "Sub 4"]);
    expect(titles(more()!)).toEqual(["Sub 5", "Sub 6", "Sub 7", "Sub 8", "Sub 9", "Sub 10"]);
    // The column fills the card's height without adding any, and scrolls on its own.
    const column = document.querySelector<HTMLElement>("[data-subtask-column]")!;
    expect(column.className).toContain("relative");
    expect(more()!.className).toContain("absolute inset-0");
    expect(more()!.className).toContain("overflow-y-auto");
    expect(list().className).not.toContain("overflow");
    // Positions still count across both columns, for Move up / Move down.
    fireEvent.click(within(more()!).getByRole("button", { name: "Actions for Sub 5" }));
    expect((screen.getByRole("menuitem", { name: "Move up" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("stay one list in vertical phases, and the card narrow again once folded", () => {
    showMany(10, { layout: "columns" });
    expect(more()).toBeNull();
    expect(titles(list())).toHaveLength(10);
    cleanup();
    showMany(10, { collapsedSubtasks: new Set([1]) });
    expect(more()).toBeNull();
    expect(card().className).toContain("w-72");
  });
});

describe("sub-tasks in the task sheet", () => {
  it("wrap a long title onto as many lines as it needs", () => {
    wrap(<SheetSubtasks task={parent} blocked={false} onOpen={() => {}} />, canvas([parent, sub], {}));
    const title = screen.getByRole("button", { name: LONG });
    expect(title.className).not.toContain("truncate");
    expect(title.className).toContain("break-words");
    expect(title.className).toContain("whitespace-normal");
    expect(screen.getByRole("radio", { name: "Done" }).className).toContain("h-5");
    // Faint lines between the rows.
    expect(screen.getByRole("list", { name: "Sub-tasks of Task 1" }).className).toContain("divide-y");
  });
});

describe("the task sheet's Tags picker", () => {
  function showSheet(t: TaskDTO) {
    const all = endpoints as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const key of Object.keys(all)) {
      if (typeof all[key] === "function") vi.spyOn(all, key).mockImplementation(() => new Promise(() => {}));
    }
    window.matchMedia = ((query: string) =>
      ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList) as typeof window.matchMedia;
    Element.prototype.scrollIntoView = () => {};
    wrap(
      <TaskSheet taskId={t.id} task={t} projectOwnerId={1} width={480} onWidthChange={() => {}} onClose={() => {}} onSave={async () => {}} />,
      canvas([parent, sub], { cardPosition: () => ({ index: 0, count: 1 }) }),
    );
  }

  it("shows on a top-level task", () => {
    showSheet(parent);
    expect(screen.getByText("Tags", { selector: "span.label" })).toBeTruthy();
  });

  it("is absent on a sub-task, which shows its kept tags greyed out instead", () => {
    showSheet(sub);
    expect(screen.getByText("Tags", { selector: "span.label" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Tags" })).toBeNull();
    const kept = screen.getByRole("list", { name: "Kept tags" });
    expect(within(kept).getByText("Bug").parentElement!.className).toContain("text-zinc-500");
  });
});
