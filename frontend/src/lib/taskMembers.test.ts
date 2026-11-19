import { describe, expect, it } from "vitest";
import { taskMembers } from "./taskMembers";

const users = [
  { id: 1, displayName: "Ann", isActive: true },
  { id: 2, displayName: "Bob", isActive: true },
  { id: 3, displayName: "Cy", isActive: false },
  { id: 4, displayName: "Al", isActive: true },
  { id: 5, displayName: "Dee", isActive: true },
];
const editor = (id: number, isOwner = false) => ({ id, isOwner });

describe("taskMembers", () => {
  it("lists the editors with their task counts, most tasks first, then by name", () => {
    const tasks = [{ ownerId: 2 }, { ownerId: 1 }, { ownerId: 2 }, { ownerId: 4 }];
    expect(taskMembers(tasks, users, [editor(1), editor(2), editor(4)])).toEqual([
      { id: 2, name: "Bob", tasks: 2, isOwner: false },
      { id: 4, name: "Al", tasks: 1, isOwner: false },
      { id: 1, name: "Ann", tasks: 1, isOwner: false },
    ]);
  });

  it("shows editors who own no tasks, and leaves out task owners without edit rights", () => {
    const tasks = [{ ownerId: 5 }, { ownerId: 5 }, { ownerId: 1 }];
    expect(taskMembers(tasks, users, [editor(1), editor(2)])).toEqual([
      { id: 1, name: "Ann", tasks: 1, isOwner: false },
      { id: 2, name: "Bob", tasks: 0, isOwner: false },
    ]);
  });

  it("leaves out deactivated and unknown editors", () => {
    expect(taskMembers([{ ownerId: 3 }], users, [editor(3), editor(99)])).toEqual([]);
  });

  it("lists project owners first", () => {
    const tasks = [{ ownerId: 2 }, { ownerId: 2 }, { ownerId: 1 }];
    expect(taskMembers(tasks, users, [editor(2), editor(4, true), editor(1, true)])).toEqual([
      { id: 1, name: "Ann", tasks: 1, isOwner: true },
      { id: 4, name: "Al", tasks: 0, isOwner: true },
      { id: 2, name: "Bob", tasks: 2, isOwner: false },
    ]);
  });
});
