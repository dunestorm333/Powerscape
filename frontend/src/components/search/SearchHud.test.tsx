// @vitest-environment jsdom
/*
 * On a window too narrow for the full titlebar search box it folds into a magnifier
 * button. The button or a search hotkey unfolds and focuses it; Escape folds it, and a click
 * outside folds it only while the box is empty. Above the breakpoint the box always shows: small,
 * reading "Search", and as wide as its results panel while open.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SEARCH_COLLAPSE_BREAKPOINT } from "../../lib/responsive";
import { SearchHud } from "./SearchHud";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) => select({ location: { pathname: "/" } }),
}));
vi.mock("../../queries/useSearch", () => ({
  useSearch: () => ({ data: undefined, isFetching: false, error: null, pending: false }),
}));

function atWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
}

/** Escape in the box; it folds once the key event is over, so let that timer run. */
function escape() {
  vi.useFakeTimers();
  fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
  // Still unfolded while the key event is handled, so the focus view behind sees focus in the box.
  expect(screen.queryByRole("combobox")).not.toBeNull();
  act(() => vi.runAllTimers());
  vi.useRealTimers();
}

const box = () => screen.queryByRole("combobox");
const toggle = () => screen.queryByRole("button", { name: "Search" });

afterEach(() => {
  cleanup();
  atWidth(1024);
});

describe("the titlebar search box", () => {
  it("shows the full box above the breakpoint", () => {
    atWidth(SEARCH_COLLAPSE_BREAKPOINT);
    render(<SearchHud />);
    expect(box()).not.toBeNull();
    expect(toggle()).toBeNull();
  });

  it("reads just Search, and grows to the results panel's width while open", () => {
    atWidth(SEARCH_COLLAPSE_BREAKPOINT);
    render(<SearchHud />);
    expect(box()!.getAttribute("placeholder")).toBe("Search");
    expect(box()!.getAttribute("aria-label")).toBe("Search tasks, tags, projects and phases");
    const root = box()!.closest("[data-esc-local]")!;
    expect(root.hasAttribute("data-search-open")).toBe(false);
    expect(root.className).toContain("w-full");
    fireEvent.focus(box()!);
    expect(root.hasAttribute("data-search-open")).toBe(true);
    expect(root.className).toContain("w-[min(28rem,calc(100vw-2rem))]");
    // The panel matches the box rather than being wider than it.
    expect(document.querySelector(".search-panel")!.className).toContain("w-full");
    escape();
    expect(root.className).toContain("w-full");
    expect(root.hasAttribute("data-search-open")).toBe(false);
  });

  it("folds into a button below it, which unfolds and focuses the box; Escape folds it again", () => {
    atWidth(SEARCH_COLLAPSE_BREAKPOINT - 1);
    render(<SearchHud />);
    expect(box()).toBeNull();
    fireEvent.click(toggle()!);
    expect(document.activeElement).toBe(box());
    expect(document.querySelector("[data-search-unfolded]")).not.toBeNull();

    fireEvent.change(box()!, { target: { value: "launch" } });
    escape();
    expect(box()).toBeNull();
    // The query is kept for the next time it unfolds.
    fireEvent.click(toggle()!);
    expect((box() as HTMLInputElement).value).toBe("launch");
  });

  it("unfolds on the search hotkeys", () => {
    atWidth(600);
    render(<SearchHud />);
    fireEvent.keyDown(document.body, { key: "/" });
    expect(document.activeElement).toBe(box());
    escape();
    expect(box()).toBeNull();
    fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
    expect(document.activeElement).toBe(box());
  });

  it("folds on a click outside only while the box is empty", () => {
    atWidth(600);
    render(<SearchHud />);
    fireEvent.click(toggle()!);
    fireEvent.change(box()!, { target: { value: "launch" } });
    fireEvent.pointerDown(document.body);
    expect(box()).not.toBeNull();

    fireEvent.change(box()!, { target: { value: "" } });
    fireEvent.focus(box()!);
    vi.useFakeTimers();
    fireEvent.pointerDown(document.body);
    act(() => vi.runAllTimers());
    vi.useRealTimers();
    expect(box()).toBeNull();
    expect(toggle()).not.toBeNull();
  });

  it("follows the window across the breakpoint", () => {
    atWidth(1200);
    render(<SearchHud />);
    expect(toggle()).toBeNull();
    act(() => {
      atWidth(700);
      window.dispatchEvent(new Event("resize"));
    });
    expect(toggle()).not.toBeNull();
  });
});
