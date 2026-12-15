// @vitest-environment jsdom
/*
 * Completing a phase's last task celebrates in the project's colour; Personal Board has no project, so
 * it keeps the shared palette. The API is the real `endpoints` object with each call spied.
 */
import { NOTIFICATION_SETTING_DEFAULTS, type MeDTO, type PhaseDTO, type PhaseListDTO, type ProjectDetailDTO, type TaskDTO } from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "../../api/endpoints";
import { NO_FILTERS } from "../../lib/kanbanFilters";
import { useUiStore } from "../../stores/uiStore";
import { PhaseCanvas } from "./PhaseCanvas";

const celebrate = vi.hoisted(() => vi.fn());
vi.mock("../../lib/confetti", () => ({ celebrate }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => ({}),
  useSearch: () => ({}),
  useNavigate: () => () => Promise.resolve(),
}));

const me: MeDTO = {
  id: 1,
  email: "me@example.com",
  displayName: "Me",
  systemRole: "global_admin",
  isActive: true,
  avatarUrl: null,
  themePreference: "dark",
  accentColor: "#6366f1",
  hasPassword: true,
  currentWorkspaceId: 1,
  notificationSettings: { ...NOTIFICATION_SETTING_DEFAULTS, overdueAfterHours: 0 },
  notificationOverrides: {},
  notificationTemplate: { ...NOTIFICATION_SETTING_DEFAULTS },
  pendingEmailChange: null,
  backgroundUrl: null,
  backgroundEnabled: true,
  mailConfigured: false,
  experimentalFeatures: false,
};

const PHASE: PhaseDTO = {
  id: 1,
  projectId: 7,
  name: "Design",
  description: "",
  orderIndex: 1,
  startDate: "2030-01-07",
  endDate: "2030-01-18",
  unblockedAt: null,
  progress: { done: 0, total: 1, percent: 0 },
  isBlocked: false,
  waitingOn: [],
  waitingOnIds: [],
  waitingOnIndirectIds: [],
  escalation: "on_track",
  createdAt: "2030-01-01T00:00:00Z",
  updatedAt: "2030-01-01T00:00:00Z",
};
const TASK = {
  id: 1,
  projectId: 7,
  workspaceId: 1,
  phaseId: 1,
  parentId: null,
  linkRootId: null,
  linkedIds: [],
  blockedBy: [],
  blockedByPhases: [],
  blocking: [],
  orderIndex: 1,
  ownerId: 1,
  tagIds: [],
  keptTagIds: [],
  title: "Only task",
  description: "",
  status: "todo",
  priority: null,
  reminderAt: null,
  isPinned: false,
  isBacklog: false,
  dueStatus: null,
  completedAt: null,
  commentCount: 0,
  hasUnreadComments: false,
  latestComment: null,
  createdAt: "",
  updatedAt: "",
} as TaskDTO;

const detail: ProjectDetailDTO = {
  project: {
    id: 7,
    ownerId: 1,
    workspaceId: 1,
    name: "Alpha",
    description: "",
    color: "#ef4444",
    tagIds: [1],
    primaryTagId: 1,
    status: "active",
    startDate: "2030-01-07",
    predictedEndDate: "2030-06-28",
    actualStartDate: null,
    actualEndDate: null,
    isPinned: false,
    createdAt: "2030-01-01T00:00:00Z",
    updatedAt: "2030-01-01T00:00:00Z",
    myRole: "editor",
  },
  dependencies: [],
  members: [{ userId: 1, role: "admin", isOwner: true, displayName: "Me", email: "me@example.com", systemRole: "member", isWorkspaceAdmin: false }],
};

beforeEach(() => {
  celebrate.mockClear();
  window.matchMedia = ((query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList) as typeof window.matchMedia;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = () => {};
  const all = endpoints as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const key of Object.keys(all)) {
    if (typeof all[key] === "function") vi.spyOn(all, key).mockImplementation(() => new Promise(() => {}));
  }
  const list: PhaseListDTO = { phases: [PHASE], dependencies: [], tasks: [TASK], progress: { done: 0, total: 1, percent: 0 } };
  vi.spyOn(endpoints, "me").mockResolvedValue(me);
  vi.spyOn(endpoints, "users").mockResolvedValue([me]);
  vi.spyOn(endpoints, "tags").mockResolvedValue([]);
  vi.spyOn(endpoints, "projects").mockResolvedValue({ projects: [], dependencies: [] });
  vi.spyOn(endpoints, "subscribers").mockResolvedValue([]);
  vi.spyOn(endpoints, "phases").mockResolvedValue(list);
  vi.spyOn(endpoints, "updateTask").mockResolvedValue({ task: { ...TASK, status: "done" }, phaseChanges: [], reminderChanges: [], exceedsProjectEnd: false, batchId: "b" } as never);
  useUiStore.setState({ toasts: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function completeTask(personal: boolean) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  qc.setQueryData(["me"], me);
  render(
    <QueryClientProvider client={qc}>
      <PhaseCanvas detail={detail} personal={personal} filters={NO_FILTERS} onFiltersChange={() => {}} />
    </QueryClientProvider>,
  );
  await screen.findByText("Only task");
  fireEvent.click(screen.getAllByRole("radio", { name: "Done" })[0]!);
  await waitFor(() => expect(celebrate).toHaveBeenCalled());
}

describe("done confetti", () => {
  it("wears the project's colour", async () => {
    await completeTask(false);
    expect(celebrate).toHaveBeenCalledWith(undefined, "#ef4444");
  });

  it("keeps the shared palette on the Personal Board", async () => {
    await completeTask(true);
    expect(celebrate).toHaveBeenCalledWith(undefined, undefined);
  });
});
