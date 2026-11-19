// @vitest-environment jsdom
/*
 * An expanded project's phase lines on the roadmap: scheduled phases get a sub-bar, an
 * unscheduled one gets its line with "Unscheduled" and no bar.
 */
import type { PhaseDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Scale } from "../../lib/timelineScale";
import { PhaseSubBars } from "./PhaseSubBars";

afterEach(cleanup);

const phase = (id: number, name: string, startDate: string | null, endDate: string | null): PhaseDTO =>
  ({
    id,
    projectId: 1,
    name,
    description: "",
    orderIndex: id,
    startDate,
    endDate,
    unblockedAt: null,
    progress: { done: 0, total: 0, percent: null },
    isBlocked: false,
    waitingOn: [],
    waitingOnIds: [],
    waitingOnIndirectIds: [],
    escalation: "on_track",
    createdAt: "",
    updatedAt: "",
  }) as PhaseDTO;

describe("roadmap phase lines", () => {
  it("draw a scheduled phase as a bar and an unscheduled one as an Unscheduled line that opens it", () => {
    const onOpen = vi.fn();
    const row = { projectId: 1, index: 0, top: 0, height: 120, barTop: 8, barCenter: 20, phasesTop: 40, lines: 2 };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <svg>
          <PhaseSubBars
            projectName="Alpha"
            color="#6366f1"
            phases={[phase(1, "Build", "2030-01-07", "2030-01-18"), phase(2, "Launch", null, null)]}
            projectStart="2030-01-07"
            state="ready"
            row={row}
            scale={new Scale({ start: "2030-01-01", end: "2030-04-01" }, "month")}
            today="2030-01-10"
            transition={{ duration: 0 }}
            shiftX={0}
            onOpenPhase={onOpen}
          />
        </svg>
      </QueryClientProvider>,
    );
    const lines = document.querySelectorAll('[role="button"]');
    expect(lines).toHaveLength(2);
    expect(lines[0]!.getAttribute("aria-label")).toContain("Phase Build");
    const unscheduled = document.querySelector('[data-unscheduled-phase="2"]')!;
    expect(unscheduled.getAttribute("aria-label")).toContain("Phase Launch");
    expect(unscheduled.getAttribute("aria-label")).toContain("unscheduled");
    expect(unscheduled.textContent).toContain("Unscheduled");
    // It wears the dotted neutral outline of an untagged project's bar.
    const outline = unscheduled.querySelector("rect")!;
    expect(outline.getAttribute("stroke")).toBe("#52525b");
    expect(outline.getAttribute("stroke-dasharray")).toBe("2 3");
    fireEvent.click(unscheduled);
    expect(onOpen).toHaveBeenCalledWith(1, 2);
  });
});
