// @vitest-environment jsdom
/*
 * axe on the titlebar search (Ctrl+F or /): the box and its results panel, with every kind of
 * result showing; the panel is a combobox's listbox, so the options must be named and the active
 * one announced through aria-activedescendant. Escape closes it.
 */
import type { SearchResultsDTO } from "@powerscape/shared";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchHud } from "../components/search/SearchHud";
import { axeViolations } from "./axe";
import { installBrowserStandIns } from "./fixtures";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) => select({ location: { pathname: "/" } }),
}));
const RESULTS: SearchResultsDTO = {
  tasks: [
    { id: 1, title: "Launch page", status: "todo", priority: "high", reminderAt: null, projectId: 7, projectName: "Website", phaseId: 1, phaseName: "Design", isPersonal: false, isBacklog: false, isTeamBoard: false },
  ],
  tags: [{ id: 1, name: "Launch", color: "#ef4444" }],
  projects: [{ id: 7, name: "Launch site", color: null, status: "active" }],
  phases: [{ id: 1, name: "Launch", projectId: 7, projectName: "Website" }],
  members: [{ id: 2, displayName: "Launch Larry" }],
};
vi.mock("../queries/useSearch", () => ({
  useSearch: () => ({ data: RESULTS, isFetching: false, error: null, pending: false }),
}));
vi.mock("../hooks/useWorkspaceNavigation", () => ({ useOpenInWorkspace: () => (_ws: number | null | undefined, go: () => void) => go() }));

beforeEach(() => {
  installBrowserStandIns();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1200 });
});
afterEach(cleanup);

describe("the search panel", () => {
  it("has no axe violations, closed or open with results", async () => {
    render(<SearchHud />);
    expect(await axeViolations()).toEqual([]);
    const box = screen.getByRole("combobox");
    fireEvent.keyDown(document.body, { key: "/" });
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "launch" } });
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
    expect(box.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(box.getAttribute("aria-activedescendant")).toBeTruthy();
    expect(await axeViolations()).toEqual([]);
  });

  it("closes on Escape", () => {
    vi.useFakeTimers();
    render(<SearchHud />);
    const box = screen.getByRole("combobox");
    act(() => box.focus());
    fireEvent.change(box, { target: { value: "launch" } });
    expect(box.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(box, { key: "Escape" });
    act(() => vi.runAllTimers());
    vi.useRealTimers();
    expect(box.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(box);
  });
});
