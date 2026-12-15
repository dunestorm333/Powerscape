// @vitest-environment jsdom
/*
 * The docked task panel lies over the phase canvas instead of taking room from it: opening it never
 * changes the width the canvas lays its phases out in (in Horizontal they wrap into lines by that
 * width), and what's under the panel stays reachable by scrolling. jsdom has no layout, so these
 * check what the browser lays out from: the canvas frame and scroller's classes and styles, which
 * grid cell the panel sits in, and the scroll room left for it.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type PhaseDTO, type PhaseListDTO, type ProjectDetailDTO, type TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { NO_FILTERS } from "../../lib/kanbanFilters";
import { LAYOUT_KEY } from "../../lib/phaseLayout";
import { DEFAULT_SHEET_WIDTH, SHEET_GAP } from "../../lib/sheetWidth";
import { PhaseCanvas } from "./PhaseCanvas";

/** The task the URL opens in the sheet (/projects/:id/tasks/:taskId), or none. */
let openTaskId: string | undefined;

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => (openTaskId === undefined ? {} : { taskId: openTaskId }),
  useSearch: () => ({}),
  useNavigate: () => () => Promise.resolve(),
}));

const PROJECT_ID = 7;

function phase(id: number, name: string): PhaseDTO {
  return {
    id,
    projectId: PROJECT_ID,
    name,
    description: "",
    orderIndex: id,
    startDate: "2030-01-07",
    endDate: "2030-01-18",
    unblockedAt: null,
    progress: { done: 0, total: 0, percent: null },
    isBlocked: false,
    waitingOn: [],
    waitingOnIds: [],
    waitingOnIndirectIds: [],
    escalation: "on_track",
    createdAt: "2030-01-01T00:00:00Z",
    updatedAt: "2030-01-01T00:00:00Z",
  };
}

const task: TaskDTO = {
  id: 11,
  projectId: PROJECT_ID,
  workspaceId: 1,
  phaseId: 1,
  parentId: null,
  linkRootId: null,
  linkedIds: [],
  blockedBy: [],
  blockedByPhases: [],
  blocking: [],
  orderIndex: 0,
  ownerId: 1,
  tagIds: [],
  keptTagIds: [],
  title: "Write the brief",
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
};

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
  mailConfigured: false,
  // Horizontal (rows) is an experimental layout.
  experimentalFeatures: true,
};

function detail(): ProjectDetailDTO {
  return {
    project: {
      id: PROJECT_ID,
      ownerId: 1,
      workspaceId: 1,
      name: "Launch",
      description: "",
      color: null,
      tagIds: [],
      primaryTagId: null,
      status: "active",
      startDate: "2030-01-01",
      predictedEndDate: "2030-12-31",
      actualStartDate: null,
      actualEndDate: null,
      isPinned: false,
      createdAt: "2030-01-01T00:00:00Z",
      updatedAt: "2030-01-01T00:00:00Z",
      myRole: "editor",
    },
    dependencies: [],
    members: [{ userId: 1, role: "editor", isOwner: true, displayName: "Me", email: "me@example.com", systemRole: "member", isWorkspaceAdmin: false }],
  };
}

function mockApi() {
  // Anything the canvas or the sheet asks for that isn't set up here just never answers.
  const all = endpoints as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const key of Object.keys(all)) {
    if (typeof all[key] === "function") vi.spyOn(all, key).mockImplementation(() => new Promise(() => {}));
  }
  vi.spyOn(endpoints, "me").mockResolvedValue(me);
  vi.spyOn(endpoints, "users").mockResolvedValue([me]);
  vi.spyOn(endpoints, "projects").mockResolvedValue({ projects: [], dependencies: [] });
  vi.spyOn(endpoints, "subscribers").mockResolvedValue([]);
  const list: PhaseListDTO = { phases: [phase(1, "Design"), phase(2, "Build")], dependencies: [], tasks: [task], progress: { done: 0, total: 1, percent: 0 } };
  vi.spyOn(endpoints, "phases").mockResolvedValue(list);
}

function renderCanvas() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  qc.setQueryData(["me"], me);
  const project = detail();
  // A fresh element each time, so a rerender reads the URL (openTaskId) again.
  const ui = () => (
    <QueryClientProvider client={qc}>
      <PhaseCanvas detail={project} filters={NO_FILTERS} onFiltersChange={() => {}} />
    </QueryClientProvider>
  );
  const view = render(ui());
  return { ...view, rerender: () => view.rerender(ui()) };
}

const frame = () => document.querySelector<HTMLElement>("[data-canvas-frame]")!;
const scroller = () => document.querySelector<HTMLElement>("[data-phase-layout]")!;
const sheet = () => screen.getByRole("dialog", { name: "Write the brief" });
/** What the browser lays the canvas out from: everything but the scroll room kept for the panel. */
const layoutInputs = () => ({
  frameClass: frame().className,
  frameWidth: frame().style.width,
  scrollerWidth: scroller().style.width,
  scrollerPadding: scroller().style.paddingRight,
  scrollerClass: scroller().className.replace(/overflow-x-\w+/, ""),
});

let innerWidth = 0;
beforeEach(() => {
  openTaskId = undefined;
  innerWidth = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1400 });
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = () => {};
  localStorage.clear();
  mockApi();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: innerWidth });
});

describe("the docked task panel", () => {
  it("lies over the canvas in Horizontal without changing what the phases are packed in", async () => {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ [me.id]: "rows" }));
    const view = renderCanvas();
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    expect(scroller().dataset.phaseLayout).toBe("rows");
    const closed = layoutInputs();
    expect(scroller().className).toContain("overflow-x-hidden");
    expect(document.querySelector("[data-sheet-clearance]")).toBeNull();

    openTaskId = String(task.id);
    view.rerender();
    await waitFor(() => expect(sheet()).toBeTruthy());

    // The canvas keeps its width and its padding (which the wrap and the schedule divider read).
    expect(layoutInputs()).toEqual(closed);
    // The panel shares the canvas's grid cell, at its right, above it: an overlay, not a column.
    expect(sheet().parentElement).toBe(frame().parentElement);
    expect(frame().parentElement!.className).toContain("grid");
    for (const cls of ["col-start-1", "row-start-1"]) {
      expect(frame().className).toContain(cls);
      expect(sheet().className).toContain(cls);
    }
    expect(sheet().className).toContain("justify-self-end");
    expect(sheet().className).toContain("z-20");
    expect(sheet().className).not.toContain("shrink-0");
    expect(sheet().style.width).toBe(`${DEFAULT_SHEET_WIDTH}px`);

    // What's under the panel can be scrolled clear of it: sideways room past the right edge (out of
    // the flow, so nothing wraps differently), and scroll padding for bringing a row into view.
    expect(scroller().className).toContain("overflow-x-auto");
    const clearance = scroller().querySelector<HTMLElement>(":scope > [data-sheet-clearance]")!;
    expect(clearance.className).toContain("absolute");
    expect(clearance.className).toContain("left-full");
    expect(clearance.style.width).toBe(`${DEFAULT_SHEET_WIDTH + SHEET_GAP}px`);
    expect(scroller().style.scrollPaddingRight).toBe(`${DEFAULT_SHEET_WIDTH + SHEET_GAP}px`);
    // The floating dock centres itself in the part the panel leaves uncovered.
    expect(frame().style.getPropertyValue("--sheet-inset")).toBe(`${DEFAULT_SHEET_WIDTH + SHEET_GAP}px`);

    openTaskId = undefined;
    view.rerender();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Write the brief" })).toBeNull());
    expect(layoutInputs()).toEqual(closed);
    expect(document.querySelector("[data-sheet-clearance]")).toBeNull();
    expect(frame().style.getPropertyValue("--sheet-inset")).toBe("0px");
  });

  it("leaves room in Vertical to scroll the last column a gap clear of it", async () => {
    openTaskId = String(task.id);
    renderCanvas();
    await waitFor(() => expect(sheet()).toBeTruthy());
    expect(scroller().dataset.phaseLayout).toBe("columns");
    const clearance = scroller().querySelector<HTMLElement>(":scope > [data-sheet-clearance]")!;
    // In the flow after the last column, less the gap before it: the canvas's own padding is untouched.
    expect(clearance.className).not.toContain("absolute");
    expect(clearance.style.width).toBe(`${DEFAULT_SHEET_WIDTH + SHEET_GAP - 20}px`);
    expect(scroller().style.paddingRight).toBe("");
    expect(sheet().className).toContain("justify-self-end");
  });

  it("still covers the whole view in a narrow window, with no scroll room kept for it", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
    openTaskId = String(task.id);
    renderCanvas();
    await waitFor(() => expect(sheet()).toBeTruthy());
    expect(sheet().className).toContain("absolute inset-0");
    expect(sheet().style.width).toBe("");
    expect(document.querySelector("[data-sheet-clearance]")).toBeNull();
    expect(frame().style.getPropertyValue("--sheet-inset")).toBe("0px");
  });
});
