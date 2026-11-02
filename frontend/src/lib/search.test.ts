import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SearchResultsDTO } from "@powerscape/shared";
import { debounce, flattenGroups, groupResults, limitToScope, moveIndex, scopeForPath, SEARCH_SCOPES, targetFor } from "./search";

const results: SearchResultsDTO = {
  tasks: [
    { id: 1, title: "Write spec", status: "todo", reminderAt: "2026-11-01T09:00", projectId: 7, projectName: "Alpha", phaseId: 3, phaseName: "Design", isPersonal: false },
    { id: 2, title: "Buy milk", status: "todo", reminderAt: null, projectId: 99, projectName: "Personal", phaseId: 98, phaseName: "General", isPersonal: true },
  ],
  tags: [],
  projects: [{ id: 7, name: "Alpha", colorTag: "#fff", status: "active" }],
  phases: [{ id: 3, name: "Design", projectId: 7, projectName: "Alpha" }],
};

describe("search helpers", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("debounces to the last call and can cancel", () => {
    const fn = vi.fn();
    const d = debounce(fn, 200);
    d("a");
    vi.advanceTimersByTime(100);
    d("ab");
    vi.advanceTimersByTime(199);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledExactlyOnceWith("ab");
    d("c");
    d.cancel();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("groups in order and drops empty groups", () => {
    expect(groupResults(results).map((g) => g.key)).toEqual(["tasks", "projects", "phases"]);
    expect(groupResults(undefined)).toEqual([]);
  });

  it("flattens in display order", () => {
    expect(flattenGroups(groupResults(results)).map((i) => i.key)).toEqual(["tasks-1", "tasks-2", "projects-7", "phases-3"]);
  });

  it("moves the index with wrap-around", () => {
    expect(moveIndex(-1, 1, 3)).toBe(0);
    expect(moveIndex(-1, -1, 3)).toBe(2);
    expect(moveIndex(2, 1, 3)).toBe(0);
    expect(moveIndex(0, -1, 3)).toBe(2);
    expect(moveIndex(0, 1, 0)).toBe(-1);
  });

  it("maps results to targets", () => {
    const items = flattenGroups(groupResults({ ...results, tags: [{ id: 9, name: "x", color: "#000" }] }));
    const by = (g: string) => targetFor(items.find((i) => i.group === g)!);
    expect(targetFor(items.find((i) => i.key === "tasks-2")!)).toEqual({ to: "/board", search: { task: 2 } });
    expect(by("tasks")).toEqual({ to: "/projects/$projectId/tasks/$taskId", params: { projectId: "7", taskId: "1" } });
    expect(by("phases")).toEqual({ to: "/projects/$projectId", params: { projectId: "7" }, phaseId: 3 });
    expect(by("projects")).toEqual({ to: "/projects/$projectId", params: { projectId: "7" } });
    expect(targetFor(items.find((i) => i.group === "tags")!, "board")).toEqual({ to: "/board", search: { tag: 9 } });
  });

  it("opens a tag from Roadmap scope as a roadmap filter, never the board", () => {
    const tag = flattenGroups(groupResults({ ...results, tags: [{ id: 9, name: "x", color: "#000" }] })).find((i) => i.group === "tags")!;
    expect(targetFor(tag, "roadmap")).toEqual({ to: "roadmap-tag", tagId: 9 });
    expect(targetFor(tag)).toEqual({ to: "roadmap-tag", tagId: 9 });
    expect(targetFor(tag, "board")).toEqual({ to: "/board", search: { tag: 9 } });
  });
});

describe("search scope", () => {
  it("lists Roadmap and My board crumbs", () => {
    expect(SEARCH_SCOPES.map((s) => s.label)).toEqual(["Roadmap", "My board"]);
  });

  it("follows the current view: My board on the board, Roadmap everywhere else", () => {
    expect(scopeForPath("/board")).toBe("board");
    expect(scopeForPath("/board/")).toBe("board");
    for (const path of ["/", "/projects/7", "/projects/7/tasks/1", "/team", "/settings", "/boardroom"]) {
      expect(scopeForPath(path)).toBe("roadmap");
    }
  });

  it("keeps only the active scope's results, so board results never reach the Roadmap or the reverse", () => {
    const mixed: SearchResultsDTO = { ...results, tags: [{ id: 9, name: "x", color: "#000" }] };
    const road = limitToScope(mixed, "roadmap");
    expect(road.tasks.map((t) => t.id)).toEqual([1]);
    expect(road.tasks.every((t) => !t.isPersonal)).toBe(true);
    expect(road.projects).toEqual(mixed.projects);
    expect(road.phases).toEqual(mixed.phases);
    expect(road.tags).toEqual(mixed.tags);
    const board = limitToScope(mixed, "board");
    expect(board.tasks.map((t) => t.id)).toEqual([2]);
    expect(board.projects).toEqual([]);
    expect(board.phases).toEqual([]);
    expect(board.tags).toEqual(mixed.tags);
  });
});
