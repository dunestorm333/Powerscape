import { describe, expect, it } from "vitest";
import { confirmLabel, shiftConfirmation } from "./shiftConfirm";

const phases = [
  { id: 1, name: "Research", startDate: "2026-11-02", endDate: "2026-11-06" },
  { id: 2, name: "Design", startDate: "2026-11-09", endDate: "2026-11-13" },
  { id: 3, name: "Build", startDate: "2026-11-16", endDate: "2026-11-27" },
];

describe("shift confirmation", () => {
  it("a phase move that pushes dependents lists them after the moved phase and asks", () => {
    const vm = shiftConfirmation({
      kind: "phaseMove",
      subjectPhaseId: 2,
      projectEnd: "2026-12-31",
      phases,
      preview: {
        phaseChanges: [
          { phaseId: 2, oldStart: "2026-11-09", oldEnd: "2026-11-13", newStart: "2026-11-16", newEnd: "2026-11-20", shiftDays: 5 },
          { phaseId: 3, oldStart: "2026-11-16", oldEnd: "2026-11-27", newStart: "2026-11-23", newEnd: "2026-12-04", shiftDays: 5 },
        ],
      },
    });
    expect(vm.rows.map((r) => [r.name, r.isSubject, r.pastProjectEnd])).toEqual([
      ["Design", true, false],
      ["Build", false, false],
    ]);
    expect(vm.movedCount).toBe(2);
    expect(vm.dependentCount).toBe(1);
    expect(vm.summary).toBe("This will move 2 phases.");
    expect(vm.extension).toBeNull();
    expect(vm.needsConfirmation).toBe(true);
    expect(confirmLabel("phaseMove", vm)).toBe("Move 2 phases");
  });

  it("a phase move with no dependents and room in the project needs no confirmation", () => {
    const vm = shiftConfirmation({
      kind: "phaseMove",
      subjectPhaseId: 3,
      projectEnd: "2026-12-31",
      phases,
      preview: {
        phaseChanges: [
          { phaseId: 3, oldStart: "2026-11-16", oldEnd: "2026-11-27", newStart: "2026-11-17", newEnd: "2026-11-30", shiftDays: 1 },
        ],
      },
    });
    expect(vm.needsConfirmation).toBe(false);
  });

  it("a task due date that moves its phase end past the project offers an extension", () => {
    const vm = shiftConfirmation({
      kind: "taskDates",
      projectEnd: "2026-11-30",
      phases,
      preview: {
        phaseChanges: [],
        // The task's own phase isn't "moved", but its end comes back among the touched phases.
        phases: [{ id: 3, startDate: "2026-11-16", endDate: "2026-12-04" }],
      },
    });
    expect(vm.rows).toEqual([]);
    expect(vm.extension).toEqual({ from: "2026-11-30", to: "2026-12-04" });
    expect(vm.summary).toBe("No other phases move. A phase would end after the project.");
    expect(vm.needsConfirmation).toBe(true);
    expect(confirmLabel("taskDates", vm)).toBe("Save");
  });

  it("marks shifted phases that would pass the project end", () => {
    const vm = shiftConfirmation({
      kind: "dependency",
      projectEnd: "2026-11-30",
      phases,
      preview: {
        phaseChanges: [
          { phaseId: 3, oldStart: "2026-11-16", oldEnd: "2026-11-27", newStart: "2026-11-23", newEnd: "2026-12-04", shiftDays: 5 },
        ],
      },
    });
    expect(vm.rows[0]!.pastProjectEnd).toBe(true);
    expect(vm.extension?.to).toBe("2026-12-04");
    expect(confirmLabel("dependency", vm)).toBe("Link and move 1 phase");
    expect(confirmLabel("taskMove", vm)).toBe("Move task and 1 phase");
    expect(confirmLabel("taskCreate", { movedCount: 0 })).toBe("Add task");
  });

  it("doesn't ask again about a phase that already ran past the end when it gets no later", () => {
    const vm = shiftConfirmation({
      kind: "taskDates",
      projectEnd: "2026-11-20",
      phases,
      preview: { phaseChanges: [], phases: [{ id: 3, startDate: "2026-11-16", endDate: "2026-11-26" }] },
    });
    expect(vm.extension).toBeNull();
    expect(vm.needsConfirmation).toBe(false);
  });

  it("an empty phase counts as ending on its start", () => {
    const vm = shiftConfirmation({
      kind: "phaseMove",
      subjectPhaseId: 4,
      projectEnd: "2026-11-30",
      phases: [...phases, { id: 4, name: "Launch", startDate: "2026-11-20", endDate: null }],
      preview: {
        phaseChanges: [{ phaseId: 4, oldStart: "2026-11-20", oldEnd: null, newStart: "2026-12-07", newEnd: null, shiftDays: 11 }],
      },
    });
    expect(vm.rows[0]!.pastProjectEnd).toBe(true);
    expect(vm.extension?.to).toBe("2026-12-07");
  });
});
