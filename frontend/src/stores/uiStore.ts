import { create } from "zustand";
import { createDismissTimer, type DismissTimer } from "../lib/dismissTimer";
import { browserStorage, readExpanded, writeExpanded } from "../lib/expandedProjects";
import type { Zoom } from "../lib/timelineScale";
import type { NewTaskRequest } from "../lib/newTaskTarget";

export interface Toast {
  id: number;
  message: string;
  tone?: "info" | "error";
  action?: { label: string; onClick: () => void };
}

/**
 * Whether the activity sections are open, remembered per user for this session (in
 * memory, not across reloads), not per task: one flag for every task sheet, one for every
 * project's Details tab, and the Details section's Include tasks switch.
 */
export interface ActivityPrefs {
  taskOpen: boolean;
  projectOpen: boolean;
  includeTasks: boolean;
}

/** The task sheet's log starts collapsed; the Details tab's starts open. */
export const ACTIVITY_DEFAULTS: ActivityPrefs = { taskOpen: false, projectOpen: true, includeTasks: false };

/** `userId`'s activity preferences: the defaults until they change one this session. */
export function activityPrefsFor(state: Pick<UiState, "activityPrefs">, userId: number): ActivityPrefs {
  return state.activityPrefs.userId === userId ? state.activityPrefs : ACTIVITY_DEFAULTS;
}

interface UiState {
  activityPrefs: ActivityPrefs & { userId: number | null };
  setActivityPrefs: (userId: number, patch: Partial<ActivityPrefs>) => void;
  zoom: Zoom;
  setZoom: (zoom: Zoom) => void;
  createProjectOpen: boolean;
  setCreateProjectOpen: (open: boolean) => void;
  /** True while a `g` chord waits for its second key; the task dock slides off screen and the go-to hint shows. */
  goMode: boolean;
  setGoMode: (goMode: boolean) => void;
  /** Animation delay order for projects shifted by the last move. */
  shiftOrder: Map<number, number>;
  setShiftOrder: (ids: number[]) => void;
  toasts: Toast[];
  toast: (toast: Omit<Toast, "id">) => void;
  dismissToast: (id: number) => void;
  /** Holds a toast open (e.g. while focused or hovered); `resumeToast` with the same reason releases it. */
  pauseToast: (id: number, reason: string) => void;
  resumeToast: (id: number, reason: string) => void;
  /**
   * Releases every toast's hover and focus holds. Called when the toast region moves between the
   * focus panel and the shell: its nodes remount there without the mouseleave/blur that would
   * have released them, which left toasts (some with no dismiss control) on screen for good.
   */
  releaseToastHolds: () => void;
  /**
   * Where the single toast region renders. A modal (the project focus panel) sets this to an
   * element inside itself, so toasts stay inside its focus trap and aren't aria-hidden; null
   * renders them in the app shell.
   */
  toastHost: HTMLElement | null;
  setToastHost: (host: HTMLElement | null) => void;
  /**
   * A task whose sheet should open with its comment composer focused (the card menu's Comment…);
   * the sheet's Comments section takes it and clears it.
   */
  composeTaskId: number | null;
  setComposeTaskId: (taskId: number | null) => void;
  /**
   * Counts the clicks that open a task sheet at a part (the card's description or comment line).
   * The sheet's highlights key on it as well as the URL, so a click that leaves the URL as it is
   * (the sheet is already open there) still scrolls to the part and lights it again.
   */
  sheetJump: number;
  bumpSheetJump: () => void;
  /**
   * Counts the user's workspace switches; a workspace page's transition replays when it changes.
   * While `workspaceSwitching` is on, the workspace pages are hidden, so the old workspace's page
   * fades out before its data changes and the new one rises in once the switch is done.
   */
  workspaceSwitch: number;
  workspaceSwitching: boolean;
  startWorkspaceSwitch: () => void;
  endWorkspaceSwitch: (switched: boolean) => void;
  /** A phase to bring into view once its project's panel shows its phases (e.g. from a notification). */
  phaseToFocus: number | null;
  setPhaseToFocus: (phaseId: number | null) => void;
  /** The new-task dialog `n` asked for, until the column it names opens it. */
  newTaskRequest: NewTaskRequest | null;
  requestNewTask: (request: NewTaskRequest | null) => void;
  /** Roadmap projects expanded to show their phases, for `expandedFor` (the signed-in user). */
  expandedProjects: ReadonlySet<number>;
  expandedFor: number | null;
  /** Loads the user's expanded rows from this browser (no-op if already loaded for them). */
  loadExpanded: (userId: number) => void;
  toggleExpanded: (projectId: number) => void;
  /** Expands exactly these projects (none collapses them all) and remembers it. */
  setExpandedProjects: (projectIds: readonly number[]) => void;
  /**
   * Roadmap move lock: while on, bars can't be dragged or nudged and dragging a bar scrolls the
   * roadmap instead. On whenever the roadmap loads; never remembered.
   */
  moveLocked: boolean;
  setMoveLocked: (locked: boolean) => void;
  toggleMoveLock: () => void;
  /** The sidebar is collapsed to an icon rail; remembered in this browser. */
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  /**
   * The Pinned task shown in the panel that flies in from the left over the current page (the page
   * and URL stay as they are), with where it lives so the panel can load its board. Held in memory
   * only: a reload or another page closes it.
   */
  pinnedFlyout: PinnedFlyoutTask | null;
  openPinnedFlyout: (task: PinnedFlyoutTask) => void;
  closePinnedFlyout: () => void;
}

/** What the Pinned fly-in needs to find a task's board: the backlog, My board, or a project (the Unscheduled board's included). */
export interface PinnedFlyoutTask {
  id: number;
  projectId: number;
  isBacklog: boolean;
  isPersonal: boolean;
}

const SIDEBAR_KEY = "powerscape-sidebar-collapsed";

function readSidebarCollapsed(): boolean {
  try {
    return browserStorage()?.getItem(SIDEBAR_KEY) === "1";
  } catch {
    return false;
  }
}

let nextToastId = 1;
const timers = new Map<number, DismissTimer>();

export const useUiStore = create<UiState>((set, get) => ({
  activityPrefs: { ...ACTIVITY_DEFAULTS, userId: null },
  setActivityPrefs: (userId, patch) => set({ activityPrefs: { ...activityPrefsFor(get(), userId), ...patch, userId } }),
  zoom: "month",
  setZoom: (zoom) => set({ zoom }),
  createProjectOpen: false,
  setCreateProjectOpen: (createProjectOpen) => set({ createProjectOpen }),
  goMode: false,
  setGoMode: (goMode) => set({ goMode }),
  shiftOrder: new Map(),
  setShiftOrder: (ids) => {
    set({ shiftOrder: new Map(ids.map((id, i) => [id, i])) });
    setTimeout(() => set({ shiftOrder: new Map() }), 1500);
  },
  toasts: [],
  toast: (toast) => {
    const id = nextToastId++;
    set({ toasts: [...get().toasts, { ...toast, id }] });
    timers.set(id, createDismissTimer(toast.action ? 8000 : 4000, () => get().dismissToast(id)));
  },
  dismissToast: (id) => {
    timers.get(id)?.cancel();
    timers.delete(id);
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },
  pauseToast: (id, reason) => timers.get(id)?.pause(reason),
  resumeToast: (id, reason) => timers.get(id)?.resume(reason),
  releaseToastHolds: () => {
    for (const timer of timers.values()) {
      timer.resume("hover");
      timer.resume("focus");
    }
  },
  toastHost: null,
  setToastHost: (toastHost) => set({ toastHost }),
  composeTaskId: null,
  pinnedFlyout: null,
  openPinnedFlyout: (pinnedFlyout) => set({ pinnedFlyout }),
  closePinnedFlyout: () => set({ pinnedFlyout: null }),
  setComposeTaskId: (composeTaskId) => set({ composeTaskId }),
  sheetJump: 0,
  bumpSheetJump: () => set((s) => ({ sheetJump: s.sheetJump + 1 })),
  workspaceSwitch: 0,
  workspaceSwitching: false,
  startWorkspaceSwitch: () => set({ workspaceSwitching: true }),
  // Only a switch that started the transition replays it; a followed link keeps its page.
  endWorkspaceSwitch: (switched) =>
    set((s) => ({ workspaceSwitching: false, workspaceSwitch: s.workspaceSwitch + (switched && s.workspaceSwitching ? 1 : 0) })),
  phaseToFocus: null,
  setPhaseToFocus: (phaseToFocus) => set({ phaseToFocus }),
  newTaskRequest: null,
  requestNewTask: (newTaskRequest) => set({ newTaskRequest }),
  expandedProjects: new Set(),
  expandedFor: null,
  loadExpanded: (userId) => {
    if (get().expandedFor === userId) return;
    set({ expandedFor: userId, expandedProjects: new Set(readExpanded(browserStorage(), userId)) });
  },
  setExpandedProjects: (projectIds) => {
    const next = new Set(projectIds);
    set({ expandedProjects: next });
    const userId = get().expandedFor;
    if (userId !== null) writeExpanded(browserStorage(), userId, next);
  },
  toggleExpanded: (projectId) => {
    const next = new Set(get().expandedProjects);
    if (!next.delete(projectId)) next.add(projectId);
    set({ expandedProjects: next });
    const userId = get().expandedFor;
    if (userId !== null) writeExpanded(browserStorage(), userId, next);
  },
  sidebarCollapsed: readSidebarCollapsed(),
  toggleSidebar: () => {
    const sidebarCollapsed = !get().sidebarCollapsed;
    set({ sidebarCollapsed });
    try {
      browserStorage()?.setItem(SIDEBAR_KEY, sidebarCollapsed ? "1" : "0");
    } catch {
      // Not fatal: the sidebar just starts expanded next time.
    }
  },
  moveLocked: true,
  setMoveLocked: (moveLocked) => set({ moveLocked }),
  toggleMoveLock: () => set({ moveLocked: !get().moveLocked }),
}));
