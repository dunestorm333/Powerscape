import type { TaskDTO } from "@powerscape/shared";
import { describe, expect, it } from "vitest";
import { moveLosses, nestRefusal, type LossContext } from "./dockLosses";

const ME = 1;
const ANA = 2;

function t(over: Partial<TaskDTO>): TaskDTO {
  return {
    id: 10,
    projectId: 5,
    workspaceId: 1,
    phaseId: 100,
    parentId: null,
    orderIndex: 0,
    ownerId: ME,
    title: "Write spec",
    description: "",
    status: "todo",
    isPinned: false,
    reminderAt: null,
    dueStatus: null,
    isBacklog: false,
    completedAt: null,
    tagIds: [],
    keptTagIds: [],
    linkedWithId: null,
    commentCount: 0,
    hasUnreadComments: false,
    latestComment: null,
    createdAt: "2030-01-01T00:00:00Z",
    updatedAt: "2030-01-01T00:00:00Z",
    ...over,
  } as TaskDTO;
}

const TAGS = new Map([
  [1, "Design"],
  [2, "Urgent"],
]);

function ctx(over: Partial<LossContext> = {}): LossContext {
  return {
    source: "roadmap",
    meId: ME,
    ownerName: (id) => (id === ANA ? "Ana" : id === ME ? "Me" : "Unassigned"),
    tasks: [],
    phaseName: (id) => (id === 100 ? "Build" : undefined),
    tagName: (id) => TAGS.get(id),
    ...over,
  };
}

describe("what a dock drop would change on a card", () => {
  it("moving to Personal Board: its phase, owner, other people's sub-tasks, subscribers and tags", () => {
    const card = t({ ownerId: ANA, tagIds: [1, 2], reminderAt: "2030-02-01T09:00" });
    const kids = [t({ id: 11, parentId: 10, ownerId: ANA }), t({ id: 12, parentId: 10, ownerId: ME })];
    const lines = moveLosses("mine", card, ctx({ tasks: [card, ...kids], targetTagNames: new Set(["design"]) }));
    expect(lines).toEqual([
      "Leaves the phase “Build”",
      "Owner changes from Ana to you",
      "Its 1 sub-task owned by others becomes yours",
      "Any subscriber settings on it are reset",
      "Its tags are swapped for your personal tags of the same name; “Urgent” is created there",
    ]);
    // The reminder comes along, so it isn't listed.
    expect(lines.join(" ")).not.toMatch(/reminder/);
  });

  it("moving to the backlog removes the reminder and lifts a sub-task out of its task", () => {
    const parent = t({ id: 9, title: "Launch" });
    const card = t({ parentId: 9, reminderAt: "2030-02-01T09:00" });
    expect(moveLosses("backlog", card, ctx({ tasks: [parent, card] }))).toEqual([
      "No longer a sub-task of “Launch”: it becomes a task of its own",
      "Leaves the phase “Build”",
      "Its reminder is removed (backlog tasks have none)",
    ]);
  });

  it("names the link that a move ends", () => {
    const partner = t({ id: 20, title: "Twin", linkedWithId: 10 });
    const card = t({ linkedWithId: 20 });
    expect(moveLosses("team", card, ctx({ tasks: [card, partner] }))).toContain(
      "Its sub-task list is unlinked from “Twin” (each keeps a copy)",
    );
  });

  it("moving from the Personal Board to the roadmap swaps the tags into the workspace's list", () => {
    const card = t({ tagIds: [1] });
    const lines = moveLosses("roadmap", card, ctx({ source: "mine", tasks: [card], targetTagNames: new Set(["design"]) }));
    expect(lines).toEqual(["Leaves the column “Build” on the Personal Board", "Its tags are swapped for the workspace's tags of the same name"]);
  });

  it("an unowned backlog task gets you as its owner on the roadmap", () => {
    const card = t({ ownerId: null, isBacklog: true });
    expect(moveLosses("roadmap", card, ctx({ source: "backlog", tasks: [card] }))).toEqual(["Leaves the backlog", "It gets an owner: you"]);
  });

  it("pinning takes the task over, and a completed task can't be pinned", () => {
    expect(moveLosses("pin", t({ ownerId: ANA }), ctx())).toEqual(["Owner changes from Ana to you"]);
    expect(moveLosses("pin", t({}), ctx())).toEqual([]);
    expect(moveLosses("pin", t({ status: "done" }), ctx())).toEqual(["Completed tasks can't be pinned, so nothing changes"]);
  });

  it("delegating changes the owner; nothing else is lost", () => {
    expect(moveLosses("delegate", t({ ownerId: ANA }), ctx())).toEqual(["Owner changes from Ana to the person you pick"]);
  });

  it("archiving hides the task, its sub-tasks and its pin", () => {
    const card = t({ isPinned: true });
    const kids = [t({ id: 11, parentId: 10 }), t({ id: 12, parentId: 10 })];
    expect(moveLosses("archive", card, ctx({ tasks: [card, ...kids] }))).toEqual([
      "Taken off the board (restore it from the Archived page)",
      "Its 2 sub-tasks are archived with it",
      "Drops out of the Pinned list",
    ]);
  });

  it("eliminating deletes it and its sub-tasks", () => {
    const card = t({});
    const lines = moveLosses("eliminate", card, ctx({ tasks: [card, t({ id: 11, parentId: 10 })] }));
    expect(lines).toEqual(["Deleted, with its comments (Undo is offered for a short while)", "Its 1 sub-task is deleted too"]);
  });

  it("nesting under a roadmap task adds what a sub-task can't keep", () => {
    const card = t({ status: "in_progress", reminderAt: "2030-02-01T09:00", tagIds: [2] });
    const lines = moveLosses({ nestInto: { title: "Epic" } }, card, ctx({ source: "mine", tasks: [card], targetTagNames: new Set(["urgent"]) }));
    expect(lines).toEqual([
      "Leaves the column “Build” on the Personal Board",
      "Its tags are swapped for the workspace's tags of the same name",
      "Its status goes back to To do (sub-tasks are only To do or Done)",
      "Its reminder is removed",
      "Its tags (“Urgent”) are kept but inactive while it is a sub-task",
      "Becomes a sub-task of “Epic”",
    ]);
  });
});

describe("which cards can be nested from the picker", () => {
  it("refuses a card with its own sub-tasks and a sub-task", () => {
    const card = t({});
    expect(nestRefusal(card, [card])).toBeNull();
    expect(nestRefusal(card, [card, t({ id: 11, parentId: 10 })])).toMatch(/has its own sub-tasks/);
    expect(nestRefusal(t({ parentId: 3 }), [])).toMatch(/Sub-tasks can't move/);
  });
});
