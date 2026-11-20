// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LABEL_DEFAULT_W, LABEL_MAX_W, LABEL_MIN_W } from "../../lib/roadmapLabel";
import { LabelColumnHandle } from "./LabelColumnHandle";

afterEach(cleanup);

function show(props: Partial<Parameters<typeof LabelColumnHandle>[0]> = {}) {
  const handlers = { onResize: vi.fn(), onToggle: vi.fn(), onDragging: vi.fn() };
  render(<LabelColumnHandle width={300} collapsed={false} {...handlers} {...props} />);
  return { handle: screen.getByRole("separator", { name: "Resize project column" }), ...handlers };
}

describe("project column edge", () => {
  it("resizes as it is dragged, from where it started", () => {
    const { handle, onResize, onDragging } = show();
    handle.setPointerCapture = () => {};
    handle.hasPointerCapture = () => false;
    fireEvent.pointerDown(handle, { button: 0, clientX: 100, pointerId: 1 });
    expect(onDragging).toHaveBeenLastCalledWith(true);
    fireEvent.pointerMove(handle, { clientX: 160, pointerId: 1 });
    expect(onResize).toHaveBeenLastCalledWith(360);
    fireEvent.pointerUp(handle, { clientX: 160, pointerId: 1 });
    expect(onDragging).toHaveBeenLastCalledWith(false);
  });

  it("steps with the arrow keys, jumps with Home and End, and collapses with Enter", () => {
    const { handle, onResize, onToggle } = show();
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(onResize).toHaveBeenLastCalledWith(316);
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(onResize).toHaveBeenLastCalledWith(284);
    fireEvent.keyDown(handle, { key: "Home" });
    expect(onResize).toHaveBeenLastCalledWith(LABEL_MIN_W);
    fireEvent.keyDown(handle, { key: "End" });
    expect(onResize).toHaveBeenLastCalledWith(LABEL_MAX_W);
    fireEvent.keyDown(handle, { key: "Enter" });
    expect(onToggle).toHaveBeenCalled();
  });

  it("resets to the default width on a double-click", () => {
    const { handle, onResize } = show();
    fireEvent.doubleClick(handle);
    expect(onResize).toHaveBeenLastCalledWith(LABEL_DEFAULT_W);
  });

  it("states its range for assistive tech", () => {
    const { handle } = show();
    expect(handle.getAttribute("aria-valuenow")).toBe("300");
    expect(handle.getAttribute("aria-valuemin")).toBe(String(LABEL_MIN_W));
  });
});
