// @vitest-environment jsdom
/*
 * The roadmap's filter bar and chip drops, through the real TimelineView. jsdom has no layout, so
 * ResizeObserver and matchMedia are stand-ins; the API is the real `endpoints` object with each
 * call spied, so the view's own React Query hooks run unchanged.
 */
import {
  NOTIFICATION_SETTING_DEFAULTS,
  type DependencyDTO,
  type MemberDTO,
  type MeDTO,
  type PhaseDTO,
  type PhaseListDTO,
  type ProjectListItemDTO,
  type UserDTO,
} from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { ApiError } from "../../api/client";
import { endpoints } from "../../api/endpoints";
import { phaseKeys } from "../../queries/usePhases";
import { useUiStore } from "../../stores/uiStore";
import { TimelineView } from "./TimelineView";

const navigate = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => ({}),
  useSearch: () => ({}),
  useNavigate: () => navigate,
}));

const me: MeDTO = {
  id: 1,
  email: "me@example.com",
  displayName: "Me",
  systemRole: "global_admin",
  isActive: true,
  avatarUrl: null,
  themePreference: "dark",
  accentColor: "#6366f1",
  hasPassword: true,
  currentWorkspaceId: 1,
  notificationSettings: { ...NOTIFICATION_SETTING_DEFAULTS, overdueAfterHours: 0 },
  notificationOverrides: {},
  notificationTemplate: { ...NOTIFICATION_SETTING_DEFAULTS },
  pendingEmailChange: null,
  backgroundUrl: null,
  backgroundEnabled: true,
  mailConfigured: false,
  experimentalFeatures: false,
};
const user = (id: number, displayName: string): UserDTO => ({ ...me, id, displayName, email: `${displayName}@example.com` });
const USERS = [me, user(2, "Bea"), user(3, "Cy")];
const TAGS = [
  { id: 1, name: "Web", color: "#ef4444" },
  { id: 2, name: "Mobile", color: "#22c55e" },
];

function project(id: number, name: string, over: Partial<ProjectListItemDTO> = {}): ProjectListItemDTO {
  return {
    id,
    ownerId: 1,
    workspaceId: 1,
    name,
    description: "",
    color: null,
    tagIds: [],
    primaryTagId: null,
    status: "active",
    startDate: "2030-01-07",
    predictedEndDate: "2030-03-29",
    actualStartDate: null,
    actualEndDate: null,
    isPinned: false,
    createdAt: "2030-01-01T00:00:00Z",
    updatedAt: "2030-01-01T00:00:00Z",
    myRole: "admin",
    progress: { done: 0, total: 0, percent: null },
    ...over,
  };
}

let projects: ProjectListItemDTO[];
let dependencies: DependencyDTO[];
let members: Record<number, MemberDTO[]>;
let addTag: MockInstance<typeof endpoints.addProjectTag>;
let addMember: MockInstance<typeof endpoints.addMember>;
let move: MockInstance<typeof endpoints.move>;
let previewMove: MockInstance<typeof endpoints.previewMove>;

function mockApi() {
  const all = endpoints as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const key of Object.keys(all)) {
    if (typeof all[key] === "function") vi.spyOn(all, key).mockImplementation(() => new Promise(() => {}));
  }
  vi.spyOn(endpoints, "me").mockResolvedValue(me);
  vi.spyOn(endpoints, "users").mockResolvedValue(USERS);
  vi.spyOn(endpoints, "projectTags").mockResolvedValue(TAGS);
  vi.spyOn(endpoints, "projects").mockImplementation(async () => ({ projects, dependencies }));
  vi.spyOn(endpoints, "members").mockImplementation(async (id) => members[id] ?? []);
  addTag = vi.spyOn(endpoints, "addProjectTag").mockResolvedValue({ tagIds: [1], primaryTagId: 1 });
  addMember = vi.spyOn(endpoints, "addMember").mockResolvedValue([]);
  move = vi.spyOn(endpoints, "move");
  previewMove = vi.spyOn(endpoints, "previewMove");
}

function renderRoadmap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  qc.setQueryData(["me"], me);
  const view = render(
    <QueryClientProvider client={qc}>
      <TimelineView />
    </QueryClientProvider>,
  );
  return { ...view, qc };
}

beforeEach(() => {
  window.matchMedia = ((query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList) as typeof window.matchMedia;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollTo = () => {};
  Element.prototype.setPointerCapture = () => {};
  navigate.mockClear();
  mockApi();
  projects = [project(1, "Alpha", { tagIds: [1] }), project(2, "Beta", { tagIds: [2] }), project(3, "Gamma", { ownerId: 2 })];
  dependencies = [{ id: 1, sourceProjectId: 1, targetProjectId: 2, type: "FS", lagDays: 0 }];
  members = {
    1: [{ userId: 1, role: "admin", isOwner: true, displayName: "Me", email: "", systemRole: "member", isWorkspaceAdmin: false }],
    2: [
      { userId: 1, role: "admin", isOwner: true, displayName: "Me", email: "", systemRole: "member", isWorkspaceAdmin: false },
      { userId: 3, role: "editor", isOwner: false, displayName: "Cy", email: "", systemRole: "member", isWorkspaceAdmin: false },
    ],
    3: [{ userId: 2, role: "admin", isOwner: true, displayName: "Bea", email: "", systemRole: "member", isWorkspaceAdmin: false }],
  };
  useUiStore.setState({ toasts: [], moveLocked: false, expandedProjects: new Set() });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const label = (id: number) => document.querySelector<HTMLElement>(`[data-project-label="${id}"]`);
const bar = (id: number) => document.querySelector<SVGGElement>(`[data-project-target="${id}"]`);
const chip = (key: string) => document.querySelector<HTMLElement>(`[data-chip="${key}"]`)!;
const toasts = () => useUiStore.getState().toasts.map((t) => t.message);

/** A drag-and-drop data store, like the browser's DataTransfer. */
function dataTransfer() {
  const data: Record<string, string> = {};
  return { data, setData: (k: string, v: string) => (data[k] = v), getData: (k: string) => data[k] ?? "", effectAllowed: "", dropEffect: "" };
}

async function ready() {
  renderRoadmap();
  await waitFor(() => expect(label(1)).toBeTruthy());
  await waitFor(() => expect(chip("tag-1")).toBeTruthy());
}

describe("roadmap filter bar", () => {
  it("sits in the header band beside the zoom pill, with Project tags and Members and no Completion toggle", async () => {
    await ready();
    // The header band is a floating card, like the boards' filter bar.
    const bandEl = screen.getByRole("search", { name: "Filter projects" }).closest("[data-roadmap-controls]");
    expect(bandEl?.className).toContain("rounded-xl");
    expect(within(bandEl as HTMLElement).getByRole("radiogroup")).toBeTruthy(); // the zoom pill
    expect(screen.getByRole("group", { name: "Project tags" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Members" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Completion" })).toBeNull();
    expect(chip("tag-1").textContent).toContain("Web");
    expect(chip("member-2").textContent).toContain("Bea");
  });

  // jsdom has no layout: this checks the structure that keeps the toolbar on one row at every width.
  it("keeps the zoom pill, the filters and the actions on one row, the filters scrolling sideways", async () => {
    await ready();
    const search = screen.getByRole("search", { name: "Filter projects" });
    const toolbar = search.closest<HTMLElement>("[data-roadmap-toolbar]")!;
    const band = toolbar.parentElement!;
    for (const el of [band, toolbar, search]) expect(el.className).not.toMatch(/\bflex-wrap\b/);
    expect(toolbar.className).toMatch(/\bflex-nowrap\b/);
    // The filter bar takes what is left; the zoom pill and the actions pill keep their size.
    expect(search.className).toMatch(/\bmin-w-0\b/);
    expect(search.className).toMatch(/\bflex-1\b/);
    expect(search.className).not.toMatch(/\bbasis-/);
    const [zoom, , actions] = [...toolbar.children] as HTMLElement[];
    expect(zoom!.className).toMatch(/\bshrink-0\b/);
    expect(within(zoom!).getByRole("radiogroup")).toBeTruthy();
    expect(actions!.className).toMatch(/\bshrink-0\b/);
    expect(within(actions!).getByRole("button", { name: /New project/ })).toBeTruthy();
    const row = search.querySelector<HTMLElement>("[data-filter-scroller]")!;
    expect(row.className).toMatch(/\bflex-nowrap\b/);
    expect(row.className).toMatch(/\boverflow-x-auto\b/);
    expect(screen.getByRole("group", { name: "Status, project tags and members" }).parentElement).toBe(row);
  });

  it("hides projects that don't match a tag, and their dependency arrows", async () => {
    await ready();
    expect(document.querySelector('[data-dependency="1"]')).toBeTruthy();
    fireEvent.click(chip("tag-1"));
    expect(label(1)).toBeTruthy();
    expect(label(2)).toBeNull();
    expect(label(3)).toBeNull();
    expect(bar(2)).toBeNull();
    // Alpha's link to Beta, which is hidden, is not drawn.
    expect(document.querySelector('[data-dependency="1"]')).toBeNull();
    fireEvent.click(chip("tag-1"));
    expect(label(2)).toBeTruthy();
    expect(document.querySelector('[data-dependency="1"]')).toBeTruthy();
  });

  it("filters by member, owner or project member, and needs both sections when both are set", async () => {
    await ready();
    fireEvent.click(chip("member-3"));
    await waitFor(() => expect(label(2)).toBeTruthy()); // Cy is a member of Beta, once the member lists load
    expect(label(1)).toBeNull();
    expect(label(3)).toBeNull();
    fireEvent.click(chip("member-3"));
    fireEvent.click(chip("member-2"));
    expect(label(3)).toBeTruthy(); // Bea owns Gamma
    expect(label(1)).toBeNull();
    fireEvent.click(chip("tag-1")); // Web and Bea: nothing has both
    expect(screen.getByText("No projects match the filters.")).toBeTruthy();
  });

  it("shows an empty state with a button that clears the filters", async () => {
    await ready();
    fireEvent.click(chip("tag-1"));
    fireEvent.click(chip("member-3"));
    await screen.findByText("No projects match the filters.");
    fireEvent.click(within(screen.getByText("No projects match the filters.").parentElement!).getByRole("button", { name: "Clear filters" }));
    expect(chip("tag-1").getAttribute("aria-pressed")).toBe("false");
    expect(label(1)).toBeTruthy();
    expect(label(3)).toBeTruthy();
  });

  it("saves the selections for the user's workspace roadmap, and starts from the saved ones", async () => {
    // Only timeouts are faked: faking animation frames would stall the animations of later tests.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const save = vi.spyOn(endpoints, "saveViewFilters").mockResolvedValue({ filters: {} });
    vi.spyOn(endpoints, "viewFilters").mockResolvedValue({});
    await ready();
    fireEvent.click(chip("tag-2"));
    fireEvent.click(chip("member-2"));
    await vi.advanceTimersByTimeAsync(500);
    // A burst of changes is one save.
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("roadmap:1", { tagIds: [2], memberIds: [2] });
    cleanup();
    vi.useRealTimers();

    vi.spyOn(endpoints, "viewFilters").mockResolvedValue({ "roadmap:1": { tagIds: [1], memberIds: [] } });
    await ready();
    await waitFor(() => expect(label(2)).toBeNull());
    expect(chip("tag-1").getAttribute("aria-pressed")).toBe("true");
  });

  it("hides the chains, their glyphs and handles with the Chains toggle, and keeps it through Clear filters", async () => {
    await ready();
    const toggle = () => document.querySelector<HTMLElement>("[data-chains-toggle]")!;
    const layer = () => document.querySelector("[data-chains]")!;
    // A general control: the first item of the actions pill, not part of the filter bar.
    expect(toggle().closest("[role=search]")).toBeNull();
    expect(toggle().parentElement!.firstElementChild).toBe(toggle());
    expect(toggle().parentElement!.textContent).toContain("New project");
    expect(toggle().getAttribute("aria-pressed")).toBe("true");
    expect(layer().getAttribute("data-chains")).toBe("shown");
    expect(document.querySelectorAll("[data-project-chain-handle]").length).toBeGreaterThan(0);

    fireEvent.click(toggle());
    expect(toggle().getAttribute("aria-pressed")).toBe("false");
    expect(layer().getAttribute("data-chains")).toBe("hidden");
    expect(document.querySelectorAll("[data-project-chain-handle]")).toHaveLength(0);
    // Hiding chains hides no project, so it isn't a filter to clear.
    expect(document.querySelector("[data-clear-filters]")).toBeNull();
    fireEvent.click(chip("tag-1"));
    fireEvent.click(document.querySelector<HTMLElement>("[data-clear-filters]")!);
    expect(layer().getAttribute("data-chains")).toBe("hidden");

    fireEvent.click(toggle());
    expect(layer().getAttribute("data-chains")).toBe("shown");
  });

  it("Expand all only touches the shown projects", async () => {
    await ready();
    fireEvent.click(chip("tag-1"));
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
    expect([...useUiStore.getState().expandedProjects]).toEqual([1]);
  });
});

describe("dropping a chip on a project", () => {
  function drag(key: string) {
    const dt = dataTransfer();
    fireEvent.dragStart(chip(key), { dataTransfer: dt });
    return dt;
  }

  it("makes chips draggable and adds a dropped project tag once", async () => {
    await ready();
    expect(chip("tag-2").getAttribute("draggable")).toBe("true");
    const dt = drag("tag-2");
    // Both the label and the bar highlight as targets while the chip is held.
    await waitFor(() => expect(label(1)!.getAttribute("data-drop")).toBe("target"));
    fireEvent.dragOver(label(1)!, { dataTransfer: dt });
    expect(label(1)!.getAttribute("data-drop")).toBe("over");
    fireEvent.drop(label(1)!, { dataTransfer: dt });
    await waitFor(() => expect(addTag).toHaveBeenCalledTimes(1));
    expect(addTag).toHaveBeenCalledWith(1, { tagId: 2 });
    await waitFor(() => expect(toasts()).toContain("Tagged Alpha with Mobile"));
  });

  it("takes a tag dropped on the bar, and ignores one the project already has", async () => {
    await ready();
    let dt = drag("tag-2");
    fireEvent.dragOver(bar(1)!, { dataTransfer: dt });
    fireEvent.drop(bar(1)!, { dataTransfer: dt });
    await waitFor(() => expect(addTag).toHaveBeenCalledTimes(1));
    dt = drag("tag-1");
    fireEvent.drop(label(1)!, { dataTransfer: dt }); // Alpha already has Web
    expect(addTag).toHaveBeenCalledTimes(1);
  });

  it("does not highlight or accept a tag drop on a project the user can only view", async () => {
    projects = [project(1, "Alpha", { myRole: "viewer" }), project(2, "Beta")];
    await ready();
    const dt = drag("tag-1");
    await waitFor(() => expect(label(2)!.getAttribute("data-drop")).toBe("target"));
    expect(label(1)!.getAttribute("data-drop")).toBeNull();
    const over = fireEvent.dragOver(label(1)!, { dataTransfer: dt });
    expect(over).toBe(true); // not default-prevented: no drop allowed
    fireEvent.drop(label(1)!, { dataTransfer: dt });
    expect(addTag).not.toHaveBeenCalled();
  });

  it("adds a dropped member as an editor and keeps an existing one", async () => {
    await ready();
    const dt = drag("member-3");
    fireEvent.dragOver(label(1)!, { dataTransfer: dt });
    fireEvent.drop(label(1)!, { dataTransfer: dt });
    await waitFor(() => expect(addMember).toHaveBeenCalledTimes(1));
    expect(addMember).toHaveBeenCalledWith(1, { userId: 3, role: "editor", keepExisting: true });
    // The owner is left alone without a request.
    const own = drag("member-1");
    fireEvent.drop(label(1)!, { dataTransfer: own });
    expect(addMember).toHaveBeenCalledTimes(1);
    expect(toasts()).toContain("Me is already on Alpha");
  });

  it("refuses a member drop without the admin role", async () => {
    projects = [project(1, "Alpha", { myRole: "editor" }), project(2, "Beta")];
    await ready();
    const dt = drag("member-3");
    await waitFor(() => expect(label(2)!.getAttribute("data-drop")).toBe("target"));
    expect(label(1)!.getAttribute("data-drop")).toBeNull();
    fireEvent.drop(label(1)!, { dataTransfer: dt });
    fireEvent.drop(bar(1)!, { dataTransfer: dt });
    expect(addMember).not.toHaveBeenCalled();
  });

  it("is not draggable when no project can take the chip", async () => {
    projects = [project(1, "Alpha", { myRole: "viewer" })];
    await ready();
    expect(chip("tag-1").getAttribute("draggable")).toBeNull();
    expect(chip("member-2").getAttribute("draggable")).toBeNull();
  });

  it("never starts a project move, and the move lock changes nothing", async () => {
    useUiStore.setState({ moveLocked: true });
    await ready();
    const dt = drag("tag-2");
    await act(async () => {
      fireEvent.dragOver(bar(1)!, { dataTransfer: dt });
      fireEvent.drop(bar(1)!, { dataTransfer: dt });
    });
    await waitFor(() => expect(addTag).toHaveBeenCalledTimes(1));
    expect(move).not.toHaveBeenCalled();
    expect(previewMove).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("moving a project the user can't reschedule", () => {
  const WARNING = "Only the project owner (Bea) or an admin can reschedule this project.";

  it("warns on a drag, names the owner, snaps back and writes nothing", async () => {
    projects = [project(3, "Gamma", { ownerId: 2, myRole: "editor" })];
    renderRoadmap();
    await waitFor(() => expect(bar(3)).toBeTruthy());
    const target = bar(3)!;
    target.setPointerCapture = () => {};
    const before = target.querySelector("[data-project-bar]")!.getAttribute("x");
    fireEvent.pointerDown(target, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(target, { clientX: 220, pointerId: 1 });
    fireEvent.pointerUp(target, { clientX: 220, pointerId: 1 });
    await waitFor(() => expect(toasts()).toEqual([WARNING]));
    expect(target.querySelector("[data-project-bar]")!.getAttribute("x")).toBe(before);
    expect(previewMove).not.toHaveBeenCalled();
    expect(move).not.toHaveBeenCalled();
  });

  it("warns on the arrow keys too", async () => {
    projects = [project(3, "Gamma", { ownerId: 2, myRole: "editor" })];
    renderRoadmap();
    await waitFor(() => expect(bar(3)).toBeTruthy());
    fireEvent.keyDown(bar(3)!, { key: "ArrowRight" });
    await waitFor(() => expect(toasts()).toEqual([WARNING]));
    expect(previewMove).not.toHaveBeenCalled();
  });

  it("says nothing on a plain click, which still opens the project", async () => {
    projects = [project(3, "Gamma", { ownerId: 2, myRole: "editor" })];
    renderRoadmap();
    await waitFor(() => expect(bar(3)).toBeTruthy());
    bar(3)!.setPointerCapture = () => {};
    fireEvent.pointerDown(bar(3)!, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerUp(bar(3)!, { clientX: 101, pointerId: 1 });
    expect(toasts()).toEqual([]);
  });

  it("shows the same warning in place of a bare 403 from the server", async () => {
    previewMove.mockRejectedValue(new ApiError(403, "Only the project owner or an admin can reschedule"));
    projects = [project(3, "Gamma", { ownerId: 2, myRole: "admin" })];
    renderRoadmap();
    await waitFor(() => expect(bar(3)).toBeTruthy());
    fireEvent.keyDown(bar(3)!, { key: "ArrowRight" });
    await waitFor(() => expect(toasts()).toEqual([WARNING]));
  });
});

/** The roadmap's scroll region, with a scroll position jsdom can hold. */
function region() {
  const el = screen.getByRole("region", { name: "Roadmap timeline" });
  const pos = { left: 500, top: 40 };
  Object.defineProperty(el, "scrollLeft", { configurable: true, get: () => pos.left, set: (v: number) => (pos.left = v) });
  Object.defineProperty(el, "scrollTop", { configurable: true, get: () => pos.top, set: (v: number) => (pos.top = v) });
  return pos;
}

function dragOn(target: Element, dx: number, dy = 0) {
  fireEvent.pointerDown(target, { button: 0, clientX: 300, clientY: 100, pointerId: 1 });
  fireEvent.pointerMove(target, { clientX: 300 + dx, clientY: 100 + dy, pointerId: 1 });
  fireEvent.pointerUp(target, { clientX: 300 + dx, clientY: 100 + dy, pointerId: 1 });
}

const lockButton = () => document.querySelector<HTMLButtonElement>("[data-move-lock]")!;
const timeline = () => screen.getByRole("list", { name: "Project timeline" });

describe("roadmap move lock", () => {
  beforeEach(() => useUiStore.setState({ moveLocked: useUiStore.getInitialState().moveLocked }));

  it("is locked by default, shown in the header pill, and offers no chain handles", async () => {
    await ready();
    const btn = lockButton();
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.textContent).toContain("Locked");
    expect(btn.parentElement?.className).toContain("rounded-2xl");
    expect(document.querySelector("[data-project-chain-handle]")).toBeNull();
  });

  it("scrolls the view when a project is dragged while locked, and never moves it", async () => {
    await ready();
    const pos = region();
    dragOn(bar(1)!, -120, -30);
    expect(pos).toEqual({ left: 620, top: 70 });
    // The click that ends the drag doesn't open the project.
    fireEvent.click(bar(1)!);
    expect(navigate).not.toHaveBeenCalled();
    expect(previewMove).not.toHaveBeenCalled();
    expect(move).not.toHaveBeenCalled();
    // A plain click still opens it.
    fireEvent.pointerDown(bar(1)!, { button: 0, clientX: 300, clientY: 100, pointerId: 1 });
    fireEvent.pointerUp(bar(1)!, { clientX: 301, clientY: 100, pointerId: 1 });
    fireEvent.click(bar(1)!);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("ignores the arrow keys while locked", async () => {
    await ready();
    fireEvent.keyDown(bar(1)!, { key: "ArrowRight" });
    expect(previewMove).not.toHaveBeenCalled();
  });

  it("scrolls on a drag across empty space", async () => {
    await ready();
    const pos = region();
    dragOn(timeline(), 60, 10);
    expect(pos).toEqual({ left: 440, top: 30 });
  });

  it("moves a dragged project once unlocked, while empty space still scrolls", async () => {
    await ready();
    fireEvent.click(lockButton());
    await waitFor(() => expect(lockButton().textContent).toContain("Unlocked"));
    expect(lockButton().getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelector("[data-project-chain-handle]")).toBeTruthy();

    const pos = region();
    dragOn(bar(1)!, 200);
    expect(pos.left).toBe(500); // the bar took the drag, not the view
    await waitFor(() => expect(previewMove).toHaveBeenCalledTimes(1));
    expect(previewMove.mock.calls[0]![0]).toBe(1);

    dragOn(timeline(), -80);
    expect(pos.left).toBe(580);

    // Locking again brings back scroll-on-drag.
    fireEvent.click(lockButton());
    await waitFor(() => expect(lockButton().textContent).toContain("Locked"));
    dragOn(bar(2)!, -50);
    expect(pos.left).toBe(630);
    expect(previewMove).toHaveBeenCalledTimes(1);
  });

  it("is not remembered: leaving the roadmap locks it again", async () => {
    const view = renderRoadmap();
    await waitFor(() => expect(lockButton()).toBeTruthy());
    fireEvent.click(lockButton());
    expect(useUiStore.getState().moveLocked).toBe(false);
    view.unmount();
    expect(useUiStore.getState().moveLocked).toBe(true);
    renderRoadmap();
    await waitFor(() => expect(lockButton().getAttribute("aria-pressed")).toBe("true"));
  });
});

describe("unscheduled phases on the roadmap", () => {
  const phase = (id: number, name: string, startDate: string | null, endDate: string | null) =>
    ({
      id,
      projectId: 1,
      name,
      description: "",
      orderIndex: id,
      startDate,
      endDate,
      unblockedAt: null,
      progress: { done: 0, total: 0, percent: null },
      isBlocked: false,
      waitingOn: [],
      waitingOnIds: [],
      waitingOnIndirectIds: [],
      escalation: "on_track",
      createdAt: "",
      updatedAt: "",
    }) as PhaseDTO;
  const list = (phases: PhaseDTO[]): PhaseListDTO => ({ phases, dependencies: [], tasks: [], progress: { done: 0, total: 0, percent: null } });

  it("draw nothing for a phase without dates, and appear once it is scheduled", async () => {
    vi.spyOn(endpoints, "phases").mockResolvedValue(list([phase(1, "Build", "2030-01-07", "2030-01-18"), phase(2, "Future", null, null)]));
    projects = [project(1, "Alpha")];
    useUiStore.setState({ expandedProjects: new Set([1]) });
    const { qc } = renderRoadmap();
    const group = await screen.findByRole("listitem", { name: "Phases of Alpha" });
    expect(within(group).getAllByRole("button")).toHaveLength(1);
    expect(group.textContent).toContain("Build");
    expect(timeline().textContent).not.toContain("Future");
    expect(document.body.textContent).not.toContain("Unscheduled");

    act(() => qc.setQueryData(phaseKeys.list(1), list([phase(1, "Build", "2030-01-07", "2030-01-18"), phase(2, "Future", "2030-02-04", "2030-02-15")])));
    await waitFor(() => expect(within(group).getAllByRole("button")).toHaveLength(2));
    expect(group.textContent).toContain("Future");
  });
});
