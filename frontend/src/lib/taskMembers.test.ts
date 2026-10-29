import { describe, expect, it } from "vitest";
import { taskMembers } from "./taskMembers";

const users = [
  { id: 1, displayName: "Ann", isActive: true },
  { id: 2, displayName: "Bob", isActive: true },
  { id: 3, displayName: "Cy", isActive: false },
  { id: 4, displayName: "Al", isActive: true },
];

describe("taskMembers", () => {
  it("counts each owner once, most tasks first, then by name", () => {
    const tasks = [{ ownerId: 2 }, { ownerId: 1 }, { ownerId: 2 }, { ownerId: 4 }];
    expect(taskMembers(tasks, users)).toEqual([
      { id: 2, name: "Bob", tasks: 2, isOwner: false },
      { id: 4, name: "Al", tasks: 1, isOwner: false },
      { id: 1, name: "Ann", tasks: 1, isOwner: false },
    ]);
  });

  it("leaves out deactivated and unknown owners", () => {
    expect(taskMembers([{ ownerId: 3 }, { ownerId: 99 }], users)).toEqual([]);
    expect(taskMembers([], users, [3])).toEqual([]);
  });

  it("lists project owners first, even without tasks", () => {
    const tasks = [{ ownerId: 2 }, { ownerId: 2 }, { ownerId: 1 }];
    expect(taskMembers(tasks, users, [4, 1])).toEqual([
      { id: 1, name: "Ann", tasks: 1, isOwner: true },
      { id: 4, name: "Al", tasks: 0, isOwner: true },
      { id: 2, name: "Bob", tasks: 2, isOwner: false },
    ]);
  });
});
