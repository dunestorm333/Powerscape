// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { LAYOUT_KEY, usePhaseLayout } from "../../lib/phaseLayout";
import { CanvasActionsMenu } from "./PhaseCanvas";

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
  it("starts at Vertical even in a wide window, never at Auto", () => {
    resizeWindow(1440, 900);
    const { result } = renderHook(() => usePhaseLayout(memoryStorage(), 1));
    expect(result.current).toMatchObject({ mode: "vertical", layout: "vertical" });
  });

  it("once Auto is chosen, lands on Horizontal in a wide window, Vertical in a tall one and Horizontal when square", () => {
    resizeWindow(1440, 900);
    const { result } = renderHook(() => usePhaseLayout(memoryStorage(), 1));
    act(() => result.current.setMode("auto"));
    expect(result.current.mode).toBe("auto");
    expect(result.current.layout).toBe("horizontal");
    resizeWindow(390, 844);
    expect(result.current.layout).toBe("vertical");
    resizeWindow(900, 900);
    expect(result.current.layout).toBe("horizontal");
  });

  it("follows orientation changes in Auto", () => {
    resizeWindow(844, 390);
    const { result } = renderHook(() => usePhaseLayout(memoryStorage(), 1));
    act(() => result.current.setMode("auto"));
    expect(result.current.layout).toBe("horizontal");
    act(() => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
      window.dispatchEvent(new Event("orientationchange"));
    });
    expect(result.current.layout).toBe("vertical");
  });

  it("keeps an explicit Horizontal or Vertical whatever the window does", () => {
    resizeWindow(1440, 900);
    const { result } = renderHook(() => usePhaseLayout(memoryStorage(), 1));
    act(() => result.current.setMode("vertical"));
    expect(result.current.layout).toBe("vertical");
    resizeWindow(390, 844);
    expect(result.current.layout).toBe("vertical");
    resizeWindow(1440, 900);
    expect(result.current.layout).toBe("vertical");

    act(() => result.current.setMode("horizontal"));
    resizeWindow(390, 844);
    expect(result.current.layout).toBe("horizontal");

    // Back to Auto: the window's shape decides again.
    act(() => result.current.setMode("auto"));
    expect(result.current.layout).toBe("vertical");
  });

  it("remembers the choice per user and opens with it next time", () => {
    resizeWindow(1440, 900);
    const storage = memoryStorage();
    const first = renderHook(() => usePhaseLayout(storage, 1));
    act(() => first.result.current.setMode("auto"));
    first.unmount();

    expect(renderHook(() => usePhaseLayout(storage, 1)).result.current).toMatchObject({ mode: "auto", layout: "horizontal" });
    expect(renderHook(() => usePhaseLayout(storage, 2)).result.current).toMatchObject({ mode: "vertical", layout: "vertical" });
  });

  it("falls back to Vertical and still switches when storage is unavailable, throws or holds garbage", () => {
    resizeWindow(1440, 900);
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
      expect(result.current).toMatchObject({ mode: "vertical", layout: "vertical" });
      act(() => result.current.setMode("horizontal"));
      expect(result.current).toMatchObject({ mode: "horizontal", layout: "horizontal" });
      unmount();
    }
  });
});

describe("layout toggle in read-only views", () => {
  const props = {
    layoutMode: "vertical" as const,
    expandable: false,
    descriptionsOpen: false,
    onToggleDescriptions: () => {},
    onSchedule: () => {},
    onAddPhase: () => {},
    canAddPhase: false,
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
      expect(items).toEqual(["Auto", "Horizontal", "✓ Vertical"]);
      fireEvent.click(screen.getByRole("menuitem", { name: "Horizontal" }));
      expect(changeLayoutMode).toHaveBeenLastCalledWith("horizontal");
    });
  }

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
