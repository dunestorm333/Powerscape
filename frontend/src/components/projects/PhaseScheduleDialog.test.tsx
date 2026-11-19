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

function open(myRole: ProjectRole) {
  const onSave = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PhaseScheduleDialog open onClose={() => {}} project={project(myRole)} phases={phases} onSave={onSave} />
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
