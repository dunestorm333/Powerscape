// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { startDragGhost, stopDragGhost } from "./dragGhost";

function dragEvent(type: string, init: { clientX?: number; clientY?: number; shiftKey?: boolean; buttons?: number } = {}) {
  const ev = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
  Object.assign(ev, { clientX: init.clientX ?? 0, clientY: init.clientY ?? 0, shiftKey: init.shiftKey ?? false, buttons: init.buttons ?? 0 });
  return ev;
}

function card() {
  const node = document.createElement("li");
  node.id = "card-1";
  node.setAttribute("data-task-row", "1");
  node.innerHTML = `<span data-card-title id="title-1">Write docs</span>`;
  node.getBoundingClientRect = () => ({ left: 100, top: 50, width: 300, height: 200, right: 400, bottom: 250, x: 100, y: 50, toJSON: () => ({}) });
  document.body.appendChild(node);
  return node;
}

function start(node: HTMLElement) {
  const setDragImage = vi.fn();
  const ev = Object.assign(dragEvent("dragstart", { clientX: 110, clientY: 60 }), { dataTransfer: { setDragImage } });
  startDragGhost(ev, node, false);
  return setDragImage;
}

const ghost = () => document.querySelector<HTMLElement>("[data-drag-ghost]");

afterEach(() => {
  stopDragGhost();
  document.body.innerHTML = "";
});

describe("startDragGhost", () => {
  it("hides the browser's drag image and shows a copy of the card at the pointer", () => {
    vi.useFakeTimers();
    const setDragImage = start(card());
    expect(setDragImage).toHaveBeenCalledOnce();
    // The stand-in image is an element in the page (Firefox ignores one that isn't), gone once the browser has its picture.
    const blank = setDragImage.mock.calls[0]![0] as HTMLElement;
    expect(blank.isConnected).toBe(true);
    vi.runAllTimers();
    expect(blank.isConnected).toBe(false);
    vi.useRealTimers();
    expect(ghost()).not.toBeNull();
    expect(ghost()!.style.transform).toBe("translate(100px, 50px)");
    expect(ghost()!.textContent).toContain("Write docs");
  });

  it("strips ids and data hooks from the copy so lookups still find the real card", () => {
    start(card());
    expect(document.querySelectorAll("#card-1")).toHaveLength(1);
    expect(document.querySelectorAll("[data-task-row]")).toHaveLength(1);
    expect(ghost()!.querySelector("[data-card-title]")).toBeNull();
  });

  it("follows the pointer and shrinks only while Shift is held", () => {
    start(card());
    document.dispatchEvent(dragEvent("dragover", { clientX: 300, clientY: 400 }));
    expect(ghost()!.style.transform).toBe("translate(290px, 390px)");
    expect(ghost()!.hasAttribute("data-shrunk")).toBe(false);

    document.dispatchEvent(dragEvent("dragover", { clientX: 310, clientY: 400, shiftKey: true }));
    expect(ghost()!.hasAttribute("data-shrunk")).toBe(true);
    // Set as a style with a CSS transition, so it shrinks without animation frames (Firefox mid-drag).
    const inner = ghost()!.firstElementChild as HTMLElement;
    expect(inner.style.transform).toBe("scale(0.12)");
    expect(inner.style.transition).toContain("transform");

    document.dispatchEvent(dragEvent("dragover", { clientX: 320, clientY: 400 }));
    expect(ghost()!.hasAttribute("data-shrunk")).toBe(false);
  });

  it("shrinks near the dock without Shift and grows again away from it", () => {
    const dock = document.createElement("div");
    dock.setAttribute("data-drag-shrink", "");
    dock.getBoundingClientRect = () => ({ left: 200, top: 700, width: 400, height: 60, right: 600, bottom: 760, x: 200, y: 700, toJSON: () => ({}) });
    document.body.appendChild(dock);
    start(card());

    document.dispatchEvent(dragEvent("dragover", { clientX: 400, clientY: 500 }));
    expect(ghost()!.hasAttribute("data-shrunk")).toBe(false);
    document.dispatchEvent(dragEvent("dragover", { clientX: 400, clientY: 660 })); // within the margin above it
    expect(ghost()!.hasAttribute("data-shrunk")).toBe(true);
    document.dispatchEvent(dragEvent("dragover", { clientX: 400, clientY: 730 })); // over it
    expect(ghost()!.hasAttribute("data-shrunk")).toBe(true);
    document.dispatchEvent(dragEvent("dragover", { clientX: 400, clientY: 500 }));
    expect(ghost()!.hasAttribute("data-shrunk")).toBe(false);
  });

  it("stays through mouse moves with the button held, which Firefox sends mid-drag", () => {
    start(card());
    document.dispatchEvent(dragEvent("mousemove", { clientX: 200, clientY: 200, buttons: 1 }));
    expect(ghost()).not.toBeNull();
  });

  it("is removed when the drag drops, ends, or a later mouse move shows it ended unseen", () => {
    for (const end of ["drop", "dragend", "mousemove"]) {
      start(card());
      document.dispatchEvent(dragEvent(end));
      expect(ghost(), end).toBeNull();
      document.body.innerHTML = "";
    }
  });
});
