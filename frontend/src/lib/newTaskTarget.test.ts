// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { newTaskRequestAtCursor, trackCursor } from "./newTaskTarget";

function board(columns: number[]): HTMLElement {
  const root = document.createElement("div");
  for (const id of columns) {
    const col = document.createElement("section");
    col.dataset.phaseCol = String(id);
    root.appendChild(col);
  }
  document.body.appendChild(root);
  return root;
}

function move(x: number, y: number) {
  document.dispatchEvent(new MouseEvent("pointermove", { clientX: x, clientY: y }));
}

describe("the n shortcut's new-task place", () => {
  let stop: (() => void) | undefined;
  afterEach(() => {
    stop?.();
    document.body.innerHTML = "";
  });

  it("goes to the first column's start when the pointer is off screen or nothing was tracked", () => {
    stop = trackCursor();
    board([3, 4]);
    expect(newTaskRequestAtCursor()).toEqual({ target: "3", atStart: true });
    move(-5, 10);
    expect(newTaskRequestAtCursor()).toEqual({ target: "3", atStart: true });
  });

  it("forgets the pointer once it leaves the window", () => {
    stop = trackCursor();
    board([3]);
    move(10, 10);
    document.dispatchEvent(new MouseEvent("mouseout", { relatedTarget: null }));
    expect(newTaskRequestAtCursor()).toEqual({ target: "3", atStart: true });
  });

  it("is the backlog on a page with the backlog's add button", () => {
    document.body.innerHTML = '<button data-add-task></button>';
    expect(newTaskRequestAtCursor()).toEqual({ target: "backlog", atStart: false });
  });

  it("is null on a page without a board", () => {
    expect(newTaskRequestAtCursor()).toBeNull();
  });
});
