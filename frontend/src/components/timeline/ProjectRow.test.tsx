// @vitest-environment jsdom
/*
 * A project's bar and label dot take the primary tag's colour; with no primary tag they are
 * neutral grey with a dotted outline.
 */
import type { ProjectListItemDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { NEUTRAL_PROJECT_COLOR } from "../../lib/projectColor";
import { projectTagKeys } from "../../queries/useProjectTags";
import { ProjectBar, ProjectLabel } from "./ProjectRow";

afterEach(cleanup);

function project(color: string | null): ProjectListItemDTO {
  return {
    id: 1,
    ownerId: 1,
    name: "Alpha",
    description: "",
    color,
    tagIds: color ? [1] : [],
    primaryTagId: color ? 1 : null,
    status: "active",
    startDate: "2030-01-07",
    predictedEndDate: "2030-06-28",
    actualStartDate: null,
    actualEndDate: null,
    isPinned: false,
    createdAt: "2030-01-01T00:00:00Z",
    updatedAt: "2030-01-01T00:00:00Z",
    myRole: "editor",
    progress: { done: 1, total: 4, percent: 25 },
  } as ProjectListItemDTO;
}

const handlers = { onPointerDown: vi.fn(), onPointerMove: vi.fn(), onPointerUp: vi.fn(), onPointerCancel: vi.fn(), onKeyDown: vi.fn(), onClick: vi.fn() };

function bar(color: string | null, editable = true, early: { extendLeft?: number; trimRight?: number; extendRight?: number; project?: Partial<ProjectListItemDTO> } = {}) {
  return render(
    <svg>
      <ProjectBar
        project={{ ...project(color), ...early.project }}
        extendLeft={early.extendLeft}
        trimRight={early.trimRight}
        extendRight={early.extendRight}
        y={0}
        x={0}
        width={300}
        ghostX={null}
        ghostWidth={0}
        conflict={false}
        dragging={false}
        following={false}
        shiftOrder={undefined}
        reduced
        editable={editable}
        locked={false}
        blockHeight={28}
        status={{ behind: false, reason: null } as never}
        handlers={handlers as never}
      />
    </svg>,
  );
}

function label(color: string | null) {
  return render(
    <ProjectLabel
      project={project(color)}
      height={56}
      expanded={false}
      members={undefined}
      membersState="ready"
      active={false}
      transition={{ duration: 0 }}
      onToggle={() => {}}
      onOpen={() => {}}
    />,
  );
}

describe("project bar", () => {
  it("is drawn in the primary tag's colour", () => {
    const { container } = bar("#ec4899");
    const rect = container.querySelector("[data-project-bar]")!;
    expect(rect.getAttribute("fill")).toBe("#ec4899");
    expect(rect.getAttribute("data-neutral")).toBeNull();
  });

  it("is neutral grey with a dotted outline without a primary tag", () => {
    const { container } = bar(null);
    const rect = container.querySelector("[data-project-bar]")!;
    expect(rect.getAttribute("fill")).toBe(NEUTRAL_PROJECT_COLOR);
    expect(rect.getAttribute("data-neutral")).toBe("true");
    expect(container.querySelector('rect[stroke-dasharray="2 3"]')).not.toBeNull();
  });
});

describe("project bar for someone who can't reschedule", () => {
  it("can be opened but not moved, and says who can move it", () => {
    const { container } = bar("#ec4899", false);
    const item = container.querySelector('[role="listitem"]')!;
    expect(item.getAttribute("aria-label")).toContain("only the project owner or an admin can reschedule");
    expect(item.getAttribute("aria-label")).not.toContain("Use arrow keys to move");
    expect(item.getAttribute("class")).toContain("cursor-pointer");
    expect(item.getAttribute("class")).not.toContain("cursor-grab");
  });

  it("is movable for someone who can", () => {
    const item = bar("#ec4899").container.querySelector('[role="listitem"]')!;
    expect(item.getAttribute("aria-label")).toContain("Use arrow keys to move");
    expect(item.getAttribute("aria-label")).not.toContain("can reschedule");
  });
});

describe("project label dot", () => {
  it("takes the primary tag's colour", () => {
    const { container } = label("#22c55e");
    const dot = container.querySelector("span.rounded-full") as HTMLElement;
    expect(dot.style.background).toBe("rgb(34, 197, 94)");
    expect(dot.getAttribute("data-neutral")).toBeNull();
  });

  it("is a grey dotted-outline dot when untagged", () => {
    const { container } = label(null);
    const dot = container.querySelector("span.rounded-full") as HTMLElement;
    expect(dot.getAttribute("data-neutral")).toBe("true");
    expect(dot.className).toContain("border-dashed");
  });
});

describe("expanded label tags", () => {
  const tags = [
    { id: 1, name: "Infra", color: "#8b5cf6" },
    { id: 2, name: "Desktop", color: "#3b82f6" },
    { id: 3, name: "UI", color: "#ec4899" },
    { id: 4, name: "Ops", color: "#22c55e" },
    { id: 5, name: "Legal", color: "#eab308" },
  ];

  function expanded(tagIds: number[], primaryTagId: number | null, myRole = "admin") {
    const qc = new QueryClient();
    qc.setQueryData(projectTagKeys.all, tags);
    render(
      <QueryClientProvider client={qc}>
        <ProjectLabel
          project={{ ...project("#8b5cf6"), tagIds, primaryTagId, myRole } as ProjectListItemDTO}
          height={300}
          expanded
          members={[]}
          membersState="ready"
          active={false}
          transition={{ duration: 0 }}
          onToggle={() => {}}
          onOpen={() => {}}
        />
      </QueryClientProvider>,
    );
  }

  it("shows the tags under the members, the primary first with a crown", () => {
    expanded([2, 1], 1);
    const items = screen.getAllByRole("listitem");
    expect(items[0]!.textContent).toContain("No members");
    expect(items[1]!.textContent).toBe("InfraDesktop");
    expect(items[1]!.querySelector('[aria-label="Primary tag"]')).toBeTruthy();
  });

  it("collapses tags beyond two behind a +n list of every tag, and says when there are none", () => {
    expanded([1, 2, 3, 4, 5], 1);
    expect(screen.getAllByRole("listitem")[1]!.textContent).toContain("+3");
    fireEvent.click(screen.getByRole("button", { name: "3 more tags" }));
    const list = screen.getByRole("group", { name: "All tags" });
    for (const t of tags) expect(list.textContent).toContain(t.name);
    expect(list.querySelector('[aria-label="Remove tag Legal"]')).toBeTruthy();
    cleanup();
    expanded([], null);
    expect(screen.getAllByRole("listitem")[1]!.textContent).toBe("No tags");
  });

  it("removes a tag with its x, and offers no x to anyone but a project admin", async () => {
    const set = vi.spyOn(endpoints, "setProjectTags").mockResolvedValue({ tagIds: [2], primaryTagId: 2 });
    expanded([1, 2], 1);
    fireEvent.click(screen.getByRole("button", { name: "Remove tag Infra" }));
    await waitFor(() => expect(set).toHaveBeenCalledWith(1, { tagIds: [2] }));
    cleanup();
    for (const role of ["viewer", "editor"]) {
      expanded([1, 2], 1, role);
      expect(screen.queryByRole("button", { name: "Remove tag Infra" })).toBeNull();
      cleanup();
    }
  });

  it("removes a member with its x, except the owner, and only for a project admin", async () => {
    const remove = vi.spyOn(endpoints, "removeMember").mockResolvedValue([]);
    const render1 = (myRole: string) => {
      const qc = new QueryClient();
      qc.setQueryData(projectTagKeys.all, tags);
      render(
        <QueryClientProvider client={qc}>
          <ProjectLabel
            project={{ ...project("#8b5cf6"), myRole } as ProjectListItemDTO}
            height={300}
            expanded
            members={[
              { id: 1, name: "Owner", tasks: 2, isOwner: true },
              { id: 7, name: "Pat", tasks: 0, isOwner: false },
            ]}
            membersState="ready"
            active={false}
            transition={{ duration: 0 }}
            onToggle={() => {}}
            onOpen={() => {}}
          />
        </QueryClientProvider>,
      );
    };
    render1("admin");
    expect(screen.queryByRole("button", { name: "Remove Owner from the project" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove Pat from the project" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(1, 7, undefined));
    cleanup();
    render1("editor");
    expect(screen.queryByRole("button", { name: "Remove Pat from the project" })).toBeNull();
  });

  it("lists every member behind the +n button, with a remove button on each non-owner", async () => {
    const remove = vi.spyOn(endpoints, "removeMember").mockResolvedValue([]);
    const names = ["Owner", "Ann", "Ben", "Cat", "Dan"];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProjectLabel
          project={{ ...project("#8b5cf6"), myRole: "admin" } as ProjectListItemDTO}
          height={300}
          expanded
          members={names.map((name, i) => ({ id: i + 1, name, tasks: 0, isOwner: i === 0 }))}
          membersState="ready"
          active={false}
          transition={{ duration: 0 }}
          onToggle={() => {}}
          onOpen={() => {}}
        />
      </QueryClientProvider>,
    );
    // Two chips fit with remove buttons, so three members sit behind the button.
    fireEvent.click(screen.getByRole("button", { name: "3 more members" }));
    const list = screen.getByRole("group", { name: "All members" });
    for (const n of names) expect(list.textContent).toContain(n);
    expect(list.querySelector('[aria-label="Remove Owner from the project"]')).toBeNull();
    fireEvent.click(list.querySelector('[aria-label="Remove Dan from the project"]')!);
    await waitFor(() => expect(remove).toHaveBeenCalledWith(1, 5, undefined));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "All members" })).toBeNull();
  });

  it("asks what to do with a removed member's tasks, and reassigns them to the owner by default", async () => {
    const remove = vi.spyOn(endpoints, "removeMember").mockResolvedValue([]);
    vi.spyOn(endpoints, "members").mockResolvedValue([
      { userId: 1, role: "admin", isOwner: true, displayName: "Owner", email: "", systemRole: "member", isWorkspaceAdmin: false },
      { userId: 4, role: "editor", isOwner: false, displayName: "Quinn", email: "", systemRole: "member", isWorkspaceAdmin: false },
      { userId: 7, role: "editor", isOwner: false, displayName: "Pat", email: "", systemRole: "member", isWorkspaceAdmin: false },
    ]);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProjectLabel
          project={{ ...project("#8b5cf6"), myRole: "admin" } as ProjectListItemDTO}
          height={300}
          expanded
          members={[
            { id: 1, name: "Owner", tasks: 0, isOwner: true },
            { id: 7, name: "Pat", tasks: 3, isOwner: false },
          ]}
          membersState="ready"
          active={false}
          transition={{ duration: 0 }}
          onToggle={() => {}}
          onOpen={() => {}}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove Pat from the project" }));
    expect(remove).not.toHaveBeenCalled();
    expect(await screen.findByText(/Pat owns 3 tasks/)).toBeTruthy();
    const select = (await screen.findByLabelText("Reassign tasks to")) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("1"));
    expect([...select.options].map((o) => o.textContent)).toEqual(["Owner (owner)", "Quinn"]);
    fireEvent.change(select, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove from project" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(1, 7, 4));
  });

  it("can leave the tasks with the removed member", async () => {
    const remove = vi.spyOn(endpoints, "removeMember").mockResolvedValue([]);
    vi.spyOn(endpoints, "members").mockResolvedValue([]);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProjectLabel
          project={{ ...project("#8b5cf6"), myRole: "admin" } as ProjectListItemDTO}
          height={300}
          expanded
          members={[{ id: 7, name: "Pat", tasks: 1, isOwner: false }]}
          membersState="ready"
          active={false}
          transition={{ duration: 0 }}
          onToggle={() => {}}
          onOpen={() => {}}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove Pat from the project" }));
    fireEvent.click(await screen.findByLabelText(/Leave it assigned to Pat/));
    fireEvent.click(screen.getByRole("button", { name: "Remove from project" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(1, 7, undefined));
  });
});

const opacity = (el: Element | null) => Number((el as SVGElement | null)?.style.opacity ?? NaN);

describe("project bar status", () => {
  it("draws a project in planning under construction, striped", () => {
    const { container } = bar("#22c55e", true, { project: { status: "planning" } });
    expect(container.querySelector("[data-under-construction]")).not.toBeNull();
    expect(screen.getByRole("listitem").getAttribute("aria-label")).toContain("planning");
    expect(container.querySelector("[data-finished]")).toBeNull();
  });

  it("checks a completed project's title strip like a finish line, keeps its rounded progress bar full strength, and drops the stripes", () => {
    const { container } = bar("#22c55e", true, { project: { status: "completed" } });
    expect(container.querySelector("[data-under-construction]")).toBeNull();
    expect(container.querySelector("[data-finished]")).not.toBeNull();
    const progress = container.querySelector("[data-progress]");
    expect(progress?.getAttribute("fill-opacity")).toBe("0.95");
    expect(progress?.getAttribute("rx")).toBe("7");
    expect(screen.getByRole("listitem").getAttribute("aria-label")).toContain("completed");
  });
});

describe("project bar started or completed early", () => {
  it("runs to the day it was completed, with the rest of its plan dotted", () => {
    const { container } = bar("#22c55e", true, { trimRight: 100, project: { status: "completed", actualEndDate: "2030-05-20" } });
    expect(parseFloat(container.querySelector("[data-project-bar]")?.getAttribute("width") ?? "")).toBe(200);
    expect(opacity(container.querySelector("[data-planned-end]"))).toBe(1);
    expect(opacity(container.querySelector("[data-actual-start]"))).toBe(0);
    expect(screen.getByRole("listitem").getAttribute("aria-label")).toContain("completed early on 2030-05-20");
  });

  it("keeps its planned start, with the days it started early dotted", () => {
    const { container } = bar("#22c55e", true, { extendLeft: 50, project: { actualStartDate: "2029-12-20" } });
    const solid = container.querySelector("[data-project-bar]");
    expect(solid?.getAttribute("x")).toBeNull();
    expect(parseFloat(solid?.getAttribute("width") ?? "")).toBe(300);
    expect(opacity(container.querySelector("[data-actual-start]"))).toBe(1);
    expect(container.querySelector("[data-actual-start]")?.getAttribute("d")).toMatch(/^M 0 0 H -43 /);
    expect(opacity(container.querySelector("[data-planned-end]"))).toBe(0);
    expect(screen.getByRole("listitem").getAttribute("aria-label")).toContain("started early on 2029-12-20");
  });

  it("is solid over the days it really ran when completed before its plan began", () => {
    // Started 60px and finished 40px before the planned start: 20px of real work.
    const { container } = bar("#22c55e", true, {
      extendLeft: 60,
      trimRight: 340,
      project: { status: "completed", actualStartDate: "2029-12-01", actualEndDate: "2029-12-10" },
    });
    expect(parseFloat(container.querySelector("[data-project-bar]")?.getAttribute("width") ?? "")).toBe(20);
    expect(opacity(container.querySelector("[data-actual-start]"))).toBe(0);
    expect(container.querySelector("[data-planned-end]")?.getAttribute("d")).toMatch(/^M -40 0 /);
  });

  it("runs a dotted outline on to today while it is open past its planned end", () => {
    const { container } = bar("#22c55e", true, { extendRight: 80 });
    expect(parseFloat(container.querySelector("[data-project-bar]")?.getAttribute("width") ?? "")).toBe(300);
    expect(opacity(container.querySelector("[data-planned-end]"))).toBe(1);
    expect(container.querySelector("[data-planned-end]")?.getAttribute("d")).toMatch(/^M 300 0 H 373 /);
    expect(screen.getByRole("listitem").getAttribute("aria-label")).toContain("still open past its planned end");
  });

  it("draws neither marker on schedule", () => {
    const { container } = bar("#22c55e");
    expect(parseFloat(container.querySelector("[data-project-bar]")?.getAttribute("width") ?? "")).toBe(300);
    expect(opacity(container.querySelector("[data-planned-end]"))).toBe(0);
    expect(opacity(container.querySelector("[data-actual-start]"))).toBe(0);
  });
});
