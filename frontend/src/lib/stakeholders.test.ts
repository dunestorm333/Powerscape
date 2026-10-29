import { describe, expect, it } from "vitest";
import { projectStakeholderCandidates, taskStakeholderCandidates, taskStakeholderRows } from "./stakeholders";

describe("project stakeholder candidates", () => {
  it("active users, not yet stakeholders, never the owner, by name", () => {
    const users = [
      { id: 1, displayName: "Owner", isActive: true },
      { id: 2, displayName: "Zoe", isActive: true },
      { id: 3, displayName: "Amir", isActive: true },
      { id: 4, displayName: "Gone", isActive: false },
      { id: 5, displayName: "Already", isActive: true },
    ];
    expect(projectStakeholderCandidates(users, [{ userId: 5 }], 1)).toEqual([
      { id: 3, name: "Amir" },
      { id: 2, name: "Zoe" },
    ]);
  });
});

describe("task stakeholder rows", () => {
  const project = [
    { userId: 2, role: "reviewer" as const, displayName: "Zoe" },
    { userId: 3, role: "notify" as const, displayName: "Amir" },
    { userId: 4, role: "cc" as const, displayName: "Bea" },
  ];

  it("marks inherited and task-level rows, then lists excluded inherited ones", () => {
    const rows = taskStakeholderRows(
      [
        { userId: 2, role: "reviewer", displayName: "Zoe", inherited: true },
        { userId: 3, role: "approver", displayName: "Amir", inherited: false },
        { userId: 6, role: "cc", displayName: "Cal", inherited: false },
      ],
      [
        { userId: 3, isExcluded: false },
        { userId: 6, isExcluded: false },
        { userId: 4, isExcluded: true },
      ],
      project,
    );
    expect(rows.map((r) => [r.name, r.role, r.source, r.projectRole])).toEqual([
      ["Amir", "approver", "task", "notify"],
      ["Cal", "cc", "task", null],
      ["Zoe", "reviewer", "inherited", "reviewer"],
      ["Bea", "cc", "excluded", "cc"],
    ]);
  });

  it("candidates for a task leave out people already on it and the project owner", () => {
    const people = [
      { id: 1, name: "Owner" },
      { id: 2, name: "Zoe" },
      { id: 7, name: "Dev" },
    ];
    expect(taskStakeholderCandidates(people, [{ userId: 2 }], 1)).toEqual([{ id: 7, name: "Dev" }]);
  });
});
