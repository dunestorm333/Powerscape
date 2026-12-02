// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_FILTERS } from "../../lib/kanbanFilters";
import { BoardScopeContext } from "../../lib/boardScope";
import { tagKeys } from "../../queries/useTags";
import { KanbanFilters } from "./KanbanFilters";

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

describe("Kanban filter bar", () => {
  it("keeps the Completion toggle with the Tags and Members sections", () => {
    const qc = new QueryClient();
    qc.setQueryData(tagKeys.all, [{ id: 1, name: "Bug", color: "#ef4444" }]);
    const onChange = vi.fn();
    render(
      <QueryClientProvider client={qc}>
        <KanbanFilters value={NO_FILTERS} onChange={onChange} members={[{ id: 2, name: "Bea" }]} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole("search", { name: "Filter tasks" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Completion" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Tags" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Members" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Bug" }));
    expect(onChange).toHaveBeenCalledWith({ ...NO_FILTERS, tagIds: [1] });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenCalledWith({ ...NO_FILTERS, completion: "done" });
  });

  it("keeps hidden chains through Clear filters, and leaves the Chains toggle to the actions pill", () => {
    const qc = new QueryClient();
    const onChange = vi.fn();
    const value = { ...NO_FILTERS, completion: "open" as const, hideChains: true };
    render(
      <QueryClientProvider client={qc}>
        <KanbanFilters value={value} onChange={onChange} />
      </QueryClientProvider>,
    );
    expect(document.querySelector("[data-chains-toggle]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_FILTERS, hideChains: true });
  });

  it("draws tag chips in their tag's gradient, faded until selected", () => {
    const qc = new QueryClient();
    qc.setQueryData(tagKeys.all, [
      { id: 1, name: "Bug", color: "#ef4444" },
      { id: 2, name: "Docs", color: "#6366f1" },
    ]);
    render(
      <QueryClientProvider client={qc}>
        <KanbanFilters value={{ ...NO_FILTERS, tagIds: [1] }} onChange={() => {}} />
      </QueryClientProvider>,
    );
    const backdrop = (name: string) => screen.getByRole("button", { name }).querySelector<HTMLElement>("[data-tag-backdrop]")!;
    expect(backdrop("Bug").style.backgroundImage).toContain("linear-gradient(90deg");
    expect(backdrop("Bug").className).toContain("opacity-100");
    expect(screen.getByRole("button", { name: "Bug" }).style.color).toBe("rgb(255, 255, 255)");
    expect(backdrop("Docs").style.backgroundImage).toContain("linear-gradient(90deg");
    expect(backdrop("Docs").className).toContain("opacity-30");
  });

  it("draws member chips in their profile colour's gradient", () => {
    const qc = new QueryClient();
    qc.setQueryData(tagKeys.all, []);
    qc.setQueryData(["users"], [{ id: 2, displayName: "Bea", accentColor: "#10b981", isActive: true }]);
    render(
      <QueryClientProvider client={qc}>
        <KanbanFilters value={{ ...NO_FILTERS, memberIds: [2] }} onChange={() => {}} members={[{ id: 2, name: "Bea" }]} />
      </QueryClientProvider>,
    );
    const backdrop = screen.getByRole("button", { name: "Bea" }).querySelector<HTMLElement>("[data-tag-backdrop]")!;
    expect(backdrop.style.backgroundImage).toContain("linear-gradient(90deg");
    expect(backdrop.style.backgroundImage).toContain("rgb(16, 185, 129) 50%");
  });

  // jsdom has no layout, so these check the structure that keeps the bar on one row: every item in
  // one non-wrapping sideways scroller, and the popovers fixed so the scroller doesn't clip them.
  it("keeps the toggle, the chips and Clear filters on one row that scrolls sideways", () => {
    const qc = new QueryClient();
    qc.setQueryData(tagKeys.all, [{ id: 1, name: "Bug", color: "#ef4444" }]);
    render(
      <QueryClientProvider client={qc}>
        <KanbanFilters value={{ ...NO_FILTERS, tagIds: [1] }} onChange={() => {}} members={[{ id: 2, name: "Bea" }]} />
      </QueryClientProvider>,
    );
    const bar = screen.getByRole("search", { name: "Filter tasks" });
    expect(bar.className).not.toMatch(/\bflex-wrap\b/);
    const row = bar.querySelector<HTMLElement>("[data-filter-scroller]")!;
    expect(row.className).toMatch(/\bflex-nowrap\b/);
    expect(row.className).toMatch(/\boverflow-x-auto\b/);
    expect(row.className).toMatch(/\bfilter-scroll\b/);
    expect(row.className).toMatch(/\bmin-w-0\b/);
    // The toggle, the pill and Clear filters are the row's own items, and none of them shrinks.
    const pill = screen.getByRole("group", { name: "Priority, tags and members" });
    const clear = screen.getByRole("button", { name: "Clear filters" });
    const items = [screen.getByRole("group", { name: "Completion" }), pill, clear];
    for (const item of items) {
      expect(item.parentElement).toBe(row);
      expect(item.className).toMatch(/\bshrink-0\b/);
    }
    expect([...row.children]).toEqual(items);
  });

  it("turns a vertical wheel into sideways scrolling while the row overflows", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <KanbanFilters value={NO_FILTERS} onChange={() => {}} />
      </QueryClientProvider>,
    );
    const row = document.querySelector<HTMLElement>("[data-filter-scroller]")!;
    Object.defineProperty(row, "scrollWidth", { configurable: true, value: 600 });
    Object.defineProperty(row, "clientWidth", { configurable: true, value: 300 });
    const turn = new WheelEvent("wheel", { deltaY: 120, cancelable: true });
    row.dispatchEvent(turn);
    expect(row.scrollLeft).toBe(120);
    expect(turn.defaultPrevented).toBe(true);
    // Nothing left to scroll that way: the turn passes through.
    row.scrollLeft = 300;
    const past = new WheelEvent("wheel", { deltaY: 120, cancelable: true });
    row.dispatchEvent(past);
    expect(past.defaultPrevented).toBe(false);
  });

  it("opens a section's +n list fixed beneath its button, so the scroller doesn't clip it", () => {
    // Every chip folds away: the pill measures wider than the bar's room.
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-chip") ? 40 : this.getAttribute("role") === "search" ? 0 : 500;
    });
    const qc = new QueryClient();
    qc.setQueryData(tagKeys.all, [
      { id: 1, name: "Bug", color: "#ef4444" },
      { id: 2, name: "Docs", color: "#6366f1" },
    ]);
    render(
      <QueryClientProvider client={qc}>
        <KanbanFilters value={NO_FILTERS} onChange={() => {}} />
      </QueryClientProvider>,
    );
    const tags = screen.getByRole("group", { name: "Tags" });
    fireEvent.click(within(tags).getByRole("button", { name: /more tags/ }));
    const list = screen.getByRole("group", { name: "More tags" });
    expect(list.className).toMatch(/\bfixed\b/);
    expect(list.className).not.toMatch(/\babsolute\b/);
    vi.restoreAllMocks();
  });

  it("uses the personal tags on the Personal Board and keeps the Members section", () => {
    const qc = new QueryClient();
    qc.setQueryData(tagKeys.all, [{ id: 1, name: "Bug", color: "#ef4444" }]);
    qc.setQueryData(tagKeys.personal, [{ id: 9, name: "Errand", color: "#22c55e" }]);
    render(
      <QueryClientProvider client={qc}>
        <BoardScopeContext.Provider value="personal">
          <KanbanFilters value={NO_FILTERS} onChange={vi.fn()} members={[{ id: 2, name: "Bea" }]} />
        </BoardScopeContext.Provider>
      </QueryClientProvider>,
    );
    expect(screen.getByRole("button", { name: "Errand" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Bug" })).toBeNull();
    expect(screen.getByRole("group", { name: "Members" })).toBeTruthy();
  });
});
