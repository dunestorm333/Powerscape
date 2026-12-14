// @vitest-environment jsdom
/*
 * axe on every page the `g` go-to chord reaches (KeyboardShortcuts' DESTINATIONS): Home (g d), Roadmap (g r),
 * Personal Board (g p), Team Board (g t), Backlog (g l), Team (g m), Archived (g a) and Settings (g s,
 * each of its tabs). Each page renders with representative data and must have no WCAG A/AA
 * violations axe can find without layout (colour contrast is checked in a real browser).
 */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArchivedPage } from "../components/archive/ArchivedPage";
import { DashboardPage } from "../components/dashboard/DashboardPage";
import { BacklogPage } from "../components/backlog/BacklogPage";
import { PersonalBoardPage } from "../components/board/PersonalBoardPage";
import { TeamBoardPage } from "../components/board/TeamBoardPage";
import { TeamOverviewPage } from "../components/overview/TeamOverviewPage";
import { SettingsPage } from "../components/settings/SettingsPage";
import { RoadmapPage } from "../components/timeline/RoadmapPage";
import { TimelineView } from "../components/timeline/TimelineView";
import { useUiStore } from "../stores/uiStore";
import { axeViolations } from "./axe";
import { endpoints } from "../api/endpoints";
import { installBrowserStandIns, mockApi, projectDetail, renderWithQuery } from "./fixtures";

const routerSearch = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const routerParams = vi.hoisted(() => ({ current: {} as Record<string, string> }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => routerParams.current,
  useSearch: () => routerSearch.current,
  useNavigate: () => () => Promise.resolve(),
  useRouterState: ({ select }: { select?: (s: unknown) => unknown } = {}) => {
    const state = { location: { pathname: "/", search: routerSearch.current } };
    return select ? select(state) : state;
  },
  Link: ({ children, to: _to, ...rest }: { children: React.ReactNode; to?: string } & Record<string, unknown>) => (
    <a href="#" {...rest}>
      {children}
    </a>
  ),
}));

beforeEach(() => {
  installBrowserStandIns();
  mockApi();
  routerSearch.current = {};
  routerParams.current = {};
  useUiStore.setState({ toasts: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("pages reached by the g chord have no axe violations", () => {
  it("Home (g d)", async () => {
    renderWithQuery(<DashboardPage />);
    await screen.findByText("Task 1");
    expect(await axeViolations()).toEqual([]);
  });

  it("Roadmap (g r)", async () => {
    renderWithQuery(<TimelineView />);
    await screen.findAllByText("Website");
    expect(await axeViolations()).toEqual([]);
  });

  it("Roadmap with a project open in its focus panel", async () => {
    vi.spyOn(endpoints, "project").mockResolvedValue(projectDetail());
    routerParams.current = { projectId: "7" };
    renderWithQuery(<RoadmapPage />);
    await screen.findByRole("dialog", { name: /Website/ });
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    expect(await axeViolations()).toEqual([]);
  });

  it("Personal Board (g p)", async () => {
    renderWithQuery(<PersonalBoardPage />);
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    await screen.findAllByText("Task 1");
    expect(await axeViolations()).toEqual([]);
  });

  it("Personal Board's new-task form", async () => {
    renderWithQuery(<PersonalBoardPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Add task to Design" }));
    await screen.findByRole("form", { name: "New task in Design" });
    expect(await axeViolations()).toEqual([]);
  });

  it("Team Board (g t)", async () => {
    renderWithQuery(<TeamBoardPage />);
    await waitFor(() => expect(document.querySelector('[data-phase-col="1"]')).not.toBeNull());
    await screen.findAllByText("Task 1");
    expect(await axeViolations()).toEqual([]);
  });

  it("Backlog (g l)", async () => {
    renderWithQuery(<BacklogPage />);
    await screen.findAllByText("Task 1");
    expect(await axeViolations()).toEqual([]);
  });

  it("Backlog's new-task form", async () => {
    renderWithQuery(<BacklogPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Add task to the backlog" }));
    await screen.findByRole("form", { name: "New backlog task" });
    expect(await axeViolations()).toEqual([]);
  });

  it("Team (g m)", async () => {
    renderWithQuery(<TeamOverviewPage />);
    await screen.findByText("Bea");
    expect(await axeViolations()).toEqual([]);
  });

  it("Archived (g a)", async () => {
    renderWithQuery(<ArchivedPage />);
    await screen.findByText("Retired task");
    expect(await axeViolations()).toEqual([]);
  });

  for (const tab of ["global", "workspace", "tags"] as const) {
    it(`Settings (g s), ${tab} tab`, async () => {
      routerSearch.current = tab === "global" ? {} : { tab };
      renderWithQuery(<SettingsPage />);
      await screen.findByRole("tabpanel");
      await new Promise((r) => setTimeout(r, 50));
      expect(await axeViolations()).toEqual([]);
    });
  }
});
