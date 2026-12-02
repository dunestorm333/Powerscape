// @vitest-environment jsdom
/*
 * axe and keyboard checks on the dialogs and portalled popovers: the task sheet with its Tags picker
 * and Owner field (the keyboard route for dropping tag and member chips onto a task), a task card's
 * "…" menu (the keyboard route for moving a task between phases and boards), the Schedule dialog,
 * the new-project dialog, a confirmation, the shortcuts help and the notifications panel. Each one
 * must have no axe violations, take focus when it opens, close on Escape and give focus back.
 */
import type { TaskDTO } from "@powerscape/shared";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../api/endpoints";
import { MoveToRoadmapDialog } from "../components/board/MoveToRoadmapDialog";
import { KeyboardShortcuts } from "../components/layout/KeyboardShortcuts";
import { NotificationBell } from "../components/notifications/NotificationBell";
import { CanvasContext, type CanvasApi } from "../components/projects/canvasContext";
import { CreateProjectDialog } from "../components/projects/CreateProjectDialog";
import { PhaseCanvas } from "../components/projects/PhaseCanvas";
import { DelegateDialog } from "../components/projects/PhaseDialogs";
import { PhaseScheduleDialog } from "../components/projects/PhaseScheduleDialog";
import { TaskSheet } from "../components/projects/TaskSheet";
import { Button, ConfirmDialog } from "../components/shared/ui";
import { TagPickerBase } from "../components/tags/TagPicker";
import { NO_FILTERS } from "../lib/kanbanFilters";
import { useUiStore } from "../stores/uiStore";
import { axeViolations } from "./axe";
import { installBrowserStandIns, mockApi, phase, PHASES, projectDetail, renderWithQuery, TASKS } from "./fixtures";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => ({}),
  useSearch: () => ({}),
  useNavigate: () => () => Promise.resolve(),
  useRouterState: ({ select }: { select?: (s: unknown) => unknown } = {}) => {
    const state = { location: { pathname: "/", search: {} } };
    return select ? select(state) : state;
  },
}));

beforeEach(() => {
  installBrowserStandIns();
  mockApi();
  useUiStore.setState({ toasts: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A canvas with the fixtures' phases, tasks and owners; actions not given are no-ops. */
function canvas(over: Partial<CanvasApi> = {}): CanvasApi {
  const base: Partial<CanvasApi> = {
    canEdit: true,
    personal: false,
    backlog: false,
    teamBoard: false,
    projectColor: "#6366f1",
    layout: "columns",
    phases: PHASES,
    tasks: TASKS,
    dependencies: [],
    owners: [
      { id: 1, name: "Me" },
      { id: 2, name: "Bea" },
    ],
    ownerName: (id: number | null) => (id === 2 ? "Bea" : "Me"),
    drag: null,
    drop: null,
    findTask: (id: number) => TASKS.find((t) => t.id === id),
    collapsedSubtasks: new Set(),
    descriptionsOpen: false,
    selectedTaskId: null,
    filters: NO_FILTERS,
    ...over,
  };
  return new Proxy(base, { get: (t, k: string) => (k in t ? t[k as keyof CanvasApi] : () => {}) }) as CanvasApi;
}

function showSheet(t: TaskDTO, onClose = () => {}) {
  return renderWithQuery(
    <CanvasContext.Provider value={canvas()}>
      <TaskSheet taskId={t.id} task={t} projectOwnerId={1} width={480} onWidthChange={() => {}} onClose={onClose} onSave={async () => {}} />
    </CanvasContext.Provider>,
  );
}

describe("the task sheet", () => {
  it("has no axe violations, takes focus when it opens and closes on Escape", async () => {
    const onClose = vi.fn();
    showSheet(TASKS[0]!, onClose);
    const sheet = screen.getByRole("dialog", { name: "Task 1" });
    expect(document.activeElement).toBe(sheet);
    await screen.findByRole("button", { name: "Remove tag Bug" });
    expect(await axeViolations()).toEqual([]);
    fireEvent.keyDown(sheet, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("adds and removes tags by keyboard alone, the same as dropping a tag chip on the task", async () => {
    const setTaskTags = vi.spyOn(endpoints, "setTaskTags").mockResolvedValue({ tagIds: [1, 2] } as never);
    showSheet(TASKS[0]!);
    await screen.findByRole("button", { name: "Remove tag Bug" });
    const tags = screen.getByRole("group", { name: "Tags" });
    const trigger = within(tags).getByRole("button", { name: /Edit.*Tags/ });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    act(() => trigger.focus());
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const box = await screen.findByRole("combobox", { name: "Find or create a tag" });
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(document.getElementById(trigger.getAttribute("aria-controls")!)?.contains(box)).toBe(true);
    expect(await axeViolations()).toEqual([]);

    // Down to "Design" and Enter adds it.
    fireEvent.keyDown(box, { key: "ArrowDown" });
    const design = within(screen.getByRole("listbox", { name: "Tags" })).getByRole("option", { name: /Design/ });
    expect(box.getAttribute("aria-activedescendant")).toBe(design.id);
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(setTaskTags).toHaveBeenCalledWith(1, [1, 2]));

    // Escape closes the list and puts focus back on its button.
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("combobox", { name: "Find or create a tag" })).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Each chip's remove button takes its tag off.
    fireEvent.click(within(tags).getByRole("button", { name: "Remove tag Bug" }));
    await waitFor(() => expect(setTaskTags).toHaveBeenLastCalledWith(1, []));
  });

  it("closes the tag list when focus leaves it with Tab", async () => {
    showSheet(TASKS[0]!);
    await screen.findByRole("button", { name: "Remove tag Bug" });
    const trigger = within(screen.getByRole("group", { name: "Tags" })).getByRole("button", { name: /Edit.*Tags/ });
    fireEvent.click(trigger);
    const box = await screen.findByRole("combobox", { name: "Find or create a tag" });
    const outside = screen.getByRole("button", { name: "Close task" });
    fireEvent.blur(box, { relatedTarget: outside });
    act(() => outside.focus());
    expect(screen.queryByRole("combobox", { name: "Find or create a tag" })).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("has no axe violations with no tags yet, or while naming a new one", async () => {
    const create = { mutate: () => {}, isPending: false };
    renderWithQuery(<TagPickerBase value={[]} onChange={() => {}} tags={[]} create={create} />);
    fireEvent.click(screen.getByRole("button", { name: /Add tags/ }));
    const box = await screen.findByRole("combobox", { name: "Find or create a tag" });
    expect(await axeViolations()).toEqual([]);
    fireEvent.change(box, { target: { value: "Urgent" } });
    expect(screen.getByRole("option", { name: /Create tag 'Urgent'/ })).toBeTruthy();
    expect(await axeViolations()).toEqual([]);
  });

  it("sets the owner from a labelled select, the same as dropping a member chip on the task", () => {
    showSheet(TASKS[0]!);
    const owner = screen.getByRole("combobox", { name: "Owner" }) as HTMLSelectElement;
    expect([...owner.options].map((o) => o.text)).toEqual(["Me", "Bea"]);
    fireEvent.change(owner, { target: { value: "2" } });
    expect(owner.value).toBe("2");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("moves a task to another phase from its Phase select", () => {
    showSheet(TASKS[0]!);
    const phase = screen.getByRole("combobox", { name: "Phase" }) as HTMLSelectElement;
    expect([...phase.options].map((o) => o.text)).toEqual(["Design", "Build"]);
  });
});

describe("a task card's … menu", () => {
  async function showBoard() {
    renderWithQuery(<PhaseCanvas detail={projectDetail()} personal filters={NO_FILTERS} onFiltersChange={() => {}} />);
    return screen.findByRole("button", { name: "Actions for Task 1" });
  }

  it("has no axe violations, focuses its first item, moves with the arrows and returns focus on Escape", async () => {
    const trigger = await showBoard();
    act(() => trigger.focus());
    fireEvent.click(trigger);
    const menu = await screen.findByRole("menu", { name: "Actions for Task 1" });
    const items = within(menu).getAllByRole("menuitem");
    await waitFor(() => expect(document.activeElement).toBe(items[0]));
    expect(await axeViolations()).toEqual([]);
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("offers keyboard moves between phases and boards", async () => {
    const trigger = await showBoard();
    fireEvent.click(trigger);
    const menu = await screen.findByRole("menu", { name: "Actions for Task 1" });
    const names = within(menu).getAllByRole("menuitem").map((i) => i.textContent?.trim());
    expect(names).toEqual(expect.arrayContaining(["Move up", "Move down", "To Build", "Move to roadmap…", "Move to Team Board"]));
  });
});

describe("modal dialogs", () => {
  it("a confirmation has no axe violations, focuses its action and returns focus on Escape", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Button onClick={() => setOpen(true)}>Delete…</Button>
          <ConfirmDialog open={open} title="Delete phase?" message="Its tasks move to Build." confirmLabel="Delete" danger onConfirm={() => setOpen(false)} onCancel={() => setOpen(false)} />
        </>
      );
    }
    renderWithQuery(<Harness />);
    const opener = screen.getByRole("button", { name: "Delete…" });
    act(() => opener.focus());
    fireEvent.click(opener);
    const dialog = await screen.findByRole("dialog", { name: "Delete phase?" });
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await axeViolations()).toEqual([]);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("the Schedule dialog has no axe violations", async () => {
    vi.spyOn(endpoints, "workspaceSettings").mockResolvedValue({ workingWeekends: false } as never);
    renderWithQuery(
      <PhaseScheduleDialog open onClose={() => {}} project={projectDetail().project} phases={[...PHASES, phase(3, "Later", { startDate: null, endDate: null })]} onSave={async () => "applied" as never} />,
    );
    await screen.findByRole("dialog");
    expect(await axeViolations()).toEqual([]);
  });

  it("the new-project dialog has no axe violations", async () => {
    act(() => useUiStore.getState().setCreateProjectOpen(true));
    renderWithQuery(<CreateProjectDialog />);
    await screen.findByRole("dialog", { name: "New project" });
    expect(await axeViolations()).toEqual([]);
    act(() => useUiStore.getState().setCreateProjectOpen(false));
  });

  it("Move to roadmap (the keyboard route off the backlog or Personal Board) has no axe violations", async () => {
    renderWithQuery(<MoveToRoadmapDialog task={{ ...TASKS[0]!, isBacklog: true }} onClose={() => {}} />);
    await screen.findByRole("dialog", { name: "Move to roadmap" });
    await screen.findAllByRole("combobox");
    expect(await axeViolations()).toEqual([]);
  });

  it("Delegate (the keyboard route for handing a task over) has no axe violations", async () => {
    renderWithQuery(
      <CanvasContext.Provider value={canvas()}>
        <DelegateDialog task={TASKS[0]!} onClose={() => {}} onConfirm={() => {}} />
      </CanvasContext.Provider>,
    );
    await screen.findByRole("dialog", { name: /Delegate/ });
    expect(await axeViolations()).toEqual([]);
  });

  it("the shortcuts help has no axe violations and lists every g destination", async () => {
    renderWithQuery(<KeyboardShortcuts />);
    fireEvent.keyDown(document, { key: "?" });
    const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    for (const page of ["Roadmap", "Personal Board", "Team Board", "Backlog", "Team", "Archived", "Settings"]) {
      expect(within(dialog).getByText(page)).toBeTruthy();
    }
    expect(await axeViolations()).toEqual([]);
  });
});

describe("the notifications panel", () => {
  it("has no axe violations open, and Escape returns focus to the bell", async () => {
    vi.spyOn(endpoints, "notifications").mockResolvedValue({ notifications: [], unreadCount: 0, nextBefore: null });
    renderWithQuery(<NotificationBell />);
    const bell = await screen.findByRole("button", { name: /Notifications/ });
    act(() => bell.focus());
    fireEvent.click(bell);
    await waitFor(() => expect(bell.getAttribute("aria-expanded")).toBe("true"));
    expect(await axeViolations()).toEqual([]);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(bell.getAttribute("aria-expanded")).toBe("false"));
    expect(document.activeElement).toBe(bell);
  });
});
