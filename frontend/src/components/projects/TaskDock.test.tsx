// @vitest-environment jsdom
import type { PhaseDTO, TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { CanvasContext, type CanvasApi } from "./canvasContext";
import { TaskDock } from "./TaskDock";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => Promise.resolve(),
}));

/** A query client with the signed-in user and both tag lists already loaded. */
function queries(): QueryClient {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  qc.setQueryData(["me"], { id: 1, displayName: "Me" });
  qc.setQueryData(["tags"], []);
  qc.setQueryData(["tags", "personal"], []);
  return qc;
}

function withQueries(ui: ReactNode, qc = queries()) {
  return <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
}

const sub = { id: 2, parentId: 1, title: "Sub", status: "todo", tagIds: [], linkRootId: null, linkedIds: [] } as unknown as TaskDTO;

function showDock(over: Partial<CanvasApi> = {}) {
  const c = {
    canEdit: true,
    personal: false,
    backlog: false,
    teamBoard: false,
    drag: { kind: "subtask", taskId: sub.id, parentId: 1, phaseId: 10 },
    drop: null,
    setDrop: vi.fn(),
    endDrag: vi.fn(),
    findTask: (id: number) => (id === sub.id ? sub : undefined),
    tasks: [sub],
    phases: [],
    ownerName: () => "Someone",
    setPinned: vi.fn(),
    moveToBoard: vi.fn(),
    moveToBacklog: vi.fn(),
    archive: vi.fn(),
    eliminate: vi.fn(),
    ...over,
  } as unknown as CanvasApi;
  render(
    withQueries(
      <CanvasContext.Provider value={c}>
        <TaskDock />
      </CanvasContext.Provider>,
    ),
  );
  return c;
}

const target = (title: RegExp) => within(screen.getByRole("group", { name: "Task actions" })).getByTitle(title);
function dragOver(el: HTMLElement, ctrlKey = false): boolean {
  const ev = createEvent.dragOver(el, { dataTransfer: { dropEffect: "" }, ctrlKey });
  fireEvent(el, ev);
  return ev.defaultPrevented;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("dragging a sub-task onto the dock", () => {
  it("pins it from the Pin target", () => {
    const c = showDock();
    const pin = target(/^Pin:/);
    expect(dragOver(pin)).toBe(true);
    fireEvent.drop(pin);
    expect(c.setPinned).toHaveBeenCalledWith(sub, true);
  });

  it("moves it to Personal Board on the roadmap", () => {
    const c = showDock();
    const mine = target(/^Personal Board:/);
    expect(dragOver(mine)).toBe(true);
    fireEvent.drop(mine);
    expect(c.moveToBoard).toHaveBeenCalledWith(sub);
  });

  it("moves it to the backlog, the Team Board or the roadmap, and archives it, on its own", () => {
    const c = showDock({ moveToTeamBoard: vi.fn(), moveToRoadmap: vi.fn(), delegate: vi.fn() } as Partial<CanvasApi>);
    const calls: [RegExp, keyof CanvasApi][] = [
      [/^Backlog:/, "moveToBacklog"],
      [/^Team Board:/, "moveToTeamBoard"],
      [/^Archive:/, "archive"],
      [/^Delegate:/, "delegate"],
    ];
    for (const [title, action] of calls) {
      const el = target(title);
      expect(dragOver(el)).toBe(true);
      fireEvent.drop(el);
      expect(c[action]).toHaveBeenCalledWith(sub);
    }
  });

  it("dims and refuses the moves for a sub-task mirrored in a linked task's list", () => {
    const parent = { id: 1, parentId: null, title: "Parent", linkRootId: 9, linkedIds: [9] } as unknown as TaskDTO;
    const c = showDock({ tasks: [parent, sub] });
    for (const name of ["Backlog", "Archive", "Team Board"]) {
      const el = target(new RegExp(`^${name}: unlink`));
      expect(el.getAttribute("aria-disabled")).toBe("true");
      expect(el.className).toContain("opacity-35");
      expect(dragOver(el)).toBe(false);
      fireEvent.drop(el);
    }
    expect(c.moveToBacklog).not.toHaveBeenCalled();
    expect(c.archive).not.toHaveBeenCalled();
    // Acting on it where it is still works.
    expect(dragOver(target(/^Pin:/))).toBe(true);
  });

  it("eliminates it with Shift held over the Archive slot", () => {
    const c = showDock();
    expect(target(/^Archive:/).title).toContain("hold Shift to eliminate");
    // jsdom's drag events carry no modifier keys, so Shift is held with a key event and dropped straight away.
    fireEvent.keyDown(window, { key: "Shift", shiftKey: true });
    const eliminate = target(/^Eliminate:/);
    expect(eliminate.getAttribute("aria-disabled")).toBeNull();
    fireEvent.drop(eliminate);
    expect(c.eliminate).toHaveBeenCalledWith(sub, { confirm: false });
  });

  it("keeps Archive while Alt/Option or Ctrl is held, which don't swap it", () => {
    showDock();
    for (const key of [{ key: "Alt", altKey: true }, { key: "Control", ctrlKey: true }]) {
      fireEvent.keyDown(window, key);
      expect(target(/^Archive:/)).toBeTruthy();
      expect(within(screen.getByRole("group", { name: "Task actions" })).queryByTitle(/^Eliminate:/)).toBeNull();
    }
  });

  it("refuses Personal Board on the Personal Board itself", () => {
    const c = showDock({ personal: true });
    // the Personal Board's own target is there, greyed out, and takes no drop.
    const mine = target(/^Personal Board: you are here/);
    expect(mine.getAttribute("aria-disabled")).toBe("true");
    expect(dragOver(mine)).toBe(false);
    fireEvent.drop(mine);
    expect(c.moveToBoard).not.toHaveBeenCalled();
    expect(dragOver(target(/^Team Board:/))).toBe(true);
  });
});

const task = { id: 7, parentId: null, status: "todo", isBacklog: false, tagIds: [], linkRootId: null, linkedIds: [] } as unknown as TaskDTO;

/** A canvas with the given fields; every other action is a spy. */
function spyCanvas(over: Partial<CanvasApi>): CanvasApi {
  const base: Partial<CanvasApi> = {
    canEdit: true,
    personal: false,
    backlog: false,
    teamBoard: false,
    drag: null,
    drop: null,
    findTask: () => task,
    tasks: [task],
    phases: [],
    ownerName: () => "Someone",
    ...over,
  };
  const spies = new Map<string, ReturnType<typeof vi.fn>>();
  return new Proxy(base, {
    get: (t, k: string) => {
      if (k in t) return t[k as keyof CanvasApi];
      if (!spies.has(k)) spies.set(k, vi.fn());
      return spies.get(k);
    },
  }) as CanvasApi;
}

function showDockOn(over: Partial<CanvasApi>) {
  const c = spyCanvas(over);
  render(
    withQueries(
      <CanvasContext.Provider value={c}>
        <TaskDock />
      </CanvasContext.Provider>,
    ),
  );
  const dock = screen.getByRole("group", { name: "Task actions" });
  const targets = [...dock.querySelectorAll<HTMLElement>("[title]")];
  return { c, targets };
}

const LABELS = ["Pin", "Delegate", "Backlog", "Personal Board", "Team Board", "Roadmap", "Archive"];

const VIEWS: { name: string; flags: Partial<CanvasApi>; current: string }[] = [
  { name: "a project's focus view", flags: {}, current: "Roadmap" },
  { name: "Personal Board", flags: { personal: true }, current: "Personal Board" },
  { name: "the backlog", flags: { backlog: true }, current: "Backlog" },
  { name: "the Team Board", flags: { teamBoard: true }, current: "Team Board" },
];

describe("the dock on every view", () => {
  for (const view of VIEWS) {
    it(`shows every target in the same order on ${view.name}, with its own greyed out`, () => {
      const { targets } = showDockOn(view.flags);
      expect(targets.map((t) => t.textContent)).toEqual(LABELS);
      const current = targets.filter((t) => t.getAttribute("aria-current") === "page");
      expect(current.map((t) => t.textContent)).toEqual([view.current]);
      expect(current[0]!.getAttribute("aria-disabled")).toBe("true");
      expect(current[0]!.className).toContain("text-zinc-500");
      expect(current[0]!.title).toBe(`${view.current}: you are here`);
    });
  }

  it("keeps the boards a task can move to together in one group that is always open", () => {
    const { targets } = showDockOn({});
    const group = screen.getByRole("group", { name: "Move to" });
    // The label is the group's first child: MOVE in stacked letters, then an arrow.
    const [word, arrow] = [...group.firstElementChild!.children];
    expect([...word!.children].map((l) => l.textContent)).toEqual(["M", "O", "V", "E"]);
    expect(arrow!.tagName.toLowerCase()).toBe("svg");
    const inGroup = targets.filter((t) => group.contains(t)).map((t) => t.textContent);
    expect(inGroup).toEqual(["Backlog", "Personal Board", "Team Board", "Roadmap"]);
    expect(group.closest("[hidden]")).toBeNull();
    expect(screen.queryByRole("button", { name: /move to/i })).toBeNull();
  });

  it("ignores a task dropped on the open view's own target and takes it on another", () => {
    const { c, targets } = showDockOn({ personal: true, drag: { kind: "task", taskId: task.id } as CanvasApi["drag"] });
    const target = (label: string) => targets.find((t) => within(t).queryByText(label))!;

    fireEvent.drop(target("Personal Board"));
    expect(c.moveToBoard).not.toHaveBeenCalled();

    fireEvent.drop(target("Team Board"));
    expect(c.moveToTeamBoard).toHaveBeenCalledWith(task);
  });
});

// ---- What a drop would change, and the picker of destinations ------------------------------

const card = {
  id: 30,
  projectId: 50,
  phaseId: 500,
  parentId: null,
  ownerId: 1,
  title: "Card",
  status: "todo",
  isPinned: false,
  reminderAt: "2030-02-01T09:00",
  isBacklog: false,
  tagIds: [],
  linkRootId: null,
  linkedIds: [],
} as unknown as TaskDTO;

const ROADMAP_PROJECT = { id: 7, name: "Apollo", myRole: "editor", status: "active" };
const phaseOf = (id: number, projectId: number, name: string) =>
  ({ id, projectId, name, isBlocked: false, waitingOn: [] }) as unknown as PhaseDTO;
const epic = { ...card, id: 80, projectId: 7, phaseId: 71, title: "Epic", reminderAt: null } as TaskDTO;

/** A query client with the pickers' data loaded: Personal Board, the Team Board and one roadmap project. */
function pickerQueries(): QueryClient {
  const qc = queries();
  qc.setQueryData(["personal-project"], { project: { id: 50 } });
  qc.setQueryData(["team-board"], { project: { id: 60 } });
  qc.setQueryData(["phases", 50], { phases: [phaseOf(500, 50, "Today"), phaseOf(501, 50, "Later")], tasks: [], dependencies: [] });
  qc.setQueryData(["phases", 60], { phases: [phaseOf(600, 60, "Inbox")], tasks: [], dependencies: [] });
  qc.setQueryData(["projects", "list"], { projects: [ROADMAP_PROJECT], dependencies: [] });
  qc.setQueryData(["phases", 7], { phases: [phaseOf(70, 7, "Design"), phaseOf(71, 7, "Build")], tasks: [epic], dependencies: [] });
  return qc;
}

/** The dock while `dragged` is dragged: on the Personal Board unless `over` says otherwise. */
function dragCard(dragged: TaskDTO = card, tasks: TaskDTO[] = [dragged], over: Partial<CanvasApi> = { personal: true }) {
  const c = spyCanvas({
    drag: { kind: "task", taskId: dragged.id, phaseId: dragged.phaseId },
    findTask: (id: number) => tasks.find((t) => t.id === id),
    tasks,
    phases: [phaseOf(500, 50, "Today")],
    ownerName: () => "Me",
    ...over,
  });
  render(
    withQueries(
      <CanvasContext.Provider value={c}>
        <TaskDock />
      </CanvasContext.Provider>,
      pickerQueries(),
    ),
  );
  return c;
}

const picker = () => screen.queryByRole("dialog", { name: /^Move to .*: pick where$/ });
const hint = () => picker()!.querySelector("[data-picker-hint]")!.textContent;
/**
 * A dragover on `el`. jsdom's drag events carry no pointer position or modifier keys, so this is a
 * mouse event of that type, with the drag's data transfer added.
 */
function dragOn(el: Element, init: MouseEventInit = {}): boolean {
  const ev = new MouseEvent("dragover", { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(ev, "dataTransfer", { value: { dropEffect: "" } });
  fireEvent(el, ev);
  return ev.defaultPrevented;
}
const shiftOn = (el: Element) => dragOn(el, { shiftKey: true });

describe("the note of what a drop would change", () => {
  it("lists every loss for the card by the target it is over", () => {
    dragCard();
    dragOn(target(/^Backlog:/));
    const note = screen.getByRole("status");
    expect(note.textContent).toContain("Backlog: what changes");
    expect(note.textContent).toContain("Leaves the column “Today” on the Personal Board");
    expect(note.textContent).toContain("Its reminder is removed (backlog tasks have none)");
  });

  it("shows the note as the card comes close to a target, and hides it once it is far away", async () => {
    dragCard();
    const archive = target(/^Archive:/);
    archive.getBoundingClientRect = () =>
      ({ left: 500, right: 560, top: 700, bottom: 740, width: 60, height: 40, x: 500, y: 700, toJSON: () => ({}) }) as DOMRect;
    dragOn(document.body, { clientX: 530, clientY: 660 });
    expect(screen.getByRole("status").textContent).toContain("Taken off the board");
    dragOn(document.body, { clientX: 100, clientY: 100 });
    await waitFor(() => expect(screen.queryByText(/Archive: what changes/)).toBeNull());
  });

  it("says quietly when nothing is lost", () => {
    dragCard();
    dragOn(target(/^Pin:/));
    expect(screen.getByRole("status").textContent).toContain("Nothing is lost");
  });

  it("shows no note on the open view's own target", () => {
    dragCard();
    dragOn(target(/^Personal Board: you are here/));
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("the picker of destinations", () => {
  it("opens with Shift held over a board target and lists its columns", () => {
    // From the roadmap, so Personal Board is a target.
    dragCard(card, [card], {});
    dragOn(target(/^Personal Board:/));
    expect(picker()).toBeNull();
    shiftOn(target(/^Personal Board:/));
    const list = picker()!;
    expect(list.getAttribute("data-dock-picker")).toBe("mine");
    expect([...list.querySelectorAll("[data-picker-item]")].map((li) => li.textContent)).toEqual(["Today", "Later"]);
  });

  it("opens after the card is held over the target for a moment on a touch screen, without Shift", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("pointer: coarse"), media: query }));
    try {
      vi.useFakeTimers();
      dragCard();
      dragOn(target(/^Team Board:/));
      act(() => void vi.advanceTimersByTime(300));
      expect(picker()).toBeNull();
      act(() => void vi.advanceTimersByTime(300));
      expect(picker()!.getAttribute("data-dock-picker")).toBe("team");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("never opens from holding alone on a desktop: only Shift opens it there", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query }));
    try {
      vi.useFakeTimers();
      dragCard();
      dragOn(target(/^Team Board:/));
      act(() => void vi.advanceTimersByTime(2000));
      expect(picker()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("drops into a Team Board column", async () => {
    const move = vi.spyOn(endpoints, "moveTaskToTeamBoard").mockResolvedValue({ ...card, batchId: "b" });
    const c = dragCard();
    shiftOn(target(/^Team Board:/));
    const inbox = within(picker()!).getByTitle("Inbox");
    expect(dragOn(inbox)).toBe(true);
    fireEvent.drop(inbox);
    expect(c.endDrag).toHaveBeenCalled();
    await waitFor(() => expect(move).toHaveBeenCalledWith(card.id, { phaseId: 600 }));
  });

  it("drops on a roadmap phase through the project and phase columns", async () => {
    const move = vi.spyOn(endpoints, "moveTaskToRoadmap").mockResolvedValue({ ...card, batchId: "b" });
    dragCard();
    shiftOn(target(/^Roadmap:/));
    // A project only opens its phases; it takes no drop itself.
    expect(dragOn(within(picker()!).getByTitle("Apollo"))).toBe(false);
    const build = within(picker()!).getByTitle("Build");
    dragOn(build);
    expect(hint()).toContain("Leaves the column “Today” on the Personal Board");
    fireEvent.drop(build);
    await waitFor(() => expect(move).toHaveBeenCalledWith(card.id, { projectId: 7, phaseId: 71 }));
  });

  it("drops on a roadmap task to nest the card as its sub-task", async () => {
    const move = vi.spyOn(endpoints, "moveTaskToRoadmap").mockResolvedValue({ ...card, batchId: "m1" });
    const nest = vi
      .spyOn(endpoints, "nestTask")
      .mockResolvedValue({ task: card, batchId: "n1" } as Awaited<ReturnType<typeof endpoints.nestTask>>);
    dragCard();
    shiftOn(target(/^Roadmap:/));
    dragOn(within(picker()!).getByTitle("Apollo"));
    dragOn(within(picker()!).getByTitle("Build"));
    const epicRow = within(picker()!).getByTitle("Epic");
    dragOn(epicRow);
    expect(hint()).toContain("Its reminder is removed");
    expect(hint()).toContain("Becomes a sub-task of “Epic”");
    fireEvent.drop(epicRow);
    await waitFor(() => expect(nest).toHaveBeenCalledWith(card.id, { parentId: epic.id }));
    expect(move).toHaveBeenCalledWith(card.id, { projectId: 7, phaseId: 71 });
    expect(move.mock.invocationCallOrder[0]!).toBeLessThan(nest.mock.invocationCallOrder[0]!);
  });

  it("refuses to nest a card that has sub-tasks of its own, with a hint", () => {
    const move = vi.spyOn(endpoints, "moveTaskToRoadmap").mockResolvedValue({ ...card, batchId: "b" });
    const kid = { ...card, id: 31, parentId: card.id, title: "Kid" } as TaskDTO;
    dragCard(card, [card, kid]);
    shiftOn(target(/^Roadmap:/));
    dragOn(within(picker()!).getByTitle("Apollo"));
    dragOn(within(picker()!).getByTitle("Build"));
    const epicRow = within(picker()!).getByTitle(/^Epic: /);
    expect(epicRow.getAttribute("aria-disabled")).toBe("true");
    expect(dragOn(epicRow)).toBe(false);
    expect(hint()).toMatch(/has its own sub-tasks/);
    fireEvent.drop(epicRow);
    expect(move).not.toHaveBeenCalled();
  });

  it("closes when the drag ends", () => {
    const c = spyCanvas({ personal: true, drag: { kind: "task", taskId: card.id, phaseId: card.phaseId }, findTask: () => card, tasks: [card], phases: [] });
    const qc = pickerQueries();
    const ui = (api: CanvasApi) =>
      withQueries(
        <CanvasContext.Provider value={api}>
          <TaskDock />
        </CanvasContext.Provider>,
        qc,
      );
    const { rerender } = render(ui(c));
    shiftOn(target(/^Team Board:/));
    expect(picker()).not.toBeNull();
    rerender(ui(spyCanvas({ personal: true, drag: null, findTask: () => card, tasks: [card], phases: [] })));
    return waitFor(() => expect(picker()).toBeNull());
  });
});

describe("a dock too narrow for all its targets", () => {
  /** Makes the dock report that its targets overflow it until no more than `fits` targets show. */
  function narrow(fits: number) {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute("aria-label") !== "Task actions") return 0;
      const shown = this.querySelectorAll("[title]:not([aria-label='More targets'])").length;
      return shown > fits ? 1000 : 100;
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(200);
  }

  it("goes icon-only, then folds targets behind a More button, the open view's own first", () => {
    narrow(5);
    showDock({ drag: null });
    const dock = screen.getByRole("group", { name: "Task actions" });
    // On the roadmap, its own (greyed) Roadmap target folds first, then Archive.
    expect(within(dock).queryByTitle(/^Roadmap/)).toBeNull();
    expect(within(dock).queryByTitle(/^Archive/)).toBeNull();
    expect(within(dock).getByTitle(/^Team Board/)).toBeTruthy();
    expect(within(dock).getByRole("button", { name: "More targets" })).toBeTruthy();
    // Icon-only: the labels are kept for screen readers.
    expect(within(dock).getByText("Pin").className).toContain("sr-only");
  });

  it("opens the folded targets with their labels when a card is dragged onto More", () => {
    narrow(5);
    // A sub-task mirrored in a linked task's list can't be archived on its own.
    showDock({ tasks: [{ id: 1, parentId: null, title: "Parent", linkRootId: 9, linkedIds: [9] } as unknown as TaskDTO, sub] });
    fireEvent.dragOver(within(screen.getByRole("group", { name: "Task actions" })).getByRole("button", { name: "More targets" }), { dataTransfer: { dropEffect: "" } });
    const list = screen.getByRole("group", { name: "More targets" });
    const archive = within(list).getByTitle(/^Archive/);
    expect(within(archive).getAllByText("Archive")[0]!.className).not.toContain("sr-only");
    // The folded target refuses it as the dock's would.
    expect(archive.getAttribute("aria-disabled")).toBe("true");
    expect(dragOver(archive)).toBe(false);
  });
});
