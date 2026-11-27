// @vitest-environment jsdom
import type { PhaseDTO, ProjectDTO, ProjectRole } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { PhaseScheduleDialog } from "./PhaseScheduleDialog";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
beforeEach(() => {
  vi.spyOn(endpoints, "workspaceSettings").mockResolvedValue({ workingWeekends: false } as never);
});

const project = (myRole: ProjectRole) =>
  ({ id: 1, name: "Alpha", status: "active", startDate: "2030-01-07", predictedEndDate: "2030-01-25", myRole }) as ProjectDTO;
const phases = [{ id: 10, name: "Build", startDate: "2030-01-07", endDate: "2030-01-18", orderIndex: 0 }] as unknown as PhaseDTO[];

function open(myRole: ProjectRole, list: PhaseDTO[] = phases) {
  const onSave = vi.fn().mockResolvedValue("applied");
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PhaseScheduleDialog open onClose={() => {}} project={project(myRole)} phases={list} onSave={onSave} />
    </QueryClientProvider>,
  );
  return onSave;
}

describe("the Schedule dialog", () => {
  it("is read-only with a note for an editor", () => {
    const onSave = open("editor");
    expect(screen.getByText("Only the project owner or an admin can reschedule.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Save dates/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Compact phases/ })).toBeNull();
    expect(screen.getByText("Close", { selector: "button" })).toBeTruthy();
    // Days can be looked at, but clicking one pins nothing.
    fireEvent.click(document.querySelector('[data-day="2030-01-09"]')!);
    expect(screen.queryByText("edited")).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("lets an admin pin and save dates", () => {
    open("admin");
    expect(screen.queryByText("Only the project owner or an admin can reschedule.")).toBeNull();
    fireEvent.click(document.querySelector('[data-day="2030-01-09"]')!);
    expect(screen.getByText("edited")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Save dates/ })).toBeTruthy();
  });
});

describe("scheduling an unscheduled phase", () => {
  const withNew = [...phases, { id: 11, name: "Launch", startDate: null, endDate: null, orderIndex: 1 }] as unknown as PhaseDTO[];

  it("lists it as Unscheduled, and pinning a day gives it its first dates, which Save sends", async () => {
    const onSave = open("admin", withNew);
    const row = document.querySelector<HTMLElement>('[data-unscheduled-phase="11"]')!;
    expect(row.textContent).toContain("Launch");
    expect(row.textContent).toContain("Unscheduled");
    fireEvent.click(row.querySelector("button")!);
    fireEvent.click(document.querySelector('[data-day="2030-01-21"]')!);
    fireEvent.click(document.querySelector('[data-day="2030-01-23"]')!);
    expect(document.querySelector('[data-unscheduled-phase="11"]')).toBeNull();
    expect(screen.getByText("scheduled")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Save dates/ }));
    await vi.waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toEqual({ phases: [{ id: 11, startDate: "2030-01-21", endDate: "2030-01-23" }] });
  });

  it("shows it to an editor without letting them schedule it", () => {
    open("editor", withNew);
    expect(document.querySelector('[data-unscheduled-phase="11"]')!.textContent).toContain("Unscheduled");
    fireEvent.click(document.querySelector('[data-unscheduled-phase="11"] button')!);
    fireEvent.click(document.querySelector('[data-day="2030-01-21"]')!);
    expect(document.querySelector('[data-unscheduled-phase="11"]')).toBeTruthy();
  });
});

describe("removing a phase's schedule", () => {
  it("takes the selected phase's dates away and saves it as unscheduled", async () => {
    const onSave = open("admin");
    fireEvent.click(screen.getByRole("button", { name: /^Build/ }));
    fireEvent.click(screen.getByRole("button", { name: /Remove schedule/ }));
    const row = document.querySelector<HTMLElement>('[data-unscheduled-phase="10"]')!;
    expect(row.textContent).toContain("unscheduled");
    expect(screen.getByText("1 unscheduled")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Save dates/ }));
    await vi.waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![0]).toEqual({ phases: [], unschedule: [10] });
  });

  it("is undone in the dialog by pinning the phase's days again", () => {
    open("admin");
    fireEvent.click(screen.getByRole("button", { name: /^Build/ }));
    fireEvent.click(screen.getByRole("button", { name: /Remove schedule/ }));
    fireEvent.click(document.querySelector('[data-unscheduled-phase="10"] button')!);
    fireEvent.click(document.querySelector('[data-day="2030-01-07"]')!);
    fireEvent.click(document.querySelector('[data-day="2030-01-18"]')!);
    expect(document.querySelector('[data-unscheduled-phase="10"]')).toBeNull();
    expect(screen.getByText("No changes")).toBeTruthy();
  });

  it("isn't offered to someone who can't reschedule", () => {
    open("editor");
    expect(screen.queryByRole("button", { name: /Remove schedule/ })).toBeNull();
  });
});
