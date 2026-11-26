// @vitest-environment jsdom
/*
 * The Team board's canvas: the workspace's shared project, shown like My board without phase links,
 * a date ruler or a Schedule action, while a roadmap project's canvas keeps them. jsdom has no
 * layout, so the browser stand-ins are the same as the chain tests'; the API is the real
 * `endpoints` object with each call spied.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type PhaseDTO, type PhaseListDTO, type ProjectDetailDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { hasReducedMotionListener, prefersReducedMotion } from "motion-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { NO_FILTERS } from "../../lib/kanbanFilters";
import { useUiStore } from "../../stores/uiStore";
import { PhaseCanvas } from "./PhaseCanvas";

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

function phase(id: number, name: string, startDate: string | null, endDate: string | null): PhaseDTO {
  return {
    id,
    projectId: PROJECT_ID,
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
    createdAt: "2030-01-01T00:00:00Z",
    updatedAt: "2030-01-01T00:00:00Z",
  };
}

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
  notificationSettings: { ...NOTIFICATION_SETTING_DEFAULTS, overdueAfterHours: 0 },
  notificationOverrides: {},
  notificationTemplate: { ...NOTIFICATION_SETTING_DEFAULTS },
  pendingEmailChange: null,
  mailConfigured: false,
};

function detail(): ProjectDetailDTO {
  return {
    project: {
      id: PROJECT_ID,
      ownerId: 1,
      workspaceId: 1,
      name: "Team board",
      description: "",
      color: null,
      tagIds: [],
      primaryTagId: null,
      status: "active",
      startDate: "2000-01-01",
      predictedEndDate: "2099-12-31",
      actualEndDate: null,
      isPinned: false,
      createdAt: "2030-01-01T00:00:00Z",
      updatedAt: "2030-01-01T00:00:00Z",
      myRole: "editor",
    },
    dependencies: [],
    members: [
      { userId: 1, role: "editor", isOwner: false, displayName: "Me", email: "me@example.com", systemRole: "member", isWorkspaceAdmin: false },
      { userId: 2, role: "editor", isOwner: false, displayName: "Bob", email: "bob@example.com", systemRole: "member", isWorkspaceAdmin: false },
    ],
  };
}

function mockApi(phases: PhaseDTO[]) {
  // Anything the canvas asks for that a test doesn't set up just never answers.
  const all = endpoints as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const key of Object.keys(all)) {
    if (typeof all[key] === "function") vi.spyOn(all, key).mockImplementation(() => new Promise(() => {}));
  }
  vi.spyOn(endpoints, "me").mockResolvedValue(me);
  vi.spyOn(endpoints, "users").mockResolvedValue([me]);
  vi.spyOn(endpoints, "projects").mockResolvedValue({ projects: [], dependencies: [] });
  vi.spyOn(endpoints, "subscribers").mockResolvedValue([]);
  const list: PhaseListDTO = { phases, dependencies: [], tasks: [], progress: { done: 0, total: 0, percent: null } };
  vi.spyOn(endpoints, "phases").mockResolvedValue(list);
}

function renderCanvas(teamBoard: boolean) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  qc.setQueryData(["me"], me);
  return render(
    <QueryClientProvider client={qc}>
      <PhaseCanvas detail={detail()} teamBoard={teamBoard} filters={NO_FILTERS} onFiltersChange={() => {}} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  installBrowserStandIns();
  underPointer = [];
  setReducedMotion(false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the Team board canvas", () => {
  it("has no phase links, schedule action, dates or subscribers, but still adds phases", async () => {
    mockApi([phase(1, "General", "2000-01-01", null), phase(2, "Doing", "2000-01-01", null)]);
    renderCanvas(true);
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    expect(document.querySelector("[data-chain-handle]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Schedule" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Add phase" }).length).toBeGreaterThan(0);
    expect(endpoints.subscribers).not.toHaveBeenCalled();
  });

  it("is what a roadmap project's canvas is not: there the phases can be linked and scheduled", async () => {
    mockApi([phase(1, "Design", "2030-01-07", "2030-01-18"), phase(2, "Build", "2030-01-21", "2030-01-25")]);
    renderCanvas(false);
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    expect(document.querySelector('[data-chain-handle="1"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: "Schedule" })).toBeTruthy();
  });
});

describe("adding a task to a phase", () => {
  const addButton = () => screen.getByRole("button", { name: "Add task to Design" });
  const form = () => screen.queryByRole("form", { name: "New task in Design" });

  it("is a round button in the phase's header, just before its link handle", async () => {
    mockApi([phase(1, "Design", "2030-01-07", "2030-01-18"), phase(2, "Build", "2030-01-21", "2030-01-25")]);
    renderCanvas(false);
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    const header = document.querySelector('[data-phase-col="1"] header')!;
    expect(header.contains(addButton())).toBe(true);
    expect(addButton().className).toContain("rounded-full");
    expect(addButton().getAttribute("title")).toBe("Add task to Design");
    const handle = header.querySelector('[data-chain-handle="1"]')!;
    expect(addButton().compareDocumentPosition(handle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("opens the new-task form in a dialog and closes it again", async () => {
    mockApi([phase(1, "Design", "2030-01-07", "2030-01-18")]);
    renderCanvas(false);
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    expect(addButton().getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(addButton());
    expect(screen.getByRole("dialog", { name: "New task in Design" })).toBeTruthy();
    expect(form()).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("Task title"));

    // Escape closes the dialog and returns focus to the button that opened it.
    fireEvent.keyDown(screen.getByLabelText("Task title"), { key: "Escape" });
    await waitFor(() => expect(form()).toBeNull());
    expect(document.activeElement).toBe(addButton());
  });

  it("opens the same dialog for the n shortcut's column", async () => {
    mockApi([phase(1, "Design", "2030-01-07", "2030-01-18")]);
    renderCanvas(false);
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    act(() => useUiStore.getState().requestNewTask({ target: "1", atStart: false }));
    await waitFor(() => expect(form()).not.toBeNull());
    expect(useUiStore.getState().newTaskRequest).toBeNull();
  });

  it("has no add button for a viewer", async () => {
    mockApi([phase(1, "Design", "2030-01-07", "2030-01-18")]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    qc.setQueryData(["me"], me);
    const d = detail();
    d.project.myRole = "viewer";
    render(
      <QueryClientProvider client={qc}>
        <PhaseCanvas detail={d} filters={NO_FILTERS} onFiltersChange={() => {}} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    expect(screen.queryByRole("button", { name: "Add task to Design" })).toBeNull();
  });
});
