import { describe, expect, it } from "vitest";
import { dimmedSections, isSubtaskDimmed, filterProjectsByTag, filterTasks, hasActiveFilters, matchesFilters, initialFilters, matchesCompletion, NO_FILTERS, splitHidden, toFullIndex, toggleId, type KanbanFilterable } from "./kanbanFilters";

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
  const card = (...tasks: ReturnType<typeof t>[]) => ({ id: tasks[0]!.id, tasks });
  const all = [card(t(1, "todo")), card(t(2, "done")), card(t(3, "todo")), card(t(4, "done"))];

  it("counts the cards the filters hide", () => {
    const open = splitHidden(all, { ...NO_FILTERS, completion: "open" });
    expect(open.visible.map((x) => x.id)).toEqual([1, 3]);
    expect(open.hidden).toBe(2);
    expect(splitHidden(all, NO_FILTERS).hidden).toBe(0);
  });

  it("maps a visible slot to the full index", () => {
    const visible = [all[0]!, all[2]!];
    expect(toFullIndex(all, visible, 0)).toBe(0);
    expect(toFullIndex(all, visible, 1)).toBe(2);
    expect(toFullIndex(all, visible, 2)).toBe(3); // after the last visible card
    expect(toFullIndex(all, visible, 99)).toBe(3);
  });

  it("is the identity when nothing is hidden, and appends when nothing is visible", () => {
    expect(toFullIndex(all, all, 2)).toBe(2);
    expect(toFullIndex(all, all, -3)).toBe(0);
    expect(toFullIndex(all, [], 0)).toBe(4);
  });

  describe("linked sub-tasks cards", () => {
    const stacked = card(t(10, "todo", [1]), t(11, "done", [2]));
    const cards = [card(t(1, "todo", [3])), stacked, card(t(20, "done", [2]))];

    it("shows a card when either section matches", () => {
      expect(splitHidden(cards, { ...NO_FILTERS, tagIds: [1] }).visible.map((x) => x.id)).toEqual([10]);
      expect(splitHidden(cards, { ...NO_FILTERS, tagIds: [2] }).visible.map((x) => x.id)).toEqual([10, 20]);
      expect(splitHidden(cards, { ...NO_FILTERS, completion: "done" }).visible.map((x) => x.id)).toEqual([10, 20]);
    });

    it("hides a linked sub-tasks card only when neither section matches", () => {
      const split = splitHidden(cards, { ...NO_FILTERS, tagIds: [3] });
      expect(split.visible.map((x) => x.id)).toEqual([1]);
      expect(split.hidden).toBe(2);
    });

    it("dims the section that doesn't match, and nothing without filters or on a single card", () => {
      expect(dimmedSections(stacked, { ...NO_FILTERS, tagIds: [1] })).toEqual([false, true]);
      expect(dimmedSections(stacked, { ...NO_FILTERS, completion: "done" })).toEqual([true, false]);
      expect(dimmedSections(stacked, NO_FILTERS)).toEqual([false, false]);
      expect(dimmedSections(cards[0]!, { ...NO_FILTERS, tagIds: [9] })).toEqual([false]);
    });

    it("matches a task against all three filters", () => {
      expect(matchesFilters(t(1, "todo", [1]), { tagIds: [1], completion: "open", memberIds: [1] })).toBe(true);
      expect(matchesFilters(t(1, "todo", [1]), { tagIds: [1], completion: "done", memberIds: [1] })).toBe(false);
    });
  });
});

describe("filterProjectsByTag", () => {
  const projects = [{ id: 1, tagIds: [5] }, { id: 2, tagIds: [] }, { id: 3, tagIds: [5, 6] }];
  it("keeps projects with a task carrying the tag", () => {
    expect(filterProjectsByTag(projects, 5).map((p) => p.id)).toEqual([1, 3]);
    expect(filterProjectsByTag(projects, 6).map((p) => p.id)).toEqual([3]);
    expect(filterProjectsByTag(projects, 99)).toEqual([]);
  });
  it("shows every project with no tag selected", () => {
    expect(filterProjectsByTag(projects, null)).toEqual(projects);
  });
});

describe("filters and sub-tasks", () => {
  const task = (id: number, tagIds: number[], ownerId = 10) => ({ id, status: "todo" as const, tagIds, ownerId });
  const parent = task(1, []);
  const other = task(2, [5]);
  const child = task(3, [7], 11);
  const subtasks = new Map([[1, [child]]]);
  const cards = [{ id: 1, tasks: [parent] }, { id: 2, tasks: [other] }];

  it("shows a parent whose sub-task matches the tag or member filter", () => {
    expect(splitHidden(cards, { ...NO_FILTERS, tagIds: [7] }, subtasks).visible.map((x) => x.id)).toEqual([1]);
    expect(splitHidden(cards, { ...NO_FILTERS, memberIds: [11] }, subtasks).visible.map((x) => x.id)).toEqual([1]);
    expect(splitHidden(cards, { ...NO_FILTERS, tagIds: [7] }).visible).toEqual([]);
  });

  it("dims only the sub-tasks that don't match, and none when the parent matches", () => {
    const sibling = task(4, []);
    expect(isSubtaskDimmed(parent, child, { ...NO_FILTERS, tagIds: [7] })).toBe(false);
    expect(isSubtaskDimmed(parent, sibling, { ...NO_FILTERS, tagIds: [7] })).toBe(true);
    expect(isSubtaskDimmed(other, sibling, { ...NO_FILTERS, tagIds: [5] })).toBe(false);
    expect(isSubtaskDimmed(parent, sibling, NO_FILTERS)).toBe(false);
  });
});
