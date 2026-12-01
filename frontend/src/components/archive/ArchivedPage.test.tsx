// @vitest-environment jsdom
/*
 * The Archived page's phases: listed with where they lived and how many tasks went with them,
 * restored or deleted for good; and a task archived before its phase waits for the phase.
 */
import type { ArchiveDTO, ArchivedPhaseDTO, ArchivedTaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { ArchivedPage } from "./ArchivedPage";

const PHASE: ArchivedPhaseDTO = {
  id: 3,
  name: "Build",
  projectId: 9,
  projectName: "Apollo",
  place: "roadmap",
  startDate: "2030-02-04",
  endDate: "2030-02-15",
  taskCount: 2,
  archivedAt: "2030-02-01T10:00:00.000Z",
  canRestore: true,
  canDelete: true,
};

const TASK: ArchivedTaskDTO = {
  id: 50,
  title: "Archived first",
  status: "todo",
  projectId: 9,
  projectName: "Apollo",
  phaseName: "Build",
  isPersonal: false,
  isBacklog: false,
  ownerName: null,
  subtaskCount: 0,
  parentTitle: null,
  archivedAt: "2030-01-30T10:00:00.000Z",
  canDelete: true,
  phaseArchived: true,
};

function renderPage(data: ArchiveDTO) {
  vi.spyOn(endpoints, "archive").mockResolvedValue(data);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ArchivedPage />
    </QueryClientProvider>,
  );
}

const section = (name: RegExp) => screen.getByRole("heading", { name }).closest("section")!;

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => {
  cleanup();
});

describe("archived phases", () => {
  it("are listed with their project, dates and task count, and restore", async () => {
    // Spied before rendering: the page's mutations hold the endpoint they were given.
    const restore = vi.spyOn(endpoints, "restorePhase").mockResolvedValue({ batchId: "b", phaseChanges: [] } as never);
    renderPage({ projects: [], phases: [PHASE], tasks: [] });
    await screen.findByText("Build");
    const phases = section(/Phases/);
    expect(phases.textContent).toContain("Apollo");
    expect(phases.textContent).toContain("2 tasks");
    fireEvent.click(within(phases).getByRole("button", { name: /Restore/ }));
    await waitFor(() => expect(restore.mock.calls[0]?.[0]).toBe(3));
  });

  it("are deleted for good only after a confirmation", async () => {
    const remove = vi.spyOn(endpoints, "deleteArchivedPhase").mockResolvedValue(undefined);
    renderPage({ projects: [], phases: [PHASE], tasks: [] });
    await screen.findByText("Build");
    fireEvent.click(within(section(/Phases/)).getByRole("button", { name: /Delete permanently/ }));
    const dialog = await screen.findByRole("dialog", { name: /Delete phase Build permanently/ });
    expect(dialog.textContent).toContain("its 2 tasks will be deleted");
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete permanently" }));
    await waitFor(() => expect(remove.mock.calls[0]?.[0]).toBe(3));
  });

  it("offer no restore without editing rights, and say an unscheduled phase was unscheduled", async () => {
    renderPage({ projects: [], phases: [{ ...PHASE, startDate: null, endDate: null, canRestore: false, canDelete: false }], tasks: [] });
    await screen.findByText("Build");
    const phases = section(/Phases/);
    expect(within(phases).queryByRole("button")).toBeNull();
    expect(phases.textContent).toContain("Apollo · Unscheduled");
  });

  it("hold back a task archived before its phase until the phase is restored", async () => {
    renderPage({ projects: [], phases: [PHASE], tasks: [TASK] });
    await screen.findByText("Archived first");
    const tasks = section(/Tasks/);
    expect(within(tasks).queryByRole("button", { name: /Restore/ })).toBeNull();
    expect(tasks.textContent).toContain("Restore its phase first");
  });
});
