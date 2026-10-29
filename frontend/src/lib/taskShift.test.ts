import { defaultCalendar } from "@powerscape/shared";
import { describe, expect, it } from "vitest";
import { shiftConfirmation } from "./shiftConfirm";
import { previewTaskPlacement } from "./taskShift";

// Research -> Design -> Build (finish -> start), in November 2026 (Mondays: 2, 9, 16, 23, 30).
const phases = [
  { id: 1, name: "Research", startDate: "2026-11-02", endDate: "2026-11-13" },
  { id: 2, name: "Design", startDate: "2026-11-16", endDate: "2026-11-20" },
  { id: 3, name: "Build", startDate: "2026-11-23", endDate: "2026-11-27" },
];
const tasks = [
  { id: 10, phaseId: 1, startDate: "2026-11-02", dueDate: "2026-11-06" },
  { id: 11, phaseId: 1, startDate: "2026-11-09", dueDate: "2026-11-13" },
  { id: 20, phaseId: 2, startDate: "2026-11-16", dueDate: "2026-11-20" },
  { id: 30, phaseId: 3, startDate: "2026-11-23", dueDate: "2026-11-27" },
];
const dependencies = [
  { sourcePhaseId: 1, targetPhaseId: 2 },
  { sourcePhaseId: 2, targetPhaseId: 3 },
];
const schedule = { phases, tasks, dependencies };
const confirm = (preview: ReturnType<typeof previewTaskPlacement>, projectEnd = "2026-12-31") =>
  shiftConfirmation({ kind: "taskMove", preview, phases, projectEnd });

describe("task placement preview", () => {
  it("moving a phase's last task out shortens its end and shifts nothing", () => {
    const preview = previewTaskPlacement(
      schedule,
      { taskId: 11, phaseId: 2, startDate: "2026-11-16", dueDate: "2026-11-20" },
      defaultCalendar,
    );
    expect(preview.phaseChanges).toEqual([]);
    expect(preview.phases).toEqual([
      { id: 1, startDate: "2026-11-02", endDate: "2026-11-06" },
      { id: 2, startDate: "2026-11-16", endDate: "2026-11-20" },
    ]);
    expect(confirm(preview).needsConfirmation).toBe(false);
  });

  it("moving a task into an earlier phase past its end pushes the dependents (source and target both touched)", () => {
    const preview = previewTaskPlacement(
      schedule,
      { taskId: 20, phaseId: 1, startDate: "2026-11-16", dueDate: "2026-11-20" },
      defaultCalendar,
    );
    // Research now ends 20 Nov; Design (now empty) starts after it, and Build after Design.
    expect(preview.phaseChanges.map((c) => [c.phaseId, c.oldStart, c.oldEnd, c.newStart, c.newEnd])).toEqual([
      // "From" is the phase as shown now (its task still in it), not its re-derived empty end.
      [2, "2026-11-16", "2026-11-20", "2026-11-23", null],
      [3, "2026-11-23", "2026-11-27", "2026-11-24", "2026-11-30"],
    ]);
    expect(preview.phases).toEqual([
      { id: 1, startDate: "2026-11-02", endDate: "2026-11-20" },
      { id: 2, startDate: "2026-11-23", endDate: null },
    ]);
    const vm = confirm(preview);
    expect(vm.needsConfirmation).toBe(true);
    expect(vm.summary).toBe("This will move 2 phases.");
  });

  it("a new task past a phase end pushes its dependents", () => {
    const preview = previewTaskPlacement(
      schedule,
      { taskId: null, phaseId: 2, startDate: "2026-11-16", dueDate: "2026-11-25" },
      defaultCalendar,
    );
    expect(preview.phaseChanges.map((c) => [c.phaseId, c.newStart])).toEqual([[3, "2026-11-26"]]);
    expect(confirm(preview).needsConfirmation).toBe(true);
  });

  it("a new task in the last phase past the project end offers an extension, without other shifts", () => {
    const preview = previewTaskPlacement(
      schedule,
      { taskId: null, phaseId: 3, startDate: "2026-11-23", dueDate: "2026-12-04" },
      defaultCalendar,
    );
    expect(preview.phaseChanges).toEqual([]);
    const vm = confirm(preview, "2026-11-30");
    expect(vm.extension).toEqual({ from: "2026-11-30", to: "2026-12-04" });
    expect(vm.needsConfirmation).toBe(true);
  });

  it("a task added within its phase needs no confirmation", () => {
    const preview = previewTaskPlacement(
      schedule,
      { taskId: null, phaseId: 1, startDate: "2026-11-03", dueDate: "2026-11-05" },
      defaultCalendar,
    );
    expect(preview.phaseChanges).toEqual([]);
    expect(confirm(preview).needsConfirmation).toBe(false);
  });
});
