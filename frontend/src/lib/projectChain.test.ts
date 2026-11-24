import { describe, expect, it } from "vitest";
import { canChainProject, canLinkProject, chainCount, isLinked, projectChainTargets } from "./projectChain";

const project = (
  id: number,
  extra: Partial<{ myRole: "owner" | "editor" | "viewer"; status: string; isPinned: boolean }> = {},
) => ({
  id,
  name: `P${id}`,
  myRole: "editor" as const,
  status: "active",
  isPinned: false,
  ...extra,
}) as Parameters<typeof projectChainTargets>[1][number];
const dep = (sourceProjectId: number, targetProjectId: number) => ({ sourceProjectId, targetProjectId });

describe("projectChainTargets", () => {
  it("allows editable projects that aren't linked yet", () => {
    const t = projectChainTargets(1, [project(1), project(2), project(3)], []);
    expect(t.get(1)).toBe("the chain starts here");
    expect(t.get(2)).toBeNull();
    expect(t.get(3)).toBeNull();
  });

  it("rules out loops, directly or through other projects", () => {
    const t = projectChainTargets(3, [project(1), project(2), project(3), project(4)], [dep(1, 2), dep(2, 3)]);
    expect(t.get(1)).toBe("P3 already depends on it");
    expect(t.get(2)).toBe("P3 already depends on it");
    expect(t.get(4)).toBeNull();
  });

  it("allows fanning out and in, but not linking the same two projects twice", () => {
    const t = projectChainTargets(1, [project(1), project(2), project(3), project(4)], [dep(1, 2), dep(4, 3)]);
    expect(t.get(2)).toBe("already waits on P1");
    // P3 already waits on P4, and can wait on P1 too.
    expect(t.get(3)).toBeNull();
  });

  it("counts a project's chains out and finds direct links", () => {
    expect(chainCount(1, [dep(1, 2), dep(1, 3), dep(4, 1)])).toBe(2);
    expect(chainCount(2, [dep(1, 2)])).toBe(0);
    expect(isLinked(1, 2, [dep(1, 2)])).toBe(true);
    expect(isLinked(2, 1, [dep(1, 2)])).toBe(false);
  });

  it("rules out projects the viewer can't edit, or archived ones", () => {
    const t = projectChainTargets(1, [project(1), project(2, { myRole: "viewer" }), project(3, { status: "archived" })], []);
    expect(t.get(2)).toBe("you can only view it");
    expect(t.get(3)).toBe("it's archived");
    expect(canLinkProject({ myRole: "viewer", status: "active" } as never)).toBe(false);
  });

  it("rules out pinned projects: their dates never move", () => {
    const t = projectChainTargets(1, [project(1), project(2, { isPinned: true }), project(3)], []);
    expect(t.get(2)).toBe("Cannot chain pinned Projects");
    expect(t.get(3)).toBeNull();
    expect(canChainProject({ myRole: "editor", status: "active", isPinned: true } as never)).toBe(false);
    expect(canChainProject({ myRole: "editor", status: "active", isPinned: false } as never)).toBe(true);
  });
});
