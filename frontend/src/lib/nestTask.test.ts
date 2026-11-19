import { describe, expect, it } from "vitest";
import { canNestInto, isMirrored, nestConfirmMessage, nestLosses } from "./nestTask";

const t = (over: Partial<Parameters<typeof canNestInto>[0]> = {}) => ({
  id: 1,
  parentId: null,
  linkedWithId: null,
  status: "todo" as const,
  reminderAt: null,
  isPinned: false,
  title: "Task",
  ...over,
});

describe("canNestInto", () => {
  it("allows a plain task into another top-level task", () => {
    expect(canNestInto(t({ id: 1 }), t({ id: 2 }), [])).toBe(true);
  });
  it("refuses itself, a sub-task as parent and its own parent", () => {
    expect(canNestInto(t({ id: 1 }), t({ id: 1 }), [])).toBe(false);
    expect(canNestInto(t({ id: 1 }), t({ id: 2, parentId: 3 }), [])).toBe(false);
    expect(canNestInto(t({ id: 1, parentId: 2 }), t({ id: 2 }), [])).toBe(false);
  });
  it("refuses a linked task and a mirrored sub-task, but moves a plain sub-task", () => {
    const linkedParent = t({ id: 5, linkedWithId: 6 });
    expect(canNestInto(t({ id: 1, linkedWithId: 9 }), t({ id: 2 }), [])).toBe(false);
    expect(canNestInto(t({ id: 1, parentId: 5 }), t({ id: 2 }), [linkedParent])).toBe(false);
    expect(canNestInto(t({ id: 1, parentId: 7 }), t({ id: 2 }), [t({ id: 7 })])).toBe(true);
    expect(isMirrored({ parentId: 5 }, [linkedParent])).toBe(true);
  });
});

describe("nestLosses / nestConfirmMessage", () => {
  it("is empty for a plain To do or Done task, and for a sub-task", () => {
    expect(nestLosses(t(), 0)).toEqual([]);
    expect(nestLosses(t({ status: "done" }), 0)).toEqual([]);
    expect(nestLosses(t({ parentId: 4, isPinned: true }), 0)).toEqual([]);
    expect(nestConfirmMessage(t(), { title: "P" }, 0)).toBeNull();
  });
  it("names the sub-tasks, status and reminder, not the pin it keeps", () => {
    const losses = nestLosses(t({ status: "review", reminderAt: "2030-01-01T09:00", isPinned: true }), 2);
    expect(losses).toHaveLength(3);
    expect(losses.join(" ")).not.toContain("pin");
    expect(losses[0]).toContain("2 sub-tasks will be deleted");
    const msg = nestConfirmMessage(t({ status: "in_progress" }), { title: "Parent" }, 1)!;
    expect(msg).toContain("“Task” a sub-task of “Parent”");
    expect(msg).toContain("Its 1 sub-task will be deleted");
    expect(msg).toContain("To do");
  });
});
