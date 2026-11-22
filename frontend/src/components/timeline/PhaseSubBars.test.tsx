// @vitest-environment jsdom
/*
 * An expanded project's phase lines on the roadmap: scheduled phases get a sub-bar, and an
 * unscheduled one is left off entirely.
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
  it("draw scheduled phases as bars on consecutive lines and leave unscheduled ones off", () => {
    const onOpen = vi.fn();
    const row = { projectId: 1, index: 0, top: 0, height: 120, barTop: 8, barCenter: 20, phasesTop: 40, lines: 2 };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <svg>
          <PhaseSubBars
            projectName="Alpha"
            color="#6366f1"
            phases={[phase(1, "Build", "2030-01-07", "2030-01-18"), phase(2, "Future", null, null), phase(3, "Launch", "2030-01-21", "2030-01-25")]}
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
    expect(lines[1]!.getAttribute("aria-label")).toContain("Phase Launch");
    // Launch takes the second line: the unscheduled phase leaves no gap.
    expect(lines[1]!.getAttribute("style") ?? "").toContain("84px");
    expect(document.body.textContent).not.toContain("Future");
    expect(document.body.textContent).not.toContain("Unscheduled");
    fireEvent.click(lines[1]!);
    expect(onOpen).toHaveBeenCalledWith(1, 3);
  });
});
