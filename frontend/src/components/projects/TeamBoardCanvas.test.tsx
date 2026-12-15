// @vitest-environment jsdom
/*
 * The Team Board's canvas: the workspace's shared project, shown like Personal Board without phase links,
 * a date ruler or a Schedule action, while a roadmap project's canvas keeps them. jsdom has no
 * layout, so the browser stand-ins are the same as the chain tests'; the API is the real
 * `endpoints` object with each call spied.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type PhaseDTO, type PhaseListDTO, type ProjectDetailDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { hasReducedMotionListener, prefersReducedMotion } from "motion-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { NO_FILTERS } from "../../lib/kanbanFilters";
import { LAYOUT_KEY } from "../../lib/phaseLayout";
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
  backgroundUrl: null,
  backgroundEnabled: true,
  mailConfigured: false,
  experimentalFeatures: false,
};

function detail(): ProjectDetailDTO {
  return {
    project: {
      id: PROJECT_ID,
      ownerId: 1,
      workspaceId: 1,
      name: "Team Board",
      description: "",
      color: null,
      tagIds: [],
      primaryTagId: null,
      status: "active",
      startDate: "2000-01-01",
      predictedEndDate: "2099-12-31",
      actualStartDate: null,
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

function renderCanvas(teamBoard: boolean, filters = NO_FILTERS, user: MeDTO = me, onFiltersChange: (next: typeof NO_FILTERS) => void = () => {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  qc.setQueryData(["me"], user);
  return render(
    <QueryClientProvider client={qc}>
      <PhaseCanvas detail={detail()} teamBoard={teamBoard} filters={filters} onFiltersChange={onFiltersChange} />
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

describe("the Team Board canvas", () => {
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

describe("the user's board background", () => {
  const BACKGROUND = "/api/backgrounds/00000000-0000-0000-0000-000000000000.png";

  it("frosts the phases over it and keeps the board's accent", async () => {
    mockApi([phase(1, "General", "2000-01-01", null)]);
    renderCanvas(true, NO_FILTERS, { ...me, backgroundUrl: BACKGROUND });
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    const frame = document.querySelector("[data-canvas-frame]")!;
    // Set above the frame, so the task panel beside it is frosted too.
    expect(frame.parentElement!.hasAttribute("data-board-bg")).toBe(true);
    // The Team Board shows the app shell's background through; it draws none of its own.
    expect(frame.querySelector("[data-board-background]")).toBeNull();
    expect(frame.closest(".project-accent")).not.toBeNull();
  });

  it("is never drawn again by a project's canvas: the view is see-through over the app's background", async () => {
    mockApi([phase(1, "Design", "2030-01-07", "2030-01-18")]);
    renderCanvas(false, NO_FILTERS, { ...me, backgroundUrl: BACKGROUND });
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    expect(document.querySelector("[data-board-background]")).toBeNull();
    expect(document.querySelector("[data-board-bg]")).not.toBeNull();
  });

  it("is absent without one", async () => {
    mockApi([phase(1, "General", "2000-01-01", null)]);
    renderCanvas(true);
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    expect(document.querySelector("[data-board-bg]")).toBeNull();
    expect(document.querySelector("[data-board-background]")).toBeNull();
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

  it("unfolds the new-task form under the phase's header and folds it away again", async () => {
    mockApi([phase(1, "Design", "2030-01-07", "2030-01-18")]);
    renderCanvas(false);
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    expect(addButton().getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(addButton());
    // Inline in the phase, not a dialog over the board.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(form()).not.toBeNull();
    expect(document.querySelector('[data-phase-col="1"]')!.contains(form())).toBe(true);
    expect(addButton().getAttribute("aria-expanded")).toBe("true");
    expect(addButton().getAttribute("aria-controls")).toBe("add-task-1");
    expect(document.activeElement).toBe(screen.getByLabelText("Task title"));

    // Escape folds the form away and returns focus to the button that opened it.
    fireEvent.keyDown(screen.getByLabelText("Task title"), { key: "Escape" });
    await waitFor(() => expect(form()).toBeNull());
    expect(document.activeElement).toBe(addButton());
  });

  it("unfolds the same form for the n shortcut's column", async () => {
    mockApi([phase(1, "Design", "2030-01-07", "2030-01-18")]);
    renderCanvas(false);
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    act(() => useUiStore.getState().requestNewTask({ target: "1", atStart: false }));
    await waitFor(() => expect(form()).not.toBeNull());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText("Task title"));
    expect(useUiStore.getState().newTaskRequest).toBeNull();
  });

  it("opens the form at the left of the card strip in horizontal phases, not above it", async () => {
    // Horizontal is an experimental layout: opted in, with Horizontal chosen.
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ [me.id]: "rows" }));
    try {
      mockApi([phase(1, "Design", "2030-01-07", "2030-01-18")]);
      renderCanvas(false, NO_FILTERS, { ...me, experimentalFeatures: true });
      await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
      fireEvent.click(addButton());
      const strip = screen.getByRole("list", { name: "Design tasks" });
      expect(strip.firstElementChild!.contains(form())).toBe(true);
      expect(strip.firstElementChild!.hasAttribute("data-add-task-cell")).toBe(true);
      // The empty-phase placeholder makes way for the form.
      expect(screen.queryByText("No tasks yet")).toBeNull();
      expect(document.activeElement).toBe(screen.getByLabelText("Task title"));
    } finally {
      localStorage.removeItem(LAYOUT_KEY);
    }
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

describe("the Team Board's columns from projects", () => {
  const apollo = { id: 9, name: "Apollo", color: "#0ea5e9" };
  function fromProject(id: number, name: string, canEdit: boolean): PhaseDTO {
    return { ...phase(id, name, null, null), projectId: apollo.id, board: { project: apollo, canEdit } };
  }

  it("boxes each project's columns under its name and lets the viewer edit only where the project lets them", async () => {
    mockApi([
      { ...phase(1, "General", null, null), board: { project: null, canEdit: true } },
      fromProject(2, "Later", false),
      fromProject(3, "Ideas", true),
    ]);
    renderCanvas(true);
    await waitFor(() => expect(document.querySelector('[data-phase-col="3"]')).not.toBeNull());
    const col = (id: number) => document.querySelector<HTMLElement>(`[data-phase-col="${id}"]`)!;
    const group = screen.getByRole("region", { name: "Project Apollo" });
    // The project's phases sit in its box; a phase with no project sits in the board's own box.
    expect(group.contains(col(2)) && group.contains(col(3))).toBe(true);
    expect(col(1).closest("[data-phase-group]")).toBeNull();
    expect(screen.getByRole("region", { name: "Team Board phases" }).contains(col(1))).toBe(true);
    expect(within(group).getByRole("button", { name: "Apollo" })).toBeTruthy();
    // A read-only project's column takes no new tasks and can't be moved; an editable one can.
    expect(screen.queryByRole("button", { name: "Add task to Later" })).toBeNull();
    expect(screen.getByRole("button", { name: "Add task to Ideas" })).toBeTruthy();
    expect(col(2).querySelector("[title='Drag to reorder phases']")).toBeNull();
    expect(col(3).querySelector("[title='Drag to reorder phases']")).not.toBeNull();
    // Every project's column can be opened in its project, read-only ones included.
    expect(screen.getByRole("button", { name: "Actions for phase Later" })).toBeTruthy();
  });

  it("reorders a project's phase within its box by reordering it in the project, around its scheduled phases", async () => {
    mockApi([fromProject(2, "Later", true), fromProject(3, "Ideas", true)]);
    renderCanvas(true);
    await waitFor(() => expect(document.querySelector('[data-phase-col="3"]')).not.toBeNull());
    // The project itself: a scheduled phase between its two unscheduled ones.
    vi.mocked(endpoints.phases).mockResolvedValue({
      phases: [phase(2, "Later", null, null), phase(5, "Now", "2030-01-07", "2030-01-18"), phase(3, "Ideas", null, null)],
      dependencies: [],
      tasks: [],
      progress: { done: 0, total: 0, percent: null },
    });
    const reorder = vi.spyOn(endpoints, "reorderPhases").mockResolvedValue({} as never);
    fireEvent.click(screen.getByRole("button", { name: "Actions for phase Ideas" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Move left/ }));
    await waitFor(() => expect(reorder).toHaveBeenCalledWith(9, [3, 5, 2]));
  });

  it("takes a project's phase out of its project from the column menu", async () => {
    mockApi([fromProject(2, "Later", true), fromProject(3, "Ideas", true)]);
    renderCanvas(true);
    await waitFor(() => expect(document.querySelector('[data-phase-col="3"]')).not.toBeNull());
    const unlink = vi.spyOn(endpoints, "unlinkPhase").mockResolvedValue({ batchId: "b" } as never);
    fireEvent.click(screen.getByRole("button", { name: "Actions for phase Ideas" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Remove from Apollo/ }));
    await waitFor(() => expect(unlink).toHaveBeenCalledWith(3, {}));
  });

  it("offers each project as a filter that shows only its phases, beside the board's own", async () => {
    const board = [{ ...phase(1, "General", null, null), board: { project: null, canEdit: true } }, fromProject(2, "Later", true)];
    mockApi(board);
    renderCanvas(true);
    await waitFor(() => expect(document.querySelector('[data-phase-col="2"]')).not.toBeNull());
    const projects = screen.getAllByRole("group", { name: "Projects" })[0]!;
    expect(within(projects).getByRole("switch", { name: "Show projects" }).getAttribute("aria-checked")).toBe("true");
    expect(within(projects).getAllByRole("button").map((b) => b.textContent)).toEqual(["Apollo"]);
    cleanup();

    mockApi(board);
    renderCanvas(true, { ...NO_FILTERS, projectIds: [9] });
    await waitFor(() => expect(document.querySelector('[data-phase-col="2"]')).not.toBeNull());
    expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull();
  });

  it("hides every project's phases with the Projects toggle off, keeping the board's own", async () => {
    const board = [{ ...phase(1, "General", null, null), board: { project: null, canEdit: true } }, fromProject(2, "Later", true)];
    mockApi(board);
    const onFiltersChange = vi.fn();
    renderCanvas(true, NO_FILTERS, me, onFiltersChange);
    await waitFor(() => expect(document.querySelector('[data-phase-col="2"]')).not.toBeNull());
    fireEvent.click(screen.getAllByRole("switch", { name: "Show projects" })[0]!);
    expect(onFiltersChange).toHaveBeenCalledWith(expect.objectContaining({ hideProjects: true }));
    cleanup();

    mockApi(board);
    renderCanvas(true, { ...NO_FILTERS, hideProjects: true });
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    expect(document.querySelector('[data-phase-group]')).toBeNull();
    const projects = screen.getAllByRole("group", { name: "Projects" })[0]!;
    expect(within(projects).queryByRole("button", { name: "Apollo" })).toBeNull();
  });

  it("takes a project's phase out of its project when it is dragged out of the box", async () => {
    mockApi([fromProject(2, "Later", true), fromProject(3, "Ideas", true)]);
    renderCanvas(true);
    await waitFor(() => expect(document.querySelector('[data-phase-col="3"]')).not.toBeNull());
    const unlink = vi.spyOn(endpoints, "unlinkPhase").mockResolvedValue({ batchId: "b" } as never);
    const dataTransfer = { setData: () => {}, getData: () => "", setDragImage: () => {}, effectAllowed: "", dropEffect: "" };
    expect(document.querySelector("[data-leave-project]")).toBeNull();
    fireEvent.dragStart(document.querySelector('[data-phase-col="3"] [title="Drag to reorder phases"]')!, { dataTransfer });
    const zone = await waitFor(() => document.querySelector<HTMLElement>("[data-leave-project]")!);
    expect(zone.textContent).toContain("Drop here to take it out of Apollo");
    expect(zone.closest("[data-phase-group]")).toBeNull();
    fireEvent.dragOver(zone, { dataTransfer });
    fireEvent.drop(zone, { dataTransfer });
    await waitFor(() => expect(unlink).toHaveBeenCalledWith(3, {}));
  });

  it("deletes a project's phase, moving its tasks to another phase of the project by default or archiving them", async () => {
    mockApi([fromProject(2, "Later", true), fromProject(3, "Ideas", true)]);
    const list = (tasks: PhaseListDTO["tasks"]) => ({ phases: [fromProject(2, "Later", true), fromProject(3, "Ideas", true)], dependencies: [], tasks, progress: { done: 0, total: 0, percent: null } });
    vi.mocked(endpoints.phases).mockResolvedValue(list([{ id: 50, phaseId: 3, parentId: null, projectId: 9, title: "Moon base", description: "", status: "todo", ownerId: 1, priority: null, isPinned: false, reminderAt: null, linkRootId: null, linkedIds: [], orderIndex: 0, tagIds: [], blockedBy: [], blockedByPhases: [], blocks: [], latestComment: null, commentCount: 0 } as never]));
    renderCanvas(true);
    await waitFor(() => expect(document.querySelector('[data-phase-col="3"]')).not.toBeNull());
    const remove = vi.spyOn(endpoints, "deletePhase").mockResolvedValue({ batchId: "b", phaseChanges: [] } as never);
    fireEvent.click(screen.getByRole("button", { name: "Actions for phase Ideas" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Delete phase/ }));
    const dialog = await screen.findByRole("dialog", { name: /Delete “Ideas”/ });
    // Moving is the default: the form's own button, with the project's other phase picked.
    expect(within(dialog).getByRole("combobox")).toHaveProperty("value", "2");
    const archive = within(dialog).getByRole("checkbox", { name: /Archive its tasks instead/ });
    expect(archive).toHaveProperty("checked", false);
    expect(within(dialog).getByRole("button", { name: "Move tasks and delete" })).toBeTruthy();
    // Ticking the box archives them instead.
    fireEvent.click(archive);
    expect(within(dialog).getByRole("combobox")).toHaveProperty("disabled", true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive tasks and delete" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(3, { archiveTasks: true }));
  });

  it("archives a phase with its tasks after a confirmation that says it can be restored", async () => {
    mockApi([fromProject(2, "Later", true), fromProject(3, "Ideas", true)]);
    const list = (tasks: PhaseListDTO["tasks"]) => ({ phases: [fromProject(2, "Later", true), fromProject(3, "Ideas", true)], dependencies: [], tasks, progress: { done: 0, total: 0, percent: null } });
    vi.mocked(endpoints.phases).mockResolvedValue(list([{ id: 50, phaseId: 3, parentId: null, projectId: 9, title: "Moon base", description: "", status: "todo", ownerId: 1, priority: null, isPinned: false, reminderAt: null, linkRootId: null, linkedIds: [], orderIndex: 0, tagIds: [], blockedBy: [], blockedByPhases: [], blocks: [], latestComment: null, commentCount: 0 } as never]));
    renderCanvas(true);
    await waitFor(() => expect(document.querySelector('[data-phase-col="3"]')).not.toBeNull());
    const archive = vi.spyOn(endpoints, "archivePhase").mockResolvedValue({ batchId: "b", phaseChanges: [] } as never);
    fireEvent.click(screen.getByRole("button", { name: "Actions for phase Ideas" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Archive phase/ }));
    const dialog = await screen.findByRole("dialog", { name: /Archive “Ideas”/ });
    expect(dialog.textContent).toContain("its 1 task will be archived");
    expect(dialog.textContent).toContain("will be archived. You can undo this afterwards.");
    // Cancelling changes nothing.
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(archive).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Actions for phase Ideas" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Archive phase/ }));
    const again = await screen.findByRole("dialog", { name: /Archive “Ideas”/ });
    fireEvent.click(within(again).getByRole("button", { name: "Archive phase" }));
    await waitFor(() => expect(archive).toHaveBeenCalledWith(3));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("the floating filter card's heading", () => {
  it("sits at the top of the card, above a divider and the filters (the project focus view's title bar)", async () => {
    mockApi([phase(1, "Design", "2030-01-07", "2030-01-18")]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
    qc.setQueryData(["me"], me);
    render(
      <QueryClientProvider client={qc}>
        <PhaseCanvas detail={detail()} filters={NO_FILTERS} onFiltersChange={() => {}} heading={<span>Title bar</span>} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    const card = document.querySelector("[data-filter-bounds]")!;
    const row = screen.getByText("Title bar").parentElement!;
    expect(row.parentElement).toBe(card);
    expect(card.firstElementChild).toBe(row);
    expect(row.className).toContain("border-b");
    // With the project's title bar in it, the card wears the project's colour wash (index.css).
    expect(card.hasAttribute("data-project-card")).toBe(true);
  });

  it("is a plain filter card, without the project's colour, when there is no heading", async () => {
    mockApi([phase(1, "General", "2000-01-01", null)]);
    renderCanvas(true);
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    expect(document.querySelector("[data-filter-bounds]")!.hasAttribute("data-project-card")).toBe(false);
  });
});
