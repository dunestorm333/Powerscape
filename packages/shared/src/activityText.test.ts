import { describe, expect, it } from "vitest";
import type { ActivityChange, ActivityEntryDTO, ActivityPlace } from "./activity.js";
import { activityDates, activityDay, activitySegmentsText, activityText, describeActivity } from "./activityText.js";

const sam = { id: 1, name: "Sam", avatarUrl: null, accentColor: null };

function entry(changes: ActivityChange[], over: Partial<ActivityEntryDTO> = {}): ActivityEntryDTO {
  return {
    id: "b1:task:10",
    batchId: "b1",
    createdAt: "2026-11-12T10:00:00.000Z",
    actor: sam,
    subject: { type: "task", id: 10, name: "Build" },
    changes,
    cause: null,
    undone: null,
    viaKey: null,
    ...over,
  };
}

const projectEntry = (changes: ActivityChange[], over: Partial<ActivityEntryDTO> = {}) =>
  entry(changes, { subject: { type: "project", id: 5, name: "Website" }, ...over });

const task = (changes: ActivityChange[], over?: Partial<ActivityEntryDTO>) => activityText(entry(changes, over), { perspective: "task" });
const inProject = (changes: ActivityChange[], over?: Partial<ActivityEntryDTO>) =>
  activityText(entry(changes, over), { perspective: "project" });
const project = (changes: ActivityChange[], over?: Partial<ActivityEntryDTO>) =>
  activityText(projectEntry(changes, over), { perspective: "project" });

const design: ActivityPlace = { kind: "project", project: { id: 5, name: "Website" }, phase: { id: 1, name: "Design" } };
const build: ActivityPlace = { kind: "project", project: { id: 5, name: "Website" }, phase: { id: 2, name: "Build" } };
const elsewhere: ActivityPlace = { kind: "project", project: { id: 6, name: "App" }, phase: { id: 3, name: "Launch" } };
const alex = { id: 2, name: "Alex" };
const other = { id: 20, name: "Write tests" };

describe("dates", () => {
  it("formats days and ranges from their parts", () => {
    expect(activityDay("2026-12-14")).toBe("14 Dec");
    expect(activityDay("soon")).toBe("soon");
    expect(activityDates({ start: "2026-12-03", end: "2026-12-07" })).toBe("3 Dec – 7 Dec");
    expect(activityDates({ start: "2026-12-03", end: null })).toBe("from 3 Dec");
    expect(activityDates({ start: null, end: "2026-12-07" })).toBe("until 7 Dec");
    expect(activityDates({ start: null, end: null })).toBe("no dates");
  });
});

describe("task changes, in the task's own log", () => {
  it("created, at the top level or as a sub-task", () => {
    expect(task([{ type: "task_created", place: design, parent: null }])).toBe("Sam created it in Design in Website");
    expect(task([{ type: "task_created", place: { kind: "backlog", phase: { id: 9, name: "Inbox" } }, parent: null }])).toBe(
      "Sam created it in the backlog",
    );
    expect(task([{ type: "task_created", place: design, parent: { id: 3, name: "Epic" } }])).toBe(
      "Sam created it as a sub-task of Epic",
    );
  });

  it("status", () => {
    expect(task([{ type: "status", from: "todo", to: "review" }])).toBe("Sam moved it to Review");
    expect(task([{ type: "status", from: "review", to: "done" }])).toBe("Sam completed it");
    expect(task([{ type: "status", from: "done", to: "in_progress" }])).toBe("Sam reopened it as In progress");
  });

  it("owner", () => {
    expect(task([{ type: "owner", from: null, to: alex }])).toBe("Sam assigned it to Alex");
    expect(task([{ type: "owner", from: { id: 1, name: "Sam" }, to: alex }])).toBe("Sam reassigned it from Sam to Alex");
    expect(task([{ type: "owner", from: alex, to: null }])).toBe("Sam unassigned it from Alex");
  });

  it("due date (the reminder)", () => {
    expect(task([{ type: "reminder", from: null, to: "2026-12-14T09:00" }])).toBe("Sam set its due date to 14 Dec, 09:00");
    expect(task([{ type: "reminder", from: "2026-12-12T09:00", to: "2026-12-14T09:00" }])).toBe(
      "Sam changed its due date from 12 Dec, 09:00 to 14 Dec, 09:00",
    );
    expect(task([{ type: "reminder", from: "2026-12-12T09:00", to: null }])).toBe("Sam cleared its due date");
  });

  it("moves within a project, between projects and to the backlog or a board", () => {
    expect(task([{ type: "moved", from: design, to: build }])).toBe("Sam moved it from Design to Build");
    expect(task([{ type: "moved", from: design, to: elsewhere }])).toBe("Sam moved it from Design in Website to Launch in App");
    expect(task([{ type: "moved", from: design, to: { kind: "backlog", phase: { id: 9, name: "Inbox" } } }])).toBe(
      "Sam moved it from Design in Website to the backlog",
    );
    expect(task([{ type: "moved", from: design, to: { kind: "personal", owner: alex, phase: { id: 8, name: "Do" } } }])).toBe(
      "Sam moved it from Design in Website to Alex's board",
    );
    expect(task([{ type: "reordered" }])).toBe("Sam reordered it");
  });

  it("tags", () => {
    const bug = { id: 1, name: "Bug", color: "#f00" };
    const ui = { id: 2, name: "UI", color: "#0f0" };
    expect(task([{ type: "tags", added: [bug, ui], removed: [] }])).toBe("Sam tagged it Bug and UI");
    expect(task([{ type: "tags", added: [], removed: [bug] }])).toBe("Sam removed tag Bug from it");
    expect(task([{ type: "tags", added: [ui], removed: [bug] }])).toBe("Sam tagged it UI and removed tag Bug from it");
  });

  it("pin, title, description, archive and restore", () => {
    expect(task([{ type: "pinned", pinned: true }])).toBe("Sam pinned it");
    expect(task([{ type: "pinned", pinned: false }])).toBe("Sam unpinned it");
    expect(task([{ type: "title_edited" }])).toBe("Sam edited the title");
    expect(task([{ type: "description_edited" }])).toBe("Sam edited the description");
    expect(task([{ type: "archived" }])).toBe("Sam archived it");
    expect(task([{ type: "restored" }])).toBe("Sam restored it");
  });

  it("nested and promoted", () => {
    expect(task([{ type: "nested", into: { id: 3, name: "Epic" } }])).toBe("Sam made it a sub-task of Epic");
    expect(task([{ type: "promoted", from: { id: 3, name: "Epic" } }])).toBe("Sam made it a task of its own, out of Epic");
  });

  it("sub-task summaries in the parent's log", () => {
    const summary = (action: Extract<ActivityChange, { type: "subtask" }>["action"]) =>
      task([{ type: "subtask", action, subtask: other }]);
    expect(summary("added")).toBe("Sam added sub-task Write tests");
    expect(summary("completed")).toBe("Sam completed sub-task Write tests");
    expect(summary("reopened")).toBe("Sam reopened sub-task Write tests");
    expect(summary("reordered")).toBe("Sam reordered sub-task Write tests");
    expect(summary("nested")).toBe("Sam moved Write tests in as a sub-task");
    expect(summary("promoted")).toBe("Sam made sub-task Write tests a task of its own");
    expect(summary("removed")).toBe("Sam removed sub-task Write tests");
    // The sub-task is a link.
    const segs = describeActivity(entry([{ type: "subtask", action: "completed", subtask: other }]), { perspective: "task" });
    expect(segs).toContainEqual({ text: "Write tests", ref: { type: "task", id: 20 } });
  });

  it("links", () => {
    expect(task([{ type: "linked", with: { id: 4, name: "Twin" } }])).toBe("Sam linked its sub-tasks with Twin");
    expect(task([{ type: "unlinked", with: { id: 4, name: "Twin" } }])).toBe("Sam unlinked its sub-tasks from Twin");
    expect(task([{ type: "unlinked", with: null }])).toBe("Sam unlinked its sub-tasks");
  });

  it("subscriber overrides", () => {
    const sub = (action: "added" | "changed" | "removed", excluded: boolean, role: "reviewer" | null = "reviewer") =>
      task([{ type: "task_subscriber", action, user: alex, role, excluded }]);
    expect(sub("added", false)).toBe("Sam added Alex as Reviewer on it");
    expect(sub("changed", false)).toBe("Sam made Alex Reviewer on it");
    expect(sub("removed", false)).toBe("Sam removed Alex as Reviewer from it");
    expect(sub("added", true, null)).toBe("Sam excluded Alex from it");
    expect(sub("removed", true, null)).toBe("Sam stopped excluding Alex from it");
  });

  it("attachments", () => {
    expect(task([{ type: "attachment", action: "added", fileName: "spec.pdf" }])).toBe("Sam attached spec.pdf to it");
    expect(task([{ type: "attachment", action: "removed", fileName: "spec.pdf" }])).toBe("Sam removed attachment spec.pdf from it");
  });
});

describe("one entry, one sentence", () => {
  it("joins several changes", () => {
    expect(task([{ type: "status", from: "todo", to: "review" }, { type: "reminder", from: null, to: "2026-12-14T09:00" }])).toBe(
      "Sam moved it to Review and set its due date to 14 Dec, 09:00",
    );
    expect(task([{ type: "status", from: "todo", to: "review" }, { type: "pinned", pinned: true }, { type: "title_edited" }])).toBe(
      "Sam moved it to Review, pinned it and edited the title",
    );
  });

  it("names the task once in a project's log, then says it", () => {
    const changes: ActivityChange[] = [
      { type: "status", from: "todo", to: "review" },
      { type: "reminder", from: "2026-12-12T09:00", to: "2026-12-14T09:00" },
    ];
    expect(inProject(changes)).toBe("Sam moved Build to Review and changed its due date from 12 Dec, 09:00 to 14 Dec, 09:00");
    expect(inProject([{ type: "reminder", from: null, to: "2026-12-14T09:00" }])).toBe("Sam set Build's due date to 14 Dec, 09:00");
    expect(inProject([{ type: "title_edited" }, { type: "description_edited" }])).toBe(
      "Sam edited the title of Build and edited its description",
    );
    expect(inProject([{ type: "subtask", action: "completed", subtask: other }])).toBe("Sam completed sub-task Write tests on Build");
    const segs = describeActivity(entry(changes), { perspective: "project" });
    expect(segs[1]).toEqual({ text: "Build", ref: { type: "task", id: 10 } });
  });

  it("an empty entry still reads", () => {
    expect(task([])).toBe("Sam made a change");
  });
});

describe("system changes name their cause", () => {
  it("with the action as the doer", () => {
    const shift = { kind: "shift" as const, subject: { type: "phase" as const, id: 1, name: "Design" } };
    expect(task([{ type: "reminder", from: "2026-12-12T09:00", to: "2026-12-14T09:00" }], { cause: shift })).toBe(
      "Sam's shift of Design changed its due date from 12 Dec, 09:00 to 14 Dec, 09:00",
    );
    const reopen = { kind: "reopen" as const, subject: { type: "task" as const, id: 20, name: "Write tests" } };
    expect(task([{ type: "status", from: "done", to: "in_progress" }], { cause: reopen })).toBe(
      "Sam's reopening of sub-task Write tests reopened it as In progress",
    );
    const move = { kind: "move" as const, subject: { type: "project" as const, id: 6, name: "App" } };
    expect(
      project([{ type: "project_shifted", from: { start: "2026-12-01", end: "2026-12-05" }, to: { start: "2026-12-03", end: "2026-12-07" }, projectsMoved: 3 }], {
        cause: move,
      }),
    ).toBe("Sam's move of App moved the project from 1 Dec – 5 Dec to 3 Dec – 7 Dec (3 projects moved)");
    const change = { kind: "change" as const, subject: { type: "task" as const, id: 4, name: "Twin" } };
    expect(task([{ type: "status", from: "todo", to: "done" }], { cause: change })).toBe("Sam's change to Twin completed it");
    const segs = describeActivity(entry([{ type: "reordered" }], { cause: shift }), { perspective: "task" });
    expect(segs).toContainEqual({ text: "Design", ref: { type: "phase", id: 1 } });
  });
});

describe("project changes", () => {
  const dates = (s: string, e: string) => ({ start: s, end: e });
  it("details, status and dates", () => {
    expect(project([{ type: "project_created" }])).toBe("Sam created the project");
    expect(project([{ type: "project_renamed", from: "Site", to: "Website" }])).toBe("Sam renamed the project from Site to Website");
    expect(project([{ type: "project_described" }])).toBe("Sam edited the project description");
    const bug = { id: 1, name: "Bug", color: "#f00" };
    const ui = { id: 2, name: "UI", color: "#0f0" };
    expect(project([{ type: "project_tags", added: [bug, ui], removed: [] }])).toBe("Sam tagged the project Bug and UI");
    expect(project([{ type: "project_tags", added: [], removed: [bug] }])).toBe("Sam removed tag Bug from the project");
    expect(project([{ type: "project_primary_tag", from: bug, to: ui }])).toBe("Sam made UI the project's primary tag");
    expect(project([{ type: "project_primary_tag", from: ui, to: null }])).toBe("Sam cleared the project's primary tag");
    expect(project([{ type: "project_status", from: "planning", to: "active" }])).toBe(
      "Sam changed the project status from Planning to Active",
    );
    expect(project([{ type: "project_dates", from: dates("2026-12-01", "2026-12-05"), to: dates("2026-12-01", "2026-12-09") }])).toBe(
      "Sam changed the project dates from 1 Dec – 5 Dec to 1 Dec – 9 Dec",
    );
    expect(
      project([{ type: "project_shifted", from: dates("2026-12-01", "2026-12-05"), to: dates("2026-12-02", "2026-12-06"), projectsMoved: 1 }]),
    ).toBe("Sam moved the project from 1 Dec – 5 Dec to 2 Dec – 6 Dec");
    expect(project([{ type: "project_pinned", pinned: true }])).toBe("Sam pinned the project's dates");
    expect(project([{ type: "project_pinned", pinned: false }])).toBe("Sam unpinned the project's dates");
  });

  it("members and subscribers", () => {
    expect(project([{ type: "member", action: "added", user: alex, role: "editor", fromRole: null }])).toBe("Sam added Alex as Editor");
    expect(project([{ type: "member", action: "role_changed", user: alex, role: "admin", fromRole: "editor" }])).toBe(
      "Sam changed Alex's role from Editor to Admin",
    );
    expect(project([{ type: "member", action: "removed", user: alex, role: null, fromRole: "editor" }])).toBe(
      "Sam removed Alex from the project",
    );
    expect(project([{ type: "subscriber", action: "added", user: alex, role: "approver" }])).toBe("Sam added Alex as Approver");
    expect(project([{ type: "subscriber", action: "changed", user: alex, role: "cc" }])).toBe("Sam made Alex CC");
    expect(project([{ type: "subscriber", action: "removed", user: alex, role: "notify" }])).toBe("Sam removed Alex as Notify");
  });

  it("project dependencies", () => {
    const app = { id: 6, name: "App" };
    expect(project([{ type: "project_dependency", action: "added", other: app, direction: "after" }])).toBe(
      "Sam chained the project after App",
    );
    expect(project([{ type: "project_dependency", action: "added", other: app, direction: "before" }])).toBe(
      "Sam chained App after the project",
    );
    expect(project([{ type: "project_dependency", action: "removed", other: app, direction: "after" }])).toBe(
      "Sam unchained the project from App",
    );
    expect(project([{ type: "project_dependency", action: "removed", other: app, direction: "before" }])).toBe(
      "Sam unchained App from the project",
    );
  });

  it("phase events", () => {
    const phase = { id: 2, name: "Build" };
    const d1 = dates("2026-12-01", "2026-12-05");
    const d2 = dates("2026-12-03", "2026-12-07");
    expect(project([{ type: "phase_added", phase }])).toBe("Sam added phase Build");
    expect(project([{ type: "phase_renamed", phase, from: "Make", to: "Build" }])).toBe("Sam renamed phase Make to Build");
    expect(project([{ type: "phase_described", phase }])).toBe("Sam edited the description of phase Build");
    expect(project([{ type: "phase_reordered", phase }])).toBe("Sam reordered phase Build");
    expect(project([{ type: "phase_moved", phase, from: d1, to: d2 }])).toBe("Sam moved phase Build from 1 Dec – 5 Dec to 3 Dec – 7 Dec");
    expect(project([{ type: "phase_dated", phase, from: d1, to: d2 }])).toBe(
      "Sam changed the dates of phase Build from 1 Dec – 5 Dec to 3 Dec – 7 Dec",
    );
    const none = { start: null, end: null };
    expect(project([{ type: "phase_dated", phase, from: none, to: d2 }])).toBe("Sam scheduled phase Build for 3 Dec – 7 Dec");
    expect(project([{ type: "phase_dated", phase, from: d1, to: none }])).toBe("Sam unscheduled phase Build");
    expect(project([{ type: "phase_dependency", action: "added", phase, other: { id: 1, name: "Design" } }])).toBe(
      "Sam made phase Build wait on Design",
    );
    expect(project([{ type: "phase_dependency", action: "removed", phase, other: { id: 1, name: "Design" } }])).toBe(
      "Sam stopped phase Build waiting on Design",
    );
    expect(project([{ type: "phase_unblocked", phase }])).toBe("Sam unblocked phase Build");
    expect(project([{ type: "phase_removed", phase }])).toBe("Sam removed phase Build");
    expect(project([{ type: "phase_archived", phase }])).toBe("Sam archived phase Build");
    expect(project([{ type: "phase_restored", phase }])).toBe("Sam restored phase Build");
    const segs = describeActivity(projectEntry([{ type: "phase_added", phase }]), { perspective: "project" });
    expect(segs).toEqual([{ text: "Sam added phase " }, { text: "Build", ref: { type: "phase", id: 2 } }]);
  });

  it("a former member reads by the name the server gives", () => {
    expect(project([{ type: "project_created" }], { actor: { id: null, name: "Former member", avatarUrl: null, accentColor: null } })).toBe(
      "Former member created the project",
    );
  });

  it("an unknown change type still reads", () => {
    expect(project([{ type: "something_new" } as unknown as ActivityChange])).toBe("Sam made a change");
  });
});

describe("changes made through an API key", () => {
  it("end with the key's name", () => {
    expect(task([{ type: "status", from: "todo", to: "review" }], { viaKey: "Claude desktop" })).toBe(
      "Sam moved it to Review via “Claude desktop”",
    );
    expect(project([{ type: "project_created" }], { viaKey: "CI" })).toBe("Sam created the project via “CI”");
  });

  it("name the key after a cause and after linked names", () => {
    const cause = { kind: "shift" as const, subject: { type: "phase" as const, id: 2, name: "Build" } };
    expect(task([{ type: "reordered" }], { cause, viaKey: "Bot" })).toBe("Sam's shift of Build reordered it via “Bot”");
    const segs = describeActivity(entry([{ type: "nested", into: other }], { viaKey: "Bot" }), { perspective: "task" });
    expect(segs.at(-1)).toEqual({ text: " via “Bot”" });
  });

  it("say nothing extra for changes made in the app", () => {
    expect(task([{ type: "reordered" }])).toBe("Sam reordered it");
  });

  it("leave out the key with omitVia (the log shows an MCP badge instead)", () => {
    const e = entry([{ type: "status", from: "todo", to: "review" }], { viaKey: "Claude desktop" });
    expect(activitySegmentsText(describeActivity(e, { perspective: "task", omitVia: true }))).toBe("Sam moved it to Review");
  });
});
