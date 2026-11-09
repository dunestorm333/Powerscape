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

  it("setting a phase's end past the project's end offers an extension", () => {
    const vm = shiftConfirmation({
      kind: "phaseMove",
      subjectPhaseId: 3,
      projectEnd: "2026-11-30",
      phases,
      preview: {
        phaseChanges: [
          { phaseId: 3, oldStart: "2026-11-16", oldEnd: "2026-11-27", newStart: "2026-11-16", newEnd: "2026-12-04", shiftDays: 0 },
        ],
      },
    });
    expect(vm.rows.map((r) => [r.name, r.isSubject, r.pastProjectEnd])).toEqual([["Build", true, true]]);
    expect(vm.dependentCount).toBe(0);
    expect(vm.extension).toEqual({ from: "2026-11-30", to: "2026-12-04" });
    expect(vm.summary).toBe("This will move 1 phase. A phase would end after the project.");
    expect(vm.needsConfirmation).toBe(true);
    expect(confirmLabel("phaseMove", vm)).toBe("Move 1 phase");
  });

  it("doesn't ask again about a phase that already ran past the end when it gets no later", () => {
    const vm = shiftConfirmation({
      kind: "phaseMove",
      subjectPhaseId: 3,
      projectEnd: "2026-11-20",
      phases,
      preview: {
        phaseChanges: [
          { phaseId: 3, oldStart: "2026-11-16", oldEnd: "2026-11-27", newStart: "2026-11-16", newEnd: "2026-11-26", shiftDays: 0 },
        ],
      },
    });
    expect(vm.extension).toBeNull();
    expect(vm.needsConfirmation).toBe(false);
  });

  it("ignores phases without dates (the personal board)", () => {
    const vm = shiftConfirmation({
      kind: "dependency",
      projectEnd: "2026-11-30",
      phases: [...phases, { id: 9, name: "Board", startDate: null, endDate: null }],
      preview: { phaseChanges: [] },
    });
    expect(vm.extension).toBeNull();
    expect(vm.needsConfirmation).toBe(false);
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
    expect(confirmLabel("dependency", { movedCount: 0, dependentCount: 0 })).toBe("Link");
  });

  it("a schedule marks the phases set by the user and counts only the pushed ones as dependents", () => {
    const vm = shiftConfirmation({
      kind: "schedule",
      editedPhaseIds: [1, 2],
      projectEnd: "2026-12-31",
      phases,
      preview: {
        phaseChanges: [
          { phaseId: 1, oldStart: "2026-11-02", oldEnd: "2026-11-06", newStart: "2026-11-02", newEnd: "2026-11-13", shiftDays: 0 },
          { phaseId: 2, oldStart: "2026-11-09", oldEnd: "2026-11-13", newStart: "2026-11-16", newEnd: "2026-11-20", shiftDays: 5 },
          { phaseId: 3, oldStart: "2026-11-16", oldEnd: "2026-11-27", newStart: "2026-11-23", newEnd: "2026-12-04", shiftDays: 5 },
        ],
      },
    });
    expect(vm.rows.map((r) => [r.name, r.isSubject])).toEqual([
      ["Research", true],
      ["Design", true],
      ["Build", false],
    ]);
    expect(vm.dependentCount).toBe(1);
    expect(vm.summary).toBe("This also pushes 1 phase waiting on the ones you changed.");
    expect(vm.needsConfirmation).toBe(true);
    expect(confirmLabel("schedule", vm)).toBe("Save and push 1 phase");
  });

  it("a schedule that moves nothing else saves without asking, unless the project would be outgrown", () => {
    const edited = { phaseId: 3, oldStart: "2026-11-16", oldEnd: "2026-11-27", newStart: "2026-11-17", newEnd: "2026-11-30", shiftDays: 1 };
    const quiet = shiftConfirmation({ kind: "schedule", editedPhaseIds: [3], projectEnd: "2026-12-31", phases, preview: { phaseChanges: [edited] } });
    expect(quiet.needsConfirmation).toBe(false);
    expect(quiet.summary).toBe("No other phases move.");
    expect(confirmLabel("schedule", quiet)).toBe("Save dates");
    const tight = shiftConfirmation({ kind: "schedule", editedPhaseIds: [3], projectEnd: "2026-11-27", phases, preview: { phaseChanges: [edited] } });
    expect(tight.extension).toEqual({ from: "2026-11-27", to: "2026-11-30" });
    expect(tight.needsConfirmation).toBe(true);
  });

  it("lists the dependent projects a project date change also moves, not the project the user set", () => {
    const vm = shiftConfirmation({
      kind: "schedule",
      projectId: 7,
      projectNameOf: (id) => (id === 8 ? "Beta" : "Other"),
      projectEnd: "2027-01-01",
      phases,
      preview: {
        phaseChanges: [],
        projectChanges: [
          { projectId: 7, oldStart: "2026-11-02", oldEnd: "2026-12-31", newStart: "2026-11-02", newEnd: "2027-01-01" },
          { projectId: 8, oldStart: "2027-01-04", oldEnd: "2027-02-26", newStart: "2027-01-18", newEnd: "2027-03-12" },
        ],
      },
    });
    expect(vm.projectRows).toEqual([
      { projectId: 8, name: "Beta", oldStart: "2027-01-04", oldEnd: "2027-02-26", newStart: "2027-01-18", newEnd: "2027-03-12" },
    ]);
    expect(vm.summary).toBe("No other phases move. This also moves 1 dependent project.");
    expect(vm.needsConfirmation).toBe(true);
  });
});
