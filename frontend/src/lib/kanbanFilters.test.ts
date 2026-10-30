import { describe, expect, it } from "vitest";
import { filterTasks, hasActiveFilters, initialFilters, matchesCompletion, NO_FILTERS, splitHidden, toFullIndex, toggleId, type KanbanFilterable } from "./kanbanFilters";

const t = (status: KanbanFilterable["status"], tagIds: number[], ownerId?: number): KanbanFilterable => ({ status, tagIds, ownerId });
const a = t("todo", [1], 10);
const b = t("done", [1, 2], 11);
const c = t("in_progress", [], 10);
const d = t("review", [3], 12);
const all = [a, b, c, d];

describe("kanban filters", () => {
  it("passes everything with no filters", () => {
    expect(filterTasks(all, NO_FILTERS)).toEqual(all);
    expect(hasActiveFilters(NO_FILTERS)).toBe(false);
  });
  it("tags match any selected tag", () => {
    expect(filterTasks(all, { ...NO_FILTERS, tagIds: [2, 3] })).toEqual([b, d]);
    expect(filterTasks(all, { ...NO_FILTERS, tagIds: [1] })).toEqual([a, b]);
  });
  it("completion splits open and done", () => {
    expect(filterTasks(all, { ...NO_FILTERS, completion: "done" })).toEqual([b]);
    expect(filterTasks(all, { ...NO_FILTERS, completion: "open" })).toEqual([a, c, d]);
    expect(matchesCompletion(b, "all")).toBe(true);
  });
  it("members filter by owner", () => {
    expect(filterTasks(all, { ...NO_FILTERS, memberIds: [10] })).toEqual([a, c]);
    expect(filterTasks([t("todo", [])], { ...NO_FILTERS, memberIds: [10] })).toEqual([]);
  });
  it("combines filters", () => {
    expect(filterTasks(all, { tagIds: [1], completion: "open", memberIds: [10] })).toEqual([a]);
    expect(hasActiveFilters({ ...NO_FILTERS, completion: "open" })).toBe(true);
  });
  it("?tag= pre-selects that tag", () => {
    expect(initialFilters(2).tagIds).toEqual([2]);
    expect(initialFilters(undefined)).toEqual(NO_FILTERS);
  });
  it("toggles ids", () => {
    expect(toggleId([1], 2)).toEqual([1, 2]);
    expect(toggleId([1, 2], 1)).toEqual([2]);
  });
});

describe("splitHidden and toFullIndex", () => {
  const t = (id: number, status: "todo" | "done", tagIds: number[] = []) => ({ id, status, tagIds, ownerId: 1 });
  const all = [t(1, "todo"), t(2, "done"), t(3, "todo"), t(4, "done")];

  it("counts the tasks the filters hide", () => {
    const open = splitHidden(all, { ...NO_FILTERS, completion: "open" });
    expect(open.visible.map((x) => x.id)).toEqual([1, 3]);
    expect(open.hidden).toBe(2);
    expect(splitHidden(all, NO_FILTERS).hidden).toBe(0);
  });

  it("maps a visible slot to the full index", () => {
    const visible = [all[0]!, all[2]!];
    expect(toFullIndex(all, visible, 0)).toBe(0);
    expect(toFullIndex(all, visible, 1)).toBe(2);
    expect(toFullIndex(all, visible, 2)).toBe(3); // after the last visible task
    expect(toFullIndex(all, visible, 99)).toBe(3);
  });

  it("is the identity when nothing is hidden, and appends when nothing is visible", () => {
    expect(toFullIndex(all, all, 2)).toBe(2);
    expect(toFullIndex(all, all, -3)).toBe(0);
    expect(toFullIndex(all, [], 0)).toBe(4);
  });
});
