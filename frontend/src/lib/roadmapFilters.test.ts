import { describe, expect, it } from "vitest";
import { hasRoadmapFilters, matchesRoadmapFilters, NO_ROADMAP_FILTERS } from "./roadmapFilters";

const project = { tagIds: [1, 2], ownerId: 10 };

describe("roadmap filter matching", () => {
  it("lets everything through when nothing is selected", () => {
    expect(hasRoadmapFilters(NO_ROADMAP_FILTERS)).toBe(false);
    expect(matchesRoadmapFilters(project, NO_ROADMAP_FILTERS)).toBe(true);
    expect(matchesRoadmapFilters({ tagIds: [], ownerId: 1 }, NO_ROADMAP_FILTERS)).toBe(true);
  });

  it("matches any selected tag", () => {
    expect(matchesRoadmapFilters(project, { tagIds: [2, 9], memberIds: [] })).toBe(true);
    expect(matchesRoadmapFilters(project, { tagIds: [9], memberIds: [] })).toBe(false);
    expect(matchesRoadmapFilters({ tagIds: [], ownerId: 1 }, { tagIds: [1], memberIds: [] })).toBe(false);
  });

  it("matches a selected member who owns the project or belongs to it", () => {
    expect(matchesRoadmapFilters(project, { tagIds: [], memberIds: [10] })).toBe(true);
    expect(matchesRoadmapFilters(project, { tagIds: [], memberIds: [20] }, [20, 30])).toBe(true);
    expect(matchesRoadmapFilters(project, { tagIds: [], memberIds: [40] }, [20, 30])).toBe(false);
    expect(matchesRoadmapFilters(project, { tagIds: [], memberIds: [20] })).toBe(false);
  });

  it("needs both sections to match when both are set", () => {
    const both = { tagIds: [1], memberIds: [20] };
    expect(matchesRoadmapFilters(project, both, [20])).toBe(true);
    expect(matchesRoadmapFilters(project, both, [])).toBe(false);
    expect(matchesRoadmapFilters({ tagIds: [5], ownerId: 10 }, both, [20])).toBe(false);
  });
});
