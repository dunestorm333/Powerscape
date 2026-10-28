import { describe, expect, it } from "vitest";
import { resolveStakeholders } from "./stakeholders.js";

describe("resolveStakeholders", () => {
  const project = [
    { userId: 1, role: "reviewer" as const },
    { userId: 2, role: "notify" as const },
  ];

  it("inherits project stakeholders by default", () => {
    expect(resolveStakeholders(project, [])).toEqual([
      { userId: 1, role: "reviewer", inherited: true },
      { userId: 2, role: "notify", inherited: true },
    ]);
  });

  it("applies exclusions, role overrides and additions", () => {
    const result = resolveStakeholders(project, [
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
