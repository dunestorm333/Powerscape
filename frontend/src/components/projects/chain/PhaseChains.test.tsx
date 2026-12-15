// @vitest-environment jsdom
/*
 * Dragging a chain from a phase's handle onto another phase, end to end through the
 * real phase canvas (PhaseCanvas -> ChainHandle -> ChainDrag -> usePhaseShift -> the API), and
 * the compact links drawn for every dependency. The pure rules (which phases a chain can land on,
 * the rope, the routing) are covered in lib/chainDependencies.test.ts; this covers the wiring.
 *
 * jsdom has no layout, so the tests stand in for the browser in three places: `elementsFromPoint`
 * returns whatever the test says is under the pointer, `matchMedia` answers the reduced-motion
 * query, and ResizeObserver is a no-op. The API is the real `endpoints` object with each call
 * spied, so the canvas's own React Query hooks run unchanged.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type PhaseDependencyDTO, type PhaseDTO, type PhaseListDTO, type ProjectDetailDTO, type TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { hasReducedMotionListener, prefersReducedMotion } from "motion-dom";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { endpoints } from "../../../api/endpoints";
import { NO_FILTERS } from "../../../lib/kanbanFilters";
import { useUiStore } from "../../../stores/uiStore";
import { PhaseCanvas } from "../PhaseCanvas";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => ({}),
  useSearch: () => ({}),
  useNavigate: () => () => Promise.resolve(),
}));

// ---- Browser stand-ins ----------------------------------------------------------------------

/** What `document.elementsFromPoint` reports under the pointer. */
let underPointer: Element[] = [];
/**
 * Whether `prefers-reduced-motion: reduce` matches. Motion reads the media query once per module
 * and caches it, so the tests set its cached value too (`useReducedMotion` reads it on mount).
 */
let reducedMotion = false;
function setReducedMotion(on: boolean) {
  reducedMotion = on;
  hasReducedMotionListener.current = true;
  prefersReducedMotion.current = on;
}

function installBrowserStandIns() {
  document.elementsFromPoint = () => underPointer;
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes("prefers-reduced-motion") ? reducedMotion : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = () => {};
}

// ---- Fixtures --------------------------------------------------------------------------------

const PROJECT_ID = 7;

function phase(id: number, name: string, startDate: string, endDate: string, open = 0): PhaseDTO {
  return {
    id,
    projectId: PROJECT_ID,
    name,
    description: "",
    orderIndex: id,
    startDate,
    endDate,
    unblockedAt: null,
    // `open` tasks still to do: a predecessor with open work keeps its dependents waiting.
    progress: { done: 0, total: open, percent: open === 0 ? null : 0 },
    isBlocked: false,
    waitingOn: [],
    waitingOnIds: [],
    waitingOnIndirectIds: [],
    escalation: "on_track",
    createdAt: "2030-01-01T00:00:00Z",
    updatedAt: "2030-01-01T00:00:00Z",
  };
}

// Build overlaps Design, so making Build wait on Design pushes it and the confirmation shows.
const DESIGN = phase(1, "Design", "2030-01-07", "2030-01-18", 1);
const BUILD = phase(2, "Build", "2030-01-14", "2030-01-25");
const LAUNCH = phase(3, "Launch", "2030-02-04", "2030-02-08");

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

function detail(myRole: "admin" | "editor" | "viewer" = "editor"): ProjectDetailDTO {
  return {
    project: {
      id: PROJECT_ID,
      ownerId: 1,
      workspaceId: 1,
      name: "Alpha",
      description: "",
      color: "#6366f1",
      tagIds: [1],
      primaryTagId: 1,
      status: "active",
      startDate: "2030-01-07",
      predictedEndDate: "2030-06-28",
      actualStartDate: null,
      actualEndDate: null,
      isPinned: false,
      createdAt: "2030-01-01T00:00:00Z",
      updatedAt: "2030-01-01T00:00:00Z",
      myRole,
    },
    dependencies: [],
    members: [{ userId: 1, role: "admin", isOwner: true, displayName: "Me", email: "me@example.com", systemRole: "member", isWorkspaceAdmin: false }],
  };
}

const dep = (id: number, sourcePhaseId: number, targetPhaseId: number): PhaseDependencyDTO => ({ id, sourcePhaseId, targetPhaseId });

// ---- API ---------------------------------------------------------------------------------------

let phaseList: PhaseListDTO;
let addDependency: MockInstance<typeof endpoints.addPhaseDependency>;
let removeDependency: MockInstance<typeof endpoints.removePhaseDependency>;
let undo: MockInstance<typeof endpoints.undo>;

function mockApi() {
  // Anything the canvas asks for that a test doesn't set up just never answers.
  const all = endpoints as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const key of Object.keys(all)) {
    if (typeof all[key] === "function") vi.spyOn(all, key).mockImplementation(() => new Promise(() => {}));
  }
  vi.spyOn(endpoints, "me").mockResolvedValue(me);
  vi.spyOn(endpoints, "users").mockResolvedValue([me]);
  vi.spyOn(endpoints, "projects").mockResolvedValue({ projects: [], dependencies: [] });
  vi.spyOn(endpoints, "subscribers").mockResolvedValue([]);
  vi.spyOn(endpoints, "phases").mockImplementation(async () => phaseList);
  addDependency = vi.spyOn(endpoints, "addPhaseDependency").mockImplementation(async (phaseId, predecessorId) => {
    const dependency = dep(99, predecessorId, phaseId);
    phaseList = { ...phaseList, dependencies: [...phaseList.dependencies, dependency] };
    return { dependency, phaseChanges: [], reminderChanges: [], phases: [], exceedsProjectEnd: false, batchId: "batch-add" };
  });
  removeDependency = vi.spyOn(endpoints, "removePhaseDependency").mockImplementation(async (_phaseId, depId) => {
    // The server's list no longer has it when the canvas refetches.
    phaseList = { ...phaseList, dependencies: phaseList.dependencies.filter((d) => d.id !== depId) };
    return { phases: [], batchId: "batch-remove" };
  });
  undo = vi.spyOn(endpoints, "undo").mockResolvedValue({} as Awaited<ReturnType<typeof endpoints.undo>>);
}

/** As a project admin by default: adding and removing phase links is for those who reschedule. */
function renderCanvas(myRole: "admin" | "editor" | "viewer" = "admin") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  qc.setQueryData(["me"], me);
  return render(
    <QueryClientProvider client={qc}>
      <PhaseCanvas detail={detail(myRole)} filters={NO_FILTERS} onFiltersChange={() => {}} />
    </QueryClientProvider>,
  );
}

// ---- Driving the chain -------------------------------------------------------------------------

const column = (id: number) => document.querySelector<HTMLElement>(`[data-phase-col="${id}"]`)!;
const handle = (id: number) => document.querySelector<HTMLElement>(`[data-chain-handle="${id}"]`);
const chainSvg = () => document.querySelector("svg.fixed.z-\\[38\\]");

/** A few animation frames of the chain. */
async function frames(n = 3) {
  for (let i = 0; i < n; i++) await act(() => new Promise((r) => requestAnimationFrame(() => r(undefined))));
}

/** Presses the handle of `fromId` and moves over `over` (a phase id, or null for empty canvas). */
async function dragFrom(fromId: number, over: number | null) {
  fireEvent.pointerDown(handle(fromId)!, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
  underPointer = over === null ? [] : [column(over)];
  fireEvent.pointerMove(window, { clientX: 200, clientY: 40, pointerId: 1 });
  await frames();
}

async function release() {
  await act(async () => {
    fireEvent.pointerUp(window, { clientX: 200, clientY: 40, pointerId: 1 });
  });
}

const toasts = () => useUiStore.getState().toasts;

beforeEach(() => {
  installBrowserStandIns();
  underPointer = [];
  setReducedMotion(false);
  phaseList = { phases: [DESIGN, BUILD, LAUNCH], dependencies: [], tasks: [], progress: { done: 0, total: 1, percent: 0 } };
  useUiStore.setState({ toasts: [] });
  mockApi();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// ---- Tests -------------------------------------------------------------------------------------

describe("dragging a chain from a phase handle", () => {
  it("opens the confirmation making the dropped-on phase depend on the handle's, and links them on confirm", async () => {
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });

    await dragFrom(DESIGN.id, BUILD.id);
    // While held, the hovered phase shows what dropping would do.
    expect(within(column(BUILD.id)).getByText("Waits on Design")).toBeTruthy();
    await release();

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Make “Build” depend on “Design”?")).toBeTruthy();
    // The shift preview: Build moves to after Design ends.
    expect(within(dialog).getByRole("list", { name: "Phases and projects that move" }).textContent).toContain("Build");
    expect(addDependency).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Link and move 1 phase" }));
    await waitFor(() => expect(addDependency).toHaveBeenCalledTimes(1));
    // Dependent first, predecessor second: POST /api/phases/:dependent/dependencies { predecessorId }.
    expect(addDependency).toHaveBeenCalledWith(BUILD.id, DESIGN.id);

    // The same undo toast as the picker.
    await waitFor(() => expect(toasts().map((t) => t.message)).toContain("Build now waits for Design"));
    const toast = toasts().find((t) => t.message === "Build now waits for Design")!;
    expect(toast.action?.label).toBe("Undo");
    act(() => toast.action!.onClick());
    await waitFor(() => expect(undo).toHaveBeenCalledWith("batch-add"));
  });

  it("adds nothing when the confirmation is cancelled", async () => {
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    await dragFrom(DESIGN.id, BUILD.id);
    await release();
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(addDependency).not.toHaveBeenCalled();
  });

  it("adds nothing when the confirmation is dismissed with Esc", async () => {
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    await dragFrom(DESIGN.id, BUILD.id);
    await release();
    const dialog = await screen.findByRole("dialog");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(addDependency).not.toHaveBeenCalled();
  });

  it("drops the chain on Esc mid-drag: no confirmation, nothing added", async () => {
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    await dragFrom(DESIGN.id, BUILD.id);
    fireEvent.keyDown(window, { key: "Escape" });
    // Releasing over the phase after Esc no longer links.
    await release();
    await frames(40);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(addDependency).not.toHaveBeenCalled();
    expect(chainSvg()).toBeNull();
  });

  it("retracts on a drop on empty canvas", async () => {
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    await dragFrom(DESIGN.id, null);
    expect(chainSvg()).not.toBeNull();
    await release();
    await frames(40);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(addDependency).not.toHaveBeenCalled();
    expect(chainSvg()).toBeNull();
  });

  it("refuses the phase itself with the picker's reason", async () => {
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    await dragFrom(DESIGN.id, DESIGN.id);
    await release();
    await frames(5);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(addDependency).not.toHaveBeenCalled();
  });

  it("has no handle on an unscheduled phase, which says Unscheduled, but takes a chain from a scheduled one", async () => {
    const unscheduled = { ...LAUNCH, startDate: null, endDate: null };
    phaseList.phases = [DESIGN, BUILD, unscheduled];
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    expect(handle(LAUNCH.id)).toBeNull();
    expect(handle(DESIGN.id)).toBeTruthy();
    expect(within(column(LAUNCH.id)).getByText(/Unscheduled/)).toBeTruthy();
    await dragFrom(DESIGN.id, LAUNCH.id);
    expect(within(column(LAUNCH.id)).queryByText("it isn't scheduled yet")).toBeNull();
    await release();
    await frames(20);
    // Nothing has dates to move, so the link is made without a shift preview.
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(addDependency).toHaveBeenCalledWith(LAUNCH.id, DESIGN.id));
  });

  it("drops a chain on a task, which then waits on the phase, and refuses a task in the phase itself", async () => {
    const card = (id: number, phaseId: number): TaskDTO => ({
      id, projectId: PROJECT_ID, workspaceId: 1, phaseId, parentId: null, linkRootId: null, linkedIds: [], blockedBy: [], blockedByPhases: [], blocking: [],
      orderIndex: id, ownerId: me.id, tagIds: [], keptTagIds: [], title: `Task ${id}`, description: "", status: "todo", priority: null,
      reminderAt: null, isPinned: false, isBacklog: false, dueStatus: null, completedAt: null, commentCount: 0, hasUnreadComments: false,
      latestComment: null, createdAt: "", updatedAt: "",
    });
    phaseList = { ...phaseList, tasks: [card(11, DESIGN.id), card(12, BUILD.id)] };
    const addPhaseBlocker = vi.spyOn(endpoints, "addPhaseBlocker").mockImplementation(async () => card(12, BUILD.id));
    renderCanvas();
    await screen.findByText("Task 12");
    const cardEl = (id: number) => document.querySelector<HTMLElement>(`[data-card-id="${id}"]`)!;

    // A task in the phase the chain comes from can't wait on it.
    fireEvent.pointerDown(handle(DESIGN.id)!, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    underPointer = [cardEl(11)];
    fireEvent.pointerMove(window, { clientX: 200, clientY: 40, pointerId: 1 });
    await frames();
    await release();
    await frames(20);
    expect(addPhaseBlocker).not.toHaveBeenCalled();

    // A task in another phase can, without touching the phases' own links.
    fireEvent.pointerDown(handle(DESIGN.id)!, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    underPointer = [cardEl(12)];
    fireEvent.pointerMove(window, { clientX: 200, clientY: 40, pointerId: 1 });
    await frames();
    await release();
    await waitFor(() => expect(addPhaseBlocker).toHaveBeenCalledWith(12, DESIGN.id));
    expect(addDependency).not.toHaveBeenCalled();
    await waitFor(() => expect(toasts().map((t) => t.message)).toContain("“Task 12” now waits on the “Design” phase"));
  });

  it("dims a phase that already waits on the source, with the reason, and refuses the drop", async () => {
    phaseList.dependencies = [dep(5, DESIGN.id, BUILD.id)];
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    await dragFrom(DESIGN.id, BUILD.id);
    expect(within(column(BUILD.id)).getByText("already depends on Design")).toBeTruthy();
    // Other phases stay open targets.
    expect(within(column(LAUNCH.id)).queryByText(/depends on/)).toBeNull();
    await release();
    await frames(5);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(addDependency).not.toHaveBeenCalled();
  });

  it("dims a phase that would close a loop, with the reason, and refuses the drop", async () => {
    // Design -> Build -> Launch: a chain from Launch back to Design would loop.
    phaseList.dependencies = [dep(5, DESIGN.id, BUILD.id), dep(6, BUILD.id, LAUNCH.id)];
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    await dragFrom(LAUNCH.id, DESIGN.id);
    expect(within(column(DESIGN.id)).getByText("Launch already depends on this phase")).toBeTruthy();
    expect(within(column(BUILD.id)).getByText("Launch already depends on this phase")).toBeTruthy();
    await release();
    await frames(5);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(addDependency).not.toHaveBeenCalled();
  });

  it("gives viewers no handles", async () => {
    renderCanvas("viewer");
    await screen.findByRole("region", { name: "Phase Design" });
    expect(document.querySelectorAll("[data-chain-handle]")).toHaveLength(0);
  });

  it("gives editors a handle on every phase, with its tooltip", async () => {
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    for (const p of [DESIGN, BUILD, LAUNCH]) {
      expect(handle(p.id)?.getAttribute("title")).toBe("Drag to a phase or task that waits on this one");
    }
  });
});

describe("compact links", () => {
  /** Design -> Build (Design still has open work, so Build waits) and Build -> Launch (Build is empty, so done). */
  beforeEach(() => {
    phaseList.dependencies = [dep(5, DESIGN.id, BUILD.id), dep(6, BUILD.id, LAUNCH.id)];
  });

  it("draws one focusable link per dependency, in canvas order, with the waiting lock in its name", async () => {
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    const links = await screen.findAllByRole("button", { name: /waits on .*Link actions/ });
    expect(links.map((l) => l.getAttribute("aria-label"))).toEqual([
      "Build waits on Design (waiting). Link actions",
      "Launch waits on Build. Link actions",
    ]);
    // The waiting link carries a lock icon (not just a colour); the met one a chain link.
    expect(links[0]!.querySelector("svg.lucide-lock")).not.toBeNull();
    expect(links[1]!.querySelector("svg.lucide-lock")).toBeNull();
    // Reachable by keyboard: buttons in the tab order.
    for (const l of links) expect(l.tabIndex).toBe(0);
    links[0]!.focus();
    expect(document.activeElement).toBe(links[0]);
  });

  it("shows viewers the links, focusable but with no menu", async () => {
    renderCanvas("viewer");
    await screen.findByRole("region", { name: "Phase Design" });
    const links = await screen.findAllByRole("img", { name: /waits on/ });
    expect(links.map((l) => l.getAttribute("aria-label"))).toEqual(["Build waits on Design (waiting)", "Launch waits on Build"]);
    for (const l of links) expect(l.tabIndex).toBe(0);
    expect(screen.queryByRole("button", { name: /Link actions/ })).toBeNull();
  });

  it("shows editors the links with no menu: adding and removing one is for project admins", async () => {
    renderCanvas("editor");
    await screen.findByRole("region", { name: "Phase Design" });
    const links = await screen.findAllByRole("img", { name: /waits on/ });
    expect(links).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /Link actions/ })).toBeNull();
  });

  it("removes a link from its menu, with an Undo toast", async () => {
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    const link = await screen.findByRole("button", { name: "Build waits on Design (waiting). Link actions" });
    fireEvent.click(link);
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText("Build waits on Design")).toBeTruthy();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Remove link" }));

    await waitFor(() => expect(removeDependency).toHaveBeenCalledWith(BUILD.id, 5));
    await waitFor(() => expect(toasts().map((t) => t.message)).toContain("Build no longer waits for Design"));
    const toast = toasts().find((t) => t.message === "Build no longer waits for Design")!;
    act(() => toast.action!.onClick());
    await waitFor(() => expect(undo).toHaveBeenCalledWith("batch-remove"));
  });

  it("opens the link menu from a focused link", async () => {
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    const link = await screen.findByRole("button", { name: "Launch waits on Build. Link actions" });
    // A native <button>, so Enter and Space open it; jsdom doesn't synthesise that click itself.
    expect(link.tagName).toBe("BUTTON");
    link.focus();
    expect(document.activeElement).toBe(link);
    fireEvent.click(link);
    expect(await screen.findByRole("menuitem", { name: "Remove link" })).toBeTruthy();
  });
});

describe("reduced motion", () => {
  it("draws the dragged chain straight, with no sag", async () => {
    setReducedMotion(true);
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    await dragFrom(DESIGN.id, null);
    await frames(5);
    const angles = [...chainSvg()!.querySelectorAll("g[transform]")].map((g) => Number(/rotate\(([^)]+)\)/.exec(g.getAttribute("transform")!)![1]));
    expect(angles.length).toBeGreaterThan(2);
    // Every link lies along the one line from the handle to the pointer.
    expect(Math.max(...angles) - Math.min(...angles)).toBeLessThan(1e-6);
    await release();
  });

  it("removes the chain on the next frame instead of reeling it back", async () => {
    setReducedMotion(true);
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    await dragFrom(DESIGN.id, null);
    await release();
    await frames(2);
    expect(chainSvg()).toBeNull();
  });

  it("swaps a connected chain for the link straight away", async () => {
    setReducedMotion(true);
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    await dragFrom(DESIGN.id, BUILD.id);
    await release();
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Link and move 1 phase" }));
    await waitFor(() => expect(addDependency).toHaveBeenCalledWith(BUILD.id, DESIGN.id));
    await frames(2);
    expect(chainSvg()).toBeNull();
  });

  it("offers to break a link while the pointer is anywhere on its chain", async () => {
    phaseList.dependencies = [dep(5, DESIGN.id, LAUNCH.id)];
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    const hit = await waitFor(() => {
      const el = document.querySelector('[data-chain-hit="5"]');
      expect(el).toBeTruthy();
      return el!;
    });
    const glyph = () => screen.getByRole("button", { name: /Launch waits on Design/ });
    expect(glyph().querySelector(".lucide-unlink")).toBeNull();
    fireEvent.pointerEnter(hit);
    await waitFor(() => expect(glyph().querySelector(".lucide-unlink")).toBeTruthy());
    // It stays a moment after the pointer leaves the chain, long enough to reach the glyph.
    fireEvent.pointerLeave(hit);
    expect(glyph().querySelector(".lucide-unlink")).toBeTruthy();
    fireEvent.mouseEnter(glyph().closest("div.group")!);
    await new Promise((r) => setTimeout(r, 800));
    expect(glyph().querySelector(".lucide-unlink")).toBeTruthy();
  });

  it("shows a task chain's break button while the pointer is anywhere on the chain", async () => {
    const card = (id: number, phaseId: number, over: Partial<TaskDTO> = {}): TaskDTO => ({
      id, projectId: PROJECT_ID, workspaceId: 1, phaseId, parentId: null, linkRootId: null, linkedIds: [], blockedBy: [], blockedByPhases: [], blocking: [],
      orderIndex: id, ownerId: me.id, tagIds: [], keptTagIds: [], title: `Task ${id}`, description: "", status: "todo", priority: null,
      reminderAt: null, isPinned: false, isBacklog: false, dueStatus: null, completedAt: null, commentCount: 0, hasUnreadComments: false,
      latestComment: null, createdAt: "", updatedAt: "", ...over,
    });
    const ref = { taskId: 11, title: "Task 11", done: false, projectId: PROJECT_ID, place: "roadmap" as const, available: true };
    phaseList = { ...phaseList, tasks: [card(11, DESIGN.id), card(12, BUILD.id, { blockedBy: [ref] })] };
    renderCanvas();
    await screen.findByText("Task 12");
    const hit = await waitFor(() => {
      const el = document.querySelector('[data-chain-hit="11>12"]');
      expect(el).toBeTruthy();
      return el!;
    });
    const glyph = () => screen.getByRole("button", { name: /“Task 12” waits on “Task 11”/ }).querySelector("span")!;
    expect(glyph().className).toContain("opacity-0");
    fireEvent.pointerEnter(hit);
    await waitFor(() => expect(glyph().className).toContain("opacity-100"));
  });

  it("removes a link without breaking it apart", async () => {
    setReducedMotion(true);
    phaseList.dependencies = [dep(5, DESIGN.id, BUILD.id)];
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    fireEvent.click(await screen.findByRole("button", { name: /Build waits on Design/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove link" }));
    await waitFor(() => expect(removeDependency).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("button", { name: /Build waits on Design/ })).toBeNull());
    // No flying chain pieces: the only fixed overlay would be ChainBreak's.
    expect(document.querySelectorAll("body > svg")).toHaveLength(0);
  });

  it("without reduced motion, a removed link breaks apart", async () => {
    phaseList.dependencies = [dep(5, DESIGN.id, BUILD.id)];
    renderCanvas();
    await screen.findByRole("region", { name: "Phase Design" });
    fireEvent.click(await screen.findByRole("button", { name: /Build waits on Design/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove link" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Build waits on Design/ })).toBeNull());
    await frames(2);
    expect(document.querySelectorAll("body > svg").length).toBeGreaterThan(0);
  });
});
