// @vitest-environment jsdom
/*
 * Phase 6.22: clicking a card's description opens the task sheet at its description
 * (?section=description), which the sheet scrolls to and lights briefly, as a comment opened from
 * the card's comment line is (?comment=).
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useUiStore } from "../../stores/uiStore";
import { sheetSearch } from "./canvasContext";
import { HIGHLIGHT_MS } from "./TaskComments";
import { useDescriptionHighlight } from "./TaskSheet";

function Description({ taskId }: { taskId: number }) {
  const { descriptionRef, descriptionLit } = useDescriptionHighlight(taskId);
  return <div ref={descriptionRef} data-testid="description" data-highlighted={descriptionLit ? "" : undefined} />;
}

async function show(url: string) {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <Description taskId={7} /> }),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  render(<RouterProvider router={router} />);
  await screen.findByTestId("description");
  return { router, scroll };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the sheet's description highlight", () => {
  it("builds the sheet search for each target", () => {
    expect(sheetSearch("description")).toEqual({ comment: undefined, section: "description" });
    expect(sheetSearch(12)).toEqual({ comment: 12, section: undefined });
    expect(sheetSearch(undefined)).toEqual({ comment: undefined, section: undefined });
  });

  it("lights and scrolls to the description when opened at it, then fades", async () => {
    const { scroll } = await show("/?section=description");
    const box = screen.getByTestId("description");
    expect(box.hasAttribute("data-highlighted")).toBe(true);
    await act(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    expect(scroll).toHaveBeenCalledWith({ block: "center", behavior: "smooth" });
    await act(() => new Promise((r) => setTimeout(r, HIGHLIGHT_MS + 50)));
    expect(box.hasAttribute("data-highlighted")).toBe(false);
  });

  it("jumps and lights again on a repeat click while the sheet is already there", async () => {
    const { scroll } = await show("/?section=description");
    const box = screen.getByTestId("description");
    await act(() => new Promise((r) => setTimeout(r, HIGHLIGHT_MS + 50)));
    expect(box.hasAttribute("data-highlighted")).toBe(false);
    const before = scroll.mock.calls.length;

    act(() => useUiStore.getState().bumpSheetJump());
    expect(box.hasAttribute("data-highlighted")).toBe(true);
    await act(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    expect(scroll.mock.calls.length).toBe(before + 1);
  });

  it("does nothing when the sheet is opened without it", async () => {
    const { scroll } = await show("/");
    expect(screen.getByTestId("description").hasAttribute("data-highlighted")).toBe(false);
    expect(scroll).not.toHaveBeenCalled();
  });
});
