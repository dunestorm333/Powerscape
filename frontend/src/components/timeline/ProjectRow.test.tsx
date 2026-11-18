// @vitest-environment jsdom
/*
 * A project's bar and label dot take the primary tag's colour; with no primary tag they are
 * neutral grey with a dotted outline.
 */
import type { ProjectListItemDTO } from "@powerscape/shared";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NEUTRAL_PROJECT_COLOR } from "../../lib/projectColor";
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
    actualEndDate: null,
    isPinned: false,
    createdAt: "2030-01-01T00:00:00Z",
    updatedAt: "2030-01-01T00:00:00Z",
    myRole: "editor",
    progress: { done: 1, total: 4, percent: 25 },
  } as ProjectListItemDTO;
}

const handlers = { onPointerDown: vi.fn(), onPointerMove: vi.fn(), onPointerUp: vi.fn(), onPointerCancel: vi.fn(), onKeyDown: vi.fn(), onClick: vi.fn() };

function bar(color: string | null) {
  return render(
    <svg>
      <ProjectBar
        project={project(color)}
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
        editable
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
