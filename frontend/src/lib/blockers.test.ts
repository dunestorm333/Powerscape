// @vitest-environment jsdom
import type { PhaseBlockerRefDTO, TaskBlockerRefDTO } from "@powerscape/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blockedMoveWarning, blockerList, blockerTarget, confirmBlockedMove, openBlockers } from "./blockers";

const ref = (taskId: number, over: Partial<TaskBlockerRefDTO> = {}): TaskBlockerRefDTO => ({
  taskId,
  title: `T${taskId}`,
  done: false,
  projectId: 1,
  place: "roadmap",
  available: true,
  ...over,
});
const phaseRef = (phaseId: number, over: Partial<PhaseBlockerRefDTO> = {}): PhaseBlockerRefDTO => ({
  phaseId,
  title: `P${phaseId}`,
  projectId: 1,
  projectName: "Alpha",
  place: "roadmap",
  done: false,
  available: true,
  ...over,
});
const task = (blockedBy: TaskBlockerRefDTO[], status: "todo" | "in_progress" | "done" = "todo", blockedByPhases: PhaseBlockerRefDTO[] = []) => ({
  title: "Build",
  status,
  blockedBy,
  blockedByPhases,
});

afterEach(() => vi.restoreAllMocks());

describe("blockers", () => {
  it("counts only blockers that aren't done", () => {
    expect(openBlockers(task([ref(1), ref(2, { done: true })])).map((r) => r.title)).toEqual(["T1"]);
  });

  it("names blockers for a sentence, hiding ones the reader can't see", () => {
    expect(blockerList([ref(1)])).toBe("“T1”");
    expect(blockerList([ref(1), ref(2, { available: false, title: "" })])).toBe("“T1” and a task you can't see");
    expect(blockerList([ref(1), ref(2), ref(3), ref(4), ref(5)])).toBe("“T1”, “T2”, “T3” and 2 more");
  });

  it("warns before starting or finishing a task with an open blocker, never when moving back to To do", () => {
    expect(blockedMoveWarning(task([ref(1)]), "in_progress")).toBe("“Build” is still waiting on “T1”. Move it to In progress anyway?");
    expect(blockedMoveWarning(task([ref(1)]), "done")).toMatch(/Move it to Done anyway/);
    expect(blockedMoveWarning(task([ref(1)], "done"), "todo")).toBeNull();
    expect(blockedMoveWarning(task([ref(1, { done: true })]), "done")).toBeNull();
    expect(blockedMoveWarning(task([]), "done")).toBeNull();
  });

  it("goes ahead only once the warning is accepted", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    expect(confirmBlockedMove(task([ref(1)]), "done")).toBe(false);
    confirm.mockReturnValue(true);
    expect(confirmBlockedMove(task([ref(1)]), "done")).toBe(true);
    confirm.mockClear();
    expect(confirmBlockedMove(task([]), "done")).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("counts a phase with open tasks as a blocker, and names it as a phase", () => {
    const t = task([ref(1)], "todo", [phaseRef(7), phaseRef(8, { done: true })]);
    expect(openBlockers(t)).toHaveLength(2);
    expect(blockedMoveWarning(t, "done")).toBe("“Build” is still waiting on “T1” and the “P7” phase. Move it to Done anyway?");
    expect(blockerList([phaseRef(9, { available: false, title: "" })])).toBe("a phase you can't see");
  });

  it("opens a blocker where it lives, and not at all when it's out of sight", () => {
    expect(blockerTarget(ref(4))).toEqual({ to: "/projects/$projectId/tasks/$taskId", params: { projectId: "1", taskId: "4" } });
    expect(blockerTarget(ref(4, { place: "backlog" }))).toEqual({ to: "/backlog", search: { task: 4 } });
    expect(blockerTarget(ref(4, { place: "board" }))).toEqual({ to: "/board", search: { task: 4 } });
    expect(blockerTarget(ref(4, { available: false, projectId: null, place: null }))).toBeNull();
  });
});
