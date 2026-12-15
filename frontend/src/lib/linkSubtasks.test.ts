import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { canLinkMore, candidateMeta, previewResult, subtaskCountLabel, subtasksConflict, unlinkedMessage } from "./linkSubtasks";

describe("subtasksConflict", () => {
  it("reads the counts of a SUBTASKS_CONFLICT 409", () => {
    const err = new ApiError(409, "Both tasks have sub-tasks", { subtaskCount: 2, targetSubtaskCount: 3, subtasks: [{ title: "a", status: "done" }, { title: "b", status: "todo" }], targetSubtasks: [{ title: "x", status: "todo" }], targetSharedWith: ["Ops"] }, "SUBTASKS_CONFLICT");
    expect(subtasksConflict(err)).toEqual({ subtaskCount: 2, targetSubtaskCount: 3, subtasks: [{ title: "a", status: "done" }, { title: "b", status: "todo" }], targetSubtasks: [{ title: "x", status: "todo" }], targetSharedWith: ["Ops"] });
  });
  it("ignores other errors", () => {
    expect(subtasksConflict(new ApiError(409, "Other", undefined, "OTHER"))).toBeNull();
    expect(subtasksConflict(new ApiError(400, "Bad", undefined, "SUBTASKS_CONFLICT"))).toBeNull();
    expect(subtasksConflict(new Error("x"))).toBeNull();
  });
});

describe("candidate labels", () => {
  it("pluralises sub-task counts", () => {
    expect([0, 1, 4].map(subtaskCountLabel)).toEqual(["No sub-tasks", "1 sub-task", "4 sub-tasks"]);
  });
  it("joins phase, owner and count", () => {
    expect(candidateMeta({ phaseName: "Build", ownerName: "Ada", subtaskCount: 2, linkedCount: 0 })).toBe("Build · Ada · 2 sub-tasks");
    expect(candidateMeta({ phaseName: "", ownerName: null, subtaskCount: 0, linkedCount: 0 })).toBe("Unassigned · No sub-tasks");
  });
  it("says how many tasks a root is linked with", () => {
    expect(candidateMeta({ phaseName: "Build", ownerName: "Ada", subtaskCount: 2, linkedCount: 1 })).toBe("Build · Ada · 2 sub-tasks · Linked with 1 task");
    expect(candidateMeta({ phaseName: "", ownerName: "Ada", subtaskCount: 0, linkedCount: 3 })).toBe("Ada · No sub-tasks · Linked with 3 tasks");
  });
});

describe("link groups", () => {
  it("only an unlinked top-level task or a root can link more", () => {
    expect(canLinkMore({ id: 1, parentId: null, linkRootId: null })).toBe(true);
    expect(canLinkMore({ id: 1, parentId: null, linkRootId: 1 })).toBe(true);
    expect(canLinkMore({ id: 2, parentId: null, linkRootId: 1 })).toBe(false);
    expect(canLinkMore({ id: 3, parentId: 1, linkRootId: null })).toBe(false);
  });
  it("names one partner, or counts several", () => {
    expect(unlinkedMessage({ title: "A" }, [{ title: "B" }])).toBe("Unlinked sub-tasks of “A” and “B”");
    expect(unlinkedMessage({ title: "A" }, [{ title: "B" }, { title: "C" }])).toBe("Unlinked sub-tasks of “A” from 2 tasks");
  });
});

const t = (title: string) => ({ title, status: "todo" as const });
describe("previewResult", () => {
  const d = (title: string) => ({ title, status: "done" as const });
  it("merge: this task's then the target's; the target is all open, this task keeps its own statuses", () => {
    const r = previewResult("merge", [d("a"), t("b")], [d("x")]);
    expect(r.task).toEqual([d("a"), t("b"), t("x")]);
    expect(r.target).toEqual([t("a"), t("b"), t("x")]);
  });
  it("overwrite: both end with this task's list, open on the target", () => {
    const r = previewResult("overwrite", [d("a"), t("b")], [d("x")]);
    expect(r.task).toEqual([d("a"), t("b")]);
    expect(r.target).toEqual([t("a"), t("b")]);
  });
});
