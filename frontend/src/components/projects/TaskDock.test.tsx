// @vitest-environment jsdom
import type { TaskDTO } from "@powerscape/shared";
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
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
    showDock({ personal: true });
    expect(screen.queryByTitle(/^My board:/)).toBeNull();
    expect(dragOver(target(/^Team board: not for sub-tasks/))).toBe(false);
  });
});
