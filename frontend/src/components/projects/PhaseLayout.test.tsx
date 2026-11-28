// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { LAYOUT_KEY, usePhaseLayout } from "../../lib/phaseLayout";
import { LayoutToggle } from "./LayoutToggle";
import { CanvasActionsMenu } from "./canvas/CanvasActionsMenu";

/**
 * The phase canvas's layout choice in a DOM: Auto following the
 * window as it is resized, a locked choice surviving the resize, the choice remembered per user,
 * and the toggle staying in the canvas toolbar for read-only viewers.
 */

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

function resizeWindow(width: number, height: number) {
  act(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
    window.dispatchEvent(new Event("resize"));
  });
}

afterEach(() => {
  cleanup();
  resizeWindow(1024, 768);
});

describe("layout state", () => {
  it("starts at Auto: rows (Horizontal) in a very wide window, columns (Vertical) otherwise", () => {
    resizeWindow(2560, 1440);
    const { result } = renderHook(() => usePhaseLayout(memoryStorage(), 1));
    expect(result.current).toMatchObject({ mode: "auto", layout: "rows" });
    resizeWindow(1920, 1080);
    expect(result.current).toMatchObject({ mode: "auto", layout: "columns" });
    resizeWindow(1440, 900);
    expect(result.current).toMatchObject({ mode: "auto", layout: "columns" });
    resizeWindow(390, 844);
    expect(result.current).toMatchObject({ mode: "auto", layout: "columns" });
  });

  it("once Auto is chosen, switches to rows only when the window is resized past the wide threshold", () => {
    resizeWindow(2560, 1440);
    const { result } = renderHook(() => usePhaseLayout(memoryStorage(), 1));
    act(() => result.current.setMode("auto"));
    expect(result.current.mode).toBe("auto");
    expect(result.current.layout).toBe("rows");
    resizeWindow(2199, 1300);
    expect(result.current.layout).toBe("columns");
    resizeWindow(2200, 1300);
    expect(result.current.layout).toBe("rows");
    resizeWindow(900, 900);
    expect(result.current.layout).toBe("columns");
  });

  it("follows orientation changes in Auto", () => {
    resizeWindow(2560, 1440);
    const { result } = renderHook(() => usePhaseLayout(memoryStorage(), 1));
    act(() => result.current.setMode("auto"));
    expect(result.current.layout).toBe("rows");
    act(() => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 2560 });
      window.dispatchEvent(new Event("orientationchange"));
    });
    expect(result.current.layout).toBe("columns");
  });

  it("keeps an explicit Horizontal or Vertical whatever the window does", () => {
    resizeWindow(2560, 1440);
    const { result } = renderHook(() => usePhaseLayout(memoryStorage(), 1));
    act(() => result.current.setMode("rows"));
    expect(result.current.layout).toBe("rows");
    resizeWindow(390, 844);
    expect(result.current.layout).toBe("rows");
    resizeWindow(1440, 900);
    expect(result.current.layout).toBe("rows");

    act(() => result.current.setMode("columns"));
    resizeWindow(2560, 1440);
    expect(result.current.layout).toBe("columns");
    resizeWindow(390, 844);
    expect(result.current.layout).toBe("columns");

    // Back to Auto: the window's shape decides again.
    act(() => result.current.setMode("auto"));
    expect(result.current.layout).toBe("columns");
  });

  it("remembers the choice per user and opens with it next time", () => {
    resizeWindow(2560, 1440);
    const storage = memoryStorage();
    const first = renderHook(() => usePhaseLayout(storage, 1));
    act(() => first.result.current.setMode("auto"));
    first.unmount();

    expect(renderHook(() => usePhaseLayout(storage, 1)).result.current).toMatchObject({ mode: "auto", layout: "rows" });
    expect(renderHook(() => usePhaseLayout(storage, 2)).result.current).toMatchObject({ mode: "auto", layout: "rows" });
  });

  it("falls back to Auto and still switches when storage is unavailable, throws or holds garbage", () => {
    resizeWindow(2560, 1440);
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    for (const storage of [undefined, throwing, memoryStorage({ [LAYOUT_KEY]: "{nope" })]) {
      const { result, unmount } = renderHook(() => usePhaseLayout(storage, 1));
      expect(result.current).toMatchObject({ mode: "auto", layout: "rows" });
      act(() => result.current.setMode("rows"));
      expect(result.current).toMatchObject({ mode: "rows", layout: "rows" });
      act(() => result.current.setMode("columns"));
      expect(result.current).toMatchObject({ mode: "columns", layout: "columns" });
      unmount();
    }
  });
});

describe("layout without experimental features", () => {
  it("is always Vertical, whatever was chosen or the window does, and restores the choice when turned back on", () => {
    resizeWindow(2560, 1440);
    const storage = memoryStorage({ [LAYOUT_KEY]: JSON.stringify({ 1: "rows" }) });
    const { result, rerender } = renderHook(({ on }) => usePhaseLayout(storage, 1, on), { initialProps: { on: false } });
    expect(result.current).toMatchObject({ mode: "columns", layout: "columns" });
    rerender({ on: true });
    expect(result.current).toMatchObject({ mode: "rows", layout: "rows" });
  });

  it("hides the layout toggle, in the pill and in the collapsed menu", () => {
    render(
      <CanvasActionsMenu
        personal={false}
        canEdit={false}
        showLayout={false}
        layoutMode="columns"
        changeLayoutMode={() => {}}
        expandable={false}
        descriptionsOpen={false}
        onToggleDescriptions={() => {}}
        onSchedule={() => {}}
        onAddPhase={() => {}}
        canAddPhase={false}
        chainsHidden={false}
        onChainsHiddenChange={() => {}}
      />,
    );
    expect(screen.queryByRole("radiogroup", { name: "Phase layout" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Canvas actions" }));
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Hide chains"]);
  });
});

describe("layout toggle icons", () => {
  it("draws horizontal bars for Horizontal and vertical bars for Vertical", () => {
    render(<LayoutToggle mode="auto" onChange={() => {}} />);
    const iconOf = (name: string) => screen.getByRole("radio", { name }).querySelector("svg")?.getAttribute("class") ?? "";
    expect(iconOf("Horizontal")).toMatch(/rows/);
    expect(iconOf("Vertical")).toMatch(/columns/);
  });
});

describe("layout toggle in read-only views", () => {
  const props = {
    layoutMode: "columns" as const,
    expandable: false,
    descriptionsOpen: false,
    onToggleDescriptions: () => {},
    onSchedule: () => {},
    onAddPhase: () => {},
    canAddPhase: false,
    chainsHidden: false,
    onChainsHiddenChange: () => {},
  };

  // Viewers, archived projects and phones all reach the toolbar with canEdit false; My board is `personal`.
  for (const personal of [false, true]) {
    it(`keeps the toggle working without editing actions${personal ? " on My board" : ""}`, () => {
      const changeLayoutMode = vi.fn();
      render(<CanvasActionsMenu {...props} personal={personal} canEdit={false} changeLayoutMode={changeLayoutMode} />);

      const toggle = screen.getByRole("radiogroup", { name: "Phase layout" });
      expect(within(toggle).getAllByRole("radio").map((r) => r.getAttribute("aria-label"))).toEqual(["Auto", "Horizontal", "Vertical"]);
      expect(within(toggle).getByRole("radio", { name: "Vertical" }).getAttribute("aria-checked")).toBe("true");
      fireEvent.click(within(toggle).getByRole("radio", { name: "Auto" }));
      expect(changeLayoutMode).toHaveBeenCalledWith("auto");

      expect(screen.queryByRole("button", { name: "Schedule" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Add phase" })).toBeNull();

      // The collapsed "…" menu (narrow canvases and phones) carries the same three modes.
      fireEvent.click(screen.getByRole("button", { name: "Canvas actions" }));
      const items = screen.getAllByRole("menuitem").map((i) => i.textContent);
      expect(items).toEqual(["Hide chains", "Auto", "Horizontal", "✓ Vertical"]);
      fireEvent.click(screen.getByRole("menuitem", { name: "Horizontal" }));
      expect(changeLayoutMode).toHaveBeenLastCalledWith("rows");
    });
  }

  it("leads with the Chains toggle, in the pill and in the collapsed menu", () => {
    const onChainsHiddenChange = vi.fn();
    const { rerender } = render(<CanvasActionsMenu {...props} personal={false} canEdit={false} changeLayoutMode={() => {}} onChainsHiddenChange={onChainsHiddenChange} />);
    const pill = screen.getByRole("group", { name: "Canvas actions" });
    const toggle = pill.querySelector<HTMLElement>("[data-chains-toggle]")!;
    expect(pill.firstElementChild).toBe(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggle);
    expect(onChainsHiddenChange).toHaveBeenCalledWith(true);
    rerender(<CanvasActionsMenu {...props} personal={false} canEdit={false} changeLayoutMode={() => {}} chainsHidden onChainsHiddenChange={onChainsHiddenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Canvas actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Show chains" }));
    expect(onChainsHiddenChange).toHaveBeenLastCalledWith(false);
  });

  it("shows the editing actions beside the toggle when the user can edit", () => {
    render(<CanvasActionsMenu {...props} personal={false} canEdit canAddPhase changeLayoutMode={() => {}} />);
    expect(screen.getByRole("radiogroup", { name: "Phase layout" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Schedule" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Add phase" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("disables Add phase for an editor, saying only the owner or an admin can add phases", () => {
    const onAddPhase = vi.fn();
    render(<CanvasActionsMenu {...props} personal={false} canEdit canAddPhase={false} onAddPhase={onAddPhase} changeLayoutMode={() => {}} />);
    const add = screen.getByRole("button", { name: /^Add phase\./ }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    expect(add.title).toBe("Only the project owner or an admin can add phases.");
    fireEvent.click(add);
    expect(onAddPhase).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Canvas actions" }));
    expect((screen.getByRole("menuitem", { name: "Add phase (owner or admin only)" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
