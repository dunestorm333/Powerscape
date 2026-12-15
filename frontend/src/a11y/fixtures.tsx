/*
 * Shared fixtures for the accessibility suite: representative data for every page the `g` chord
 * reaches, the browser stand-ins jsdom lacks, and the API mocked through the real `endpoints`
 * object (each call spied; anything a test doesn't set up never answers), so the pages' own React
 * Query hooks run unchanged.
 */
import {
  NOTIFICATION_SETTING_DEFAULTS,
  type ArchiveDTO,
  type MemberDTO,
  type MeDTO,
  type PhaseDTO,
  type PhaseListDTO,
  type ProjectDetailDTO,
  type ProjectListItemDTO,
  type TagDTO,
  type TaskDTO,
  type TeamOverviewDTO,
  type DashboardDTO,
  type UserDTO,
} from "@powerscape/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { endpoints } from "../api/endpoints";
import { meQuery } from "../queries/useAuth";

export const me: MeDTO = {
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
const user = (id: number, displayName: string): UserDTO => ({ ...me, id, systemRole: "member", displayName, email: `${displayName.toLowerCase()}@example.com` });
export const USERS: UserDTO[] = [me, user(2, "Bea"), user(3, "Cy")];

export const TAGS: TagDTO[] = [
  { id: 1, name: "Bug", color: "#ef4444" },
  { id: 2, name: "Design", color: "#22c55e" },
];

export const PROJECT_ID = 7;

export function phase(id: number, name: string, over: Partial<PhaseDTO> = {}): PhaseDTO {
  return {
    id,
    projectId: PROJECT_ID,
    name,
    description: "",
    orderIndex: id,
    startDate: "2030-01-07",
    endDate: "2030-01-25",
    unblockedAt: null,
    progress: { done: 0, total: 2, percent: 0 },
    isBlocked: false,
    waitingOn: [],
    waitingOnIds: [],
    waitingOnIndirectIds: [],
    escalation: "on_track",
    createdAt: "2030-01-01T00:00:00Z",
    updatedAt: "2030-01-01T00:00:00Z",
    ...over,
  };
}

export function task(id: number, over: Partial<TaskDTO> = {}): TaskDTO {
  return {
    id,
    projectId: PROJECT_ID,
    workspaceId: 1,
    phaseId: 1,
    parentId: null,
    linkRootId: null,
    linkedIds: [],
    blockedBy: [],
    blockedByPhases: [],
    blocking: [],
    orderIndex: id,
    ownerId: 1,
    tagIds: [],
    keptTagIds: [],
    title: `Task ${id}`,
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
    createdAt: "2030-01-01T00:00:00Z",
    updatedAt: "2030-01-01T00:00:00Z",
    ...over,
  };
}

export const MEMBERS: MemberDTO[] = [
  { userId: 1, role: "admin", isOwner: true, displayName: "Me", email: "me@example.com", systemRole: "global_admin", isWorkspaceAdmin: true },
  { userId: 2, role: "editor", isOwner: false, displayName: "Bea", email: "bea@example.com", systemRole: "member", isWorkspaceAdmin: false },
];

export function projectDetail(name = "Website"): ProjectDetailDTO {
  return {
    project: {
      id: PROJECT_ID,
      ownerId: 1,
      workspaceId: 1,
      name,
      description: "",
      color: null,
      tagIds: [],
      primaryTagId: null,
      status: "active",
      startDate: "2030-01-07",
      predictedEndDate: "2030-03-29",
      actualStartDate: null,
      actualEndDate: null,
      isPinned: false,
      createdAt: "2030-01-01T00:00:00Z",
      updatedAt: "2030-01-01T00:00:00Z",
      myRole: "admin",
    },
    dependencies: [],
    members: MEMBERS,
  };
}

export function listItem(id: number, name: string, over: Partial<ProjectListItemDTO> = {}): ProjectListItemDTO {
  return { ...projectDetail(name).project, id, name, progress: { done: 1, total: 3, percent: 33 }, ...over };
}

export const PHASES = [phase(1, "Design"), phase(2, "Build", { startDate: "2030-01-28", endDate: "2030-02-15" })];
export const TASKS = [
  task(1, { tagIds: [1], priority: "high", commentCount: 2 }),
  task(2, { ownerId: 2, status: "in_progress" }),
  task(3, { parentId: 1, title: "Sub-task 3" }),
  task(4, { phaseId: 2, status: "done", completedAt: "2030-01-02T00:00:00Z" }),
];

export const ARCHIVE: ArchiveDTO = {
  projects: [{ id: 9, name: "Old site", color: "#0ea5e9", archivedAt: "2030-01-05T00:00:00Z", taskCount: 4, myRole: "admin", canManage: true, canDelete: true }],
  tasks: [
    {
      id: 20,
      title: "Retired task",
      status: "done",
      projectId: PROJECT_ID,
      projectName: "Website",
      phaseName: "Design",
      isPersonal: false,
      isBacklog: false,
      ownerName: "Bea",
      subtaskCount: 1,
      parentTitle: null,
      archivedAt: "2030-01-06T00:00:00Z",
      canDelete: true,
      phaseArchived: false,
    } as ArchiveDTO["tasks"][number],
  ],
  // An archived phase, so the Archived page's Phases section is checked too.
  phases: [
    {
      id: 30,
      name: "Discovery",
      projectId: PROJECT_ID,
      projectName: "Website",
      place: "roadmap",
      startDate: "2030-01-07",
      endDate: "2030-01-18",
      taskCount: 2,
      archivedAt: "2030-01-07T00:00:00Z",
      canRestore: true,
      canDelete: true,
    },
  ],
};

export const OVERVIEW: TeamOverviewDTO = {
  users: [
    { userId: 1, displayName: "Me", openTasks: 3, doneTasks: 1, overdueTasks: 1, openByProject: [{ projectId: PROJECT_ID, projectName: "Website", color: null, openTasks: 3 }] },
    { userId: 2, displayName: "Bea", openTasks: 0, doneTasks: 0, overdueTasks: 0, openByProject: [] },
  ],
};

export const DASHBOARD: DashboardDTO = {
  scope: "mine",
  now: "2030-01-14T09:00",
  tiles: { openTasks: 3, overdueTasks: 1, dueTodayTasks: 1, behindPhases: 1, overduePhases: 0, blockedOnTask: 1, blockedOnPhase: 0, unread: 2, unreadMentions: 1 },
  needsYou: [
    {
      id: 1, title: "Task 1", status: "in_progress", priority: "high", reminderAt: "2030-01-13T09:00", dueStatus: "overdue", reason: "overdue", isPinned: true,
      ownerId: 1, ownerName: "Me", projectId: PROJECT_ID, projectName: "Website", phaseId: 1, phaseName: "Design", phaseLocked: true,
      blockedBy: [{ kind: "task", id: 2, title: "Task 2" }], tags: [{ id: TAGS[0]!.id, name: TAGS[0]!.name, color: TAGS[0]!.color }],
    },
  ],
  needsYouTotal: 1,
  projects: [
    { id: PROJECT_ID, name: "Website", status: "active", color: null, progress: { done: 1, total: 4, percent: 25 }, escalation: "behind", startDate: "2030-01-07", endDate: "2030-02-15", currentPhase: { id: 1, name: "Design", endDate: "2030-01-25" } },
  ],
  upcoming: [{ date: "2030-01-25", kind: "phase_end", projectId: PROJECT_ID, projectName: "Website", phaseId: 1, phaseName: "Design" }],
  moved: [{ kind: "project_delayed", at: "2030-01-13T10:00:00Z", text: "Website slipped 2 working days", projectId: PROJECT_ID, phaseId: null, shifted: [{ projectId: 8, projectName: "App", days: 2 }] }],
  teamLoad: { averageOpen: 1.5, people: [{ userId: 1, displayName: "Me", openTasks: 3, overdueTasks: 1 }, { userId: 2, displayName: "Bea", openTasks: 0, overdueTasks: 0 }] },
};

/** jsdom lacks layout and a few browser APIs the pages use; these stand in for them. */
export function installBrowserStandIns() {
  // What index.html sets on the real page.
  document.documentElement.lang = "en";
  document.title = "Powerscape";
  window.matchMedia = ((query: string) =>
    ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false }) as MediaQueryList) as typeof window.matchMedia;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  document.elementsFromPoint = () => [];
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
  Element.prototype.setPointerCapture = () => {};
}

/** Mocks the whole API with the fixtures above; anything not listed here never answers. */
export function mockApi() {
  const all = endpoints as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const key of Object.keys(all)) {
    if (typeof all[key] === "function") vi.spyOn(all, key).mockImplementation(() => new Promise(() => {}));
  }
  const phases: PhaseListDTO = { phases: PHASES, dependencies: [], tasks: TASKS, progress: { done: 1, total: 4, percent: 25 } };
  vi.spyOn(endpoints, "me").mockResolvedValue(me);
  vi.spyOn(endpoints, "users").mockResolvedValue(USERS);
  vi.spyOn(endpoints, "allUsers").mockResolvedValue(USERS);
  vi.spyOn(endpoints, "team").mockResolvedValue(USERS.map((u) => ({ ...u, workspaces: [{ id: 1, name: "Acme", role: u.id === 1 ? "admin" : "member" }] })));
  vi.spyOn(endpoints, "invitations").mockResolvedValue([]);
  vi.spyOn(endpoints, "workspaceMembers").mockResolvedValue(
    USERS.map((u) => ({ userId: u.id, displayName: u.displayName, email: u.email, avatarUrl: null, accentColor: u.accentColor, isActive: true, role: u.id === 1 ? "admin" : "member" })) as never,
  );
  vi.spyOn(endpoints, "tags").mockResolvedValue(TAGS);
  vi.spyOn(endpoints, "personalTags").mockResolvedValue(TAGS);
  vi.spyOn(endpoints, "projectTags").mockResolvedValue(TAGS);
  vi.spyOn(endpoints, "workspaces").mockResolvedValue({ workspaces: [{ id: 1, name: "Acme", myRole: "admin" }] });
  vi.spyOn(endpoints, "viewFilters").mockResolvedValue({});
  vi.spyOn(endpoints, "projects").mockResolvedValue({ projects: [listItem(PROJECT_ID, "Website"), listItem(8, "App", { ownerId: 2 })], dependencies: [] });
  vi.spyOn(endpoints, "members").mockResolvedValue(MEMBERS);
  vi.spyOn(endpoints, "phases").mockResolvedValue(phases);
  vi.spyOn(endpoints, "subscribers").mockResolvedValue([]);
  vi.spyOn(endpoints, "taskSubscribers").mockResolvedValue({ effective: [], overrides: [] });
  vi.spyOn(endpoints, "personalProject").mockResolvedValue(projectDetail("Personal Board"));
  vi.spyOn(endpoints, "teamBoard").mockResolvedValue(projectDetail("Team Board"));
  vi.spyOn(endpoints, "backlog").mockResolvedValue({ projectId: PROJECT_ID, phase: phase(1, "Backlog"), tasks: TASKS.map((t) => ({ ...t, isBacklog: true })) });
  vi.spyOn(endpoints, "archive").mockResolvedValue(ARCHIVE);
  vi.spyOn(endpoints, "teamOverview").mockResolvedValue(OVERVIEW);
  vi.spyOn(endpoints, "dashboard").mockResolvedValue(DASHBOARD);
  vi.spyOn(endpoints, "pinnedTasks").mockResolvedValue([] as never);
}

/** Renders `ui` with a fresh query client that already knows who the user is. */
export function renderWithQuery(ui: ReactNode, user: MeDTO = me) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  qc.setQueryData(meQuery.queryKey, user);
  return { ...render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>), qc };
}
