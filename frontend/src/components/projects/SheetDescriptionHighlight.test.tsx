// @vitest-environment jsdom
/*
 * Clicking a card's description opens the task sheet at its description
 * (?section=description), which the sheet scrolls to and lights briefly, as a comment opened from
 * the card's comment line is (?comment=).
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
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
    // Waits for the fade rather than a fixed HIGHLIGHT_MS + 50 (see the repeat-click test below).
    await waitFor(() => expect(box.hasAttribute("data-highlighted")).toBe(false), { timeout: HIGHLIGHT_MS + 3000 });
  }, HIGHLIGHT_MS + 8000);

  it("jumps and lights again on a repeat click while the sheet is already there", async () => {
    const { scroll } = await show("/?section=description");
    const box = screen.getByTestId("description");
    // Let the first jump settle: its scroll and its fade. The router renders outside act, so the fade's
    // timer starts at a moment the test can't see; a fixed HIGHLIGHT_MS + 50 wait lost that race on a
    // busy machine. Waiting for the outcomes instead holds however late the timer started.
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(box.hasAttribute("data-highlighted")).toBe(false), { timeout: HIGHLIGHT_MS + 3000 });

    act(() => useUiStore.getState().bumpSheetJump());
    expect(box.hasAttribute("data-highlighted")).toBe(true);
    // The jump's scroll was asked for before this frame, so it has run by the time this one does.
    await act(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    expect(scroll).toHaveBeenCalledTimes(2);
  }, HIGHLIGHT_MS + 8000);

  it("does nothing when the sheet is opened without it", async () => {
    const { scroll } = await show("/");
    expect(screen.getByTestId("description").hasAttribute("data-highlighted")).toBe(false);
    expect(scroll).not.toHaveBeenCalled();
  });
});
