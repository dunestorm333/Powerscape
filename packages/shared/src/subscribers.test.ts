import { describe, expect, it } from "vitest";
import { resolveSubscribers } from "./subscribers.js";

describe("resolveSubscribers", () => {
  const project = [
    { userId: 1, role: "reviewer" as const },
    { userId: 2, role: "notify" as const },
  ];

  it("inherits project subscribers by default", () => {
    expect(resolveSubscribers(project, [])).toEqual([
      { userId: 1, role: "reviewer", inherited: true },
      { userId: 2, role: "notify", inherited: true },
    ]);
  });

  it("applies exclusions, role overrides and additions", () => {
    const result = resolveSubscribers(project, [
      { userId: 1, role: null, isExcluded: true },
      { userId: 2, role: "approver", isExcluded: false },
      { userId: 3, role: "cc", isExcluded: false },
    ]);
    expect(result).toEqual([
      { userId: 2, role: "approver", inherited: false },
      { userId: 3, role: "cc", inherited: false },
    ]);
  });
});
