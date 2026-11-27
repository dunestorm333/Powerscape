// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

  it("uses the personal tags on My board and keeps the Members section", () => {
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
