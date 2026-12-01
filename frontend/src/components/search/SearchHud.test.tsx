// @vitest-environment jsdom
/*
 * On a window too narrow for the full titlebar search box it folds into a magnifier
 * button. The button or a search hotkey unfolds and focuses it; Escape folds it, and a click
 * outside folds it only while the box is empty. Above the breakpoint the box always shows: small,
 * reading "Search", and as wide as its results panel while open; focused in a header with room
 * for it, it moves to the header's centre, and back when it closes.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SEARCH_COLLAPSE_BREAKPOINT } from "../../lib/responsive";
import { SearchHud } from "./SearchHud";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) => select({ location: { pathname: "/" } }),
}));
const useSearchMock = vi.hoisted(() => vi.fn((..._args: unknown[]) => ({ data: undefined, isFetching: false, error: null, pending: false })));
vi.mock("../../queries/useSearch", () => ({ useSearch: useSearchMock }));
vi.mock("../../hooks/useWorkspaceNavigation", () => ({ useOpenInWorkspace: () => (_ws: number | null | undefined, go: () => void) => go() }));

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
    fireEvent.focus(box()!);
    expect(root.hasAttribute("data-search-open")).toBe(true);
    // Outside a measurable header it stays anchored in its slot.
    expect(root.hasAttribute("data-search-centred")).toBe(false);
    // The panel matches the box rather than being wider than it.
    expect(document.querySelector(".search-panel")!.className).toContain("w-full");
    escape();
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

describe("centring the focused box", () => {
  /** A titlebar `width` wide whose left content ends at `leftEnd`, with notifications at its right. */
  function inHeader(width: number, leftEnd: number) {
    const rects: Record<string, [number, number]> = {
      header: [0, width],
      brand: [16, leftEnd],
      slot: [width - 16 - 64 - 8 - 160, width - 16 - 64 - 8],
      bell: [width - 16 - 64, width - 16],
    };
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const [left, right] = rects[this.dataset.part ?? ""] ?? [0, 0];
      return { left, right, width: right - left, top: 0, bottom: 40, height: 40, x: left, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    render(
      <header data-app-header data-part="header">
        <div data-part="brand" />
        <div>
          <div data-part="slot">
            <SearchHud />
          </div>
          <div data-part="bell" />
        </div>
      </header>,
    );
  }
  const root = () => box()!.closest("[data-esc-local]")!;

  afterEach(() => vi.restoreAllMocks());

  it("moves to the centre on focus when the header has room, and back on Escape", () => {
    atWidth(1400);
    inHeader(1400, 300);
    fireEvent.focus(box()!);
    expect(root().hasAttribute("data-search-centred")).toBe(true);
    // Centred, the panel is as wide as the box.
    expect(document.querySelector(".search-panel")!.className).not.toContain("min-w-[");
    escape();
    expect(root().hasAttribute("data-search-centred")).toBe(false);
  });

  it("stays anchored right when centring would cover the header's other content", () => {
    atWidth(1000);
    inHeader(1000, 400);
    fireEvent.focus(box()!);
    expect(root().hasAttribute("data-search-open")).toBe(true);
    expect(root().hasAttribute("data-search-centred")).toBe(false);
  });
});

describe("the completion filter", () => {
  const lastChips = () => useSearchMock.mock.calls.at(-1)![2] as { kind: string; label: string }[];
  const chip = (label: string) => screen.queryByRole("button", { name: `Remove ${label} from the filter` });

  it("turns a leading , or . into a removable Open or Complete chip", () => {
    atWidth(1200);
    render(<SearchHud />);
    fireEvent.focus(box()!);
    fireEvent.change(box()!, { target: { value: "." } });
    expect((box() as HTMLInputElement).value).toBe("");
    expect(chip("Complete")).not.toBeNull();
    expect(lastChips()).toEqual([expect.objectContaining({ kind: "completion", label: "Complete" })]);

    // The other key replaces it; the rest of what is typed stays the query.
    fireEvent.change(box()!, { target: { value: ",launch" } });
    expect((box() as HTMLInputElement).value).toBe("launch");
    expect(chip("Complete")).toBeNull();
    expect(chip("Open")).not.toBeNull();

    fireEvent.click(chip("Open")!);
    expect(chip("Open")).toBeNull();
    expect(lastChips()).toEqual([]);
  });

  it("keeps the kind prefix and takes the key after it, and undoes with backtick", () => {
    atWidth(1200);
    render(<SearchHud />);
    fireEvent.focus(box()!);
    fireEvent.change(box()!, { target: { value: "!." } });
    expect((box() as HTMLInputElement).value).toBe("!");
    expect(chip("Complete")).not.toBeNull();
    fireEvent.keyDown(box()!, { key: "`" });
    expect(chip("Complete")).toBeNull();
  });

  it("lists the keys in the panel's hints", () => {
    atWidth(1200);
    render(<SearchHud />);
    fireEvent.focus(box()!);
    expect(document.querySelector(".search-panel")!.textContent).toContain(", open · . complete");
  });
});
