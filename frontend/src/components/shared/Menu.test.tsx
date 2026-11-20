// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Menu, useContextMenu, type MenuEntry } from "./Menu";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function rect(r: Partial<DOMRect>): DOMRect {
  const { left = 0, top = 0, width = 0, height = 0 } = r;
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

/** Gives the trigger button and the list sizes, since jsdom lays nothing out. */
function layout(button: Partial<DOMRect>) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute("role") === "menu") return rect({ width: 200, height: 150 });
    if (this.getAttribute("aria-haspopup") === "menu") return rect(button);
    return rect({});
  });
}

function items(onSelect = vi.fn()): MenuEntry[] {
  return [{ label: "First", onSelect }, "separator", { heading: "More" }, { label: "Off", disabled: true, onSelect }, { label: "Last", onSelect }];
}

describe("the button menu", () => {
  it("opens under its button, right-aligned, and focuses the first item", async () => {
    layout({ left: 300, top: 100, width: 20, height: 20 });
    render(<Menu label="Actions" trigger="…" items={items()} />);
    const button = screen.getByRole("button", { name: "Actions" });
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const menu = screen.getByRole("menu", { name: "Actions" });
    await waitFor(() => expect(menu.style.top).toBe("124px"));
    expect(menu.style.left).toBe("120px");
    expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: "First" }));
  });

  it("flips above its button when there is no room below", async () => {
    layout({ left: 300, top: window.innerHeight - 30, width: 20, height: 20 });
    render(<Menu label="Actions" trigger="…" items={items()} />);
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const menu = screen.getByRole("menu");
    await waitFor(() => expect(menu.style.top).toBe(`${window.innerHeight - 30 - 4 - 150}px`));
  });

  it("moves with the arrow keys, skipping disabled items, and chooses with a click", async () => {
    const onSelect = vi.fn();
    render(<Menu label="Actions" trigger="…" items={items(onSelect)} />);
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    const menu = screen.getByRole("menu");
    await waitFor(() => expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: "First" })));
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: "Last" }));
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(within(menu).getByRole("menuitem", { name: "First" }));
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Last" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Actions" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("closes on Escape, returning focus to the button, and on a click outside", async () => {
    render(<Menu label="Actions" trigger="…" items={items()} />);
    const button = screen.getByRole("button", { name: "Actions" });
    fireEvent.click(button);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    fireEvent.click(button);
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("toggles closed from its own button", async () => {
    render(<Menu label="Actions" trigger="…" items={items()} />);
    const button = screen.getByRole("button", { name: "Actions" });
    fireEvent.click(button);
    fireEvent.mouseDown(button);
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });
});

function Target({ list, enabled = true }: { list: MenuEntry[]; enabled?: boolean }) {
  const ctx = useContextMenu("Row actions", list, enabled);
  return (
    <div data-testid="target" onContextMenu={ctx.onContextMenu}>
      Row
      {ctx.menu}
    </div>
  );
}

describe("the context menu", () => {
  it("opens at the cursor with the same list, and closes on scroll", async () => {
    render(<Target list={items()} />);
    fireEvent.contextMenu(screen.getByTestId("target"), { clientX: 50, clientY: 70 });
    const menu = screen.getByRole("menu", { name: "Row actions" });
    await waitFor(() => expect(menu.style.left).toBe("50px"));
    expect(menu.style.top).toBe("70px");
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["First", "Off", "Last"]);
    fireEvent.scroll(document.body);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("leaves the browser's menu alone when disabled", () => {
    render(<Target list={items()} enabled={false} />);
    expect(fireEvent.contextMenu(screen.getByTestId("target"))).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
