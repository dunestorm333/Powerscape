// @vitest-environment jsdom
/* "#<id>" in the search box puts that task first, highlighted, and Enter opens it, switching workspace first when it lives elsewhere. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SearchIdHit, SearchResultsDTO } from "@powerscape/shared";
import { SearchHud } from "./SearchHud";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) => select({ location: { pathname: "/" } }),
}));
type SearchState = { data: SearchResultsDTO | undefined; isFetching: boolean; error: null; pending: boolean };
const state = vi.hoisted(() => ({ current: { data: undefined, isFetching: false, error: null, pending: false } as SearchState }));
vi.mock("../../queries/useSearch", () => ({ useSearch: () => state.current }));
const openIn = vi.hoisted(() => vi.fn((_ws: number | null | undefined, go: () => void) => go()));
vi.mock("../../hooks/useWorkspaceNavigation", () => ({ useOpenInWorkspace: () => openIn }));

const hit = (extra: Partial<SearchIdHit> = {}): SearchIdHit => ({
  id: 116,
  title: "Chips stay on one row",
  status: "todo",
  priority: null,
  reminderAt: null,
  projectId: 1,
  projectName: "Powerscape",
  phaseId: 2,
  phaseName: "Pre-Release",
  isPersonal: false,
  isBacklog: false,
  isTeamBoard: false,
  workspaceId: 7,
  ...extra,
});
const results = (taskById: SearchIdHit | null): SearchResultsDTO => ({ tasks: [], tags: [], projects: [], phases: [], members: [], taskById });
const box = () => screen.getByRole("combobox") as HTMLInputElement;

beforeEach(() => {
  // jsdom has no scrollIntoView; the panel scrolls the highlighted option into view.
  Element.prototype.scrollIntoView = vi.fn();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1200 });
  navigate.mockClear();
  openIn.mockClear();
});
afterEach(cleanup);

describe("jumping to a task by #id", () => {
  it("lists the task first and highlighted; Enter opens it in its workspace", () => {
    state.current = { data: results(hit()), isFetching: false, error: null, pending: false };
    render(<SearchHud />);
    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: "#116" } });
    const option = screen.getByRole("option", { name: /#116 Chips stay on one row/ });
    expect(option.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(openIn).toHaveBeenCalledWith(7, expect.any(Function));
    expect(navigate).toHaveBeenCalledWith({ to: "/projects/$projectId/tasks/$taskId", params: { projectId: "1", taskId: "116" } });
  });

  it("waits for the results when Enter comes first, then opens the task", () => {
    state.current = { data: results(null), isFetching: false, error: null, pending: true };
    const { rerender } = render(<SearchHud />);
    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: "#116" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(navigate).not.toHaveBeenCalled();
    state.current = { data: results(hit({ isBacklog: true, workspaceId: 7 })), isFetching: false, error: null, pending: false };
    rerender(<SearchHud />);
    expect(navigate).toHaveBeenCalledWith({ to: "/backlog", search: { task: 116 } });
  });

  it("does nothing on Enter when no task has that id", () => {
    state.current = { data: results(null), isFetching: false, error: null, pending: false };
    render(<SearchHud />);
    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: "#404" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("typing # with Option", () => {
  it("leaves Option+3 to type # rather than switch to the Backlog scope", () => {
    state.current = { data: undefined, isFetching: false, error: null, pending: false };
    render(<SearchHud />);
    fireEvent.focus(box());
    const notCancelled = fireEvent.keyDown(box(), { key: "#", code: "Digit3", altKey: true });
    expect(notCancelled).toBe(true);
    expect(screen.queryByRole("button", { name: /Backlog/ })?.getAttribute("aria-pressed")).not.toBe("true");
  });
});
