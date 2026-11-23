// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_FILTERS } from "../../lib/kanbanFilters";
import { tagKeys } from "../../queries/useTags";
import { ASSIGN_DRAG_TYPE, CanvasContext, type CanvasApi } from "../projects/canvasContext";
import { KanbanFilters } from "./KanbanFilters";

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

function show(value = NO_FILTERS, onChange = vi.fn(), canvas?: Partial<CanvasApi>) {
  const qc = new QueryClient();
  qc.setQueryData(tagKeys.all, []);
  const bar = <KanbanFilters value={value} onChange={onChange} />;
  render(
    <QueryClientProvider client={qc}>
      {canvas ? <CanvasContext.Provider value={canvas as CanvasApi}>{bar}</CanvasContext.Provider> : bar}
    </QueryClientProvider>,
  );
  return within(screen.getAllByRole("group", { name: "Priority" })[0]!);
}

describe("the filter bar's Priority section", () => {
  it("lists High, Medium and Low, and toggles them as filters", () => {
    const onChange = vi.fn();
    const section = show(NO_FILTERS, onChange);
    expect(section.getAllByRole("button").map((b) => b.textContent)).toEqual(["High", "Medium", "Low"]);
    fireEvent.click(section.getByRole("button", { name: "High" }));
    expect(onChange).toHaveBeenCalledWith({ ...NO_FILTERS, priorities: ["high"] });
    cleanup();
    const again = vi.fn();
    const on = show({ ...NO_FILTERS, priorities: ["high", "low"] }, again);
    expect(on.getByRole("button", { name: "High" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(on.getByRole("button", { name: "High" }));
    expect(again).toHaveBeenCalledWith({ ...NO_FILTERS, priorities: ["low"] });
  });

  it("lets an editor drag a level onto a task", () => {
    const setDrag = vi.fn();
    const section = show(NO_FILTERS, vi.fn(), { canEdit: true, setDrag, endDrag: () => {} });
    const chip = section.getByRole("button", { name: "Medium" });
    expect(chip.getAttribute("draggable")).toBe("true");
    const data = new Map<string, string>();
    fireEvent.dragStart(chip, { dataTransfer: { setData: (k: string, v: string) => data.set(k, v), effectAllowed: "" } });
    expect(setDrag).toHaveBeenCalledWith({ kind: "assign", what: "priority", priority: "medium" });
    expect(data.get(ASSIGN_DRAG_TYPE)).toBe("priority:medium");
  });
});
