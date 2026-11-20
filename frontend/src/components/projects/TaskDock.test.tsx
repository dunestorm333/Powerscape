// @vitest-environment jsdom
import type { TaskDTO } from "@powerscape/shared";
import { cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasContext, type CanvasApi } from "./canvasContext";
import { TaskDock } from "./TaskDock";

const sub = { id: 2, parentId: 1, title: "Sub", status: "todo" } as TaskDTO;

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
    setPinned: vi.fn(),
    moveToBoard: vi.fn(),
    moveToBacklog: vi.fn(),
    archive: vi.fn(),
    eliminate: vi.fn(),
    ...over,
  } as unknown as CanvasApi;
  render(
    <CanvasContext.Provider value={c}>
      <TaskDock />
    </CanvasContext.Provider>,
  );
  return c;
}

const target = (title: RegExp) => screen.getByTitle(title);
function dragOver(el: HTMLElement, altKey = false): boolean {
  const ev = createEvent.dragOver(el, { dataTransfer: { dropEffect: "" }, altKey });
  fireEvent(el, ev);
  return ev.defaultPrevented;
}

afterEach(cleanup);

describe("dragging a sub-task onto the dock", () => {
  it("pins it from the Pin target", () => {
    const c = showDock();
    const pin = target(/^Pin:/);
    expect(dragOver(pin)).toBe(true);
    fireEvent.drop(pin);
    expect(c.setPinned).toHaveBeenCalledWith(sub, true);
  });

  it("moves it to My board on the roadmap", () => {
    const c = showDock();
    const mine = target(/^My board:/);
    expect(dragOver(mine)).toBe(true);
    fireEvent.drop(mine);
    expect(c.moveToBoard).toHaveBeenCalledWith(sub);
  });

  it("dims and refuses the targets a sub-task has no action for", () => {
    const c = showDock();
    for (const name of ["Backlog", "Archive"]) {
      const el = target(new RegExp(`^${name}: not for sub-tasks`));
      expect(el.getAttribute("aria-disabled")).toBe("true");
      expect(el.className).toContain("opacity-35");
      expect(dragOver(el)).toBe(false);
      fireEvent.drop(el);
    }
    expect(c.moveToBacklog).not.toHaveBeenCalled();
    expect(c.archive).not.toHaveBeenCalled();
  });

  it("eliminates it with Alt/Option held over the Archive slot", () => {
    const c = showDock();
    // jsdom's drag events carry no modifier keys, so Alt is held with a key event and dropped straight away.
    fireEvent.keyDown(window, { key: "Alt", altKey: true });
    const eliminate = target(/^Eliminate:/);
    expect(eliminate.getAttribute("aria-disabled")).toBeNull();
    fireEvent.drop(eliminate);
    expect(c.eliminate).toHaveBeenCalledWith(sub, { confirm: false });
  });

  it("refuses My board on My board itself", () => {
    const c = showDock({ personal: true });
    // My board's own target is there, greyed out, and takes no drop.
    const mine = target(/^My board: you are here/);
    expect(mine.getAttribute("aria-disabled")).toBe("true");
    expect(dragOver(mine)).toBe(false);
    fireEvent.drop(mine);
    expect(c.moveToBoard).not.toHaveBeenCalled();
    expect(dragOver(target(/^Team board: not for sub-tasks/))).toBe(false);
  });
});

const task = { id: 7, parentId: null, status: "todo", isBacklog: false } as TaskDTO;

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
    <CanvasContext.Provider value={c}>
      <TaskDock />
    </CanvasContext.Provider>,
  );
  const dock = screen.getByRole("group", { name: "Task actions" });
  const targets = [...dock.querySelectorAll<HTMLElement>("[title]")];
  return { c, targets };
}

const LABELS = ["Pin", "Delegate", "Backlog", "My board", "Team board", "Roadmap", "Archive"];

const VIEWS: { name: string; flags: Partial<CanvasApi>; current: string }[] = [
  { name: "a project's focus view", flags: {}, current: "Roadmap" },
  { name: "My board", flags: { personal: true }, current: "My board" },
  { name: "the backlog", flags: { backlog: true }, current: "Backlog" },
  { name: "the Team board", flags: { teamBoard: true }, current: "Team board" },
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
    expect(inGroup).toEqual(["Backlog", "My board", "Team board", "Roadmap"]);
    expect(group.closest("[hidden]")).toBeNull();
    expect(screen.queryByRole("button", { name: /move to/i })).toBeNull();
  });

  it("ignores a task dropped on the open view's own target and takes it on another", () => {
    const { c, targets } = showDockOn({ personal: true, drag: { kind: "task", taskId: task.id } as CanvasApi["drag"] });
    const target = (label: string) => targets.find((t) => within(t).queryByText(label))!;

    fireEvent.drop(target("My board"));
    expect(c.moveToBoard).not.toHaveBeenCalled();

    fireEvent.drop(target("Team board"));
    expect(c.moveToTeamBoard).toHaveBeenCalledWith(task);
  });
});
