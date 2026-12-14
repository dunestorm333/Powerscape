import type { QueryClient } from "@tanstack/react-query";
import { invalidateActivity } from "./useActivity";
import { backlogKey } from "./useBacklog";
import { teamBoardKey } from "./useTeamBoard";
import { overviewKeys } from "./useOverview";
import { dashboardKeys } from "./useDashboard";
import { personalProjectKey } from "./usePersonalBoard";
import { phaseKeys } from "./usePhases";
import { projectKeys } from "./useProjects";
import { taskSubscriberKeys } from "./useSubscribers";
import { projectTagKeys } from "./useProjectTags";
import { tagKeys } from "./useTags";
import { appConfigQuery } from "./useAppConfig";
import { workspaceSettingsKey } from "./useWorkspaceSettings";
import { teamKey, workspaceKeys } from "./useWorkspaces";

/*
 * Live updates: the notifications stream also carries `changed` events naming the
 * kinds of data a change touched (`useNotificationStream` reads them). This module turns a kind
 * into the query families to refetch — the same ones the local mutations' `onSettled` handlers
 * invalidate, so a remote write updates a viewer exactly as a local one updates its actor. A
 * change never announces data, only what to look at again.
 */

/** Mirrors `ChangeKind` in `backend/src/services/changeStream.ts`. */
export type ChangeKind =
  | "task"
  | "phase"
  | "project"
  | "dependency"
  | "phase_dependency"
  | "subscriber"
  | "task_subscriber"
  | "project_member"
  | "task_tags"
  | "attachment"
  | "comment"
  | "tag"
  | "project_tag"
  | "project_tags"
  | "team"
  | "workspace"
  | "unknown";

// Families whose queries live in modules that would cycle back here through useComments; each
// matches the exported key of its module.
const tasksKey = ["tasks"] as const; // the Pinned list and link candidates live under it too
const personalTasksKey = ["personal-tasks"] as const;
const subscribersKey = ["subscribers"] as const; // phaseKeys.subscribers lives here
const commentsKey = ["comments"] as const; // commentKeys.all
const searchKey = ["search"] as const;
const archiveKey = ["archive"] as const; // the Archived page
const usersKey = ["users"] as const;
const invitationsKey = ["invitations"] as const;

/** The views any data change can move: boards, backlogs, the roadmap, Personal Board, search, overview, Home, Archived. */
const EVERYWHERE: readonly (readonly unknown[])[] = [
  tasksKey,
  personalTasksKey,
  personalProjectKey,
  backlogKey,
  teamBoardKey,
  phaseKeys.all,
  projectKeys.all,
  searchKey,
  overviewKeys.team,
  dashboardKeys.all,
  archiveKey,
];

const PICKERS: readonly (readonly unknown[])[] = [usersKey, subscribersKey, taskSubscriberKeys.all];

/** The workspace list, its member lists and Settings > Team: what a membership change moves. */
const MEMBERSHIP: readonly (readonly unknown[])[] = [workspaceKeys.all, teamKey];

/** Everything a viewer might be showing: the catch-up set and the fallback for unrecognised kinds. */
const ALL_LIVE: readonly (readonly unknown[])[] = [
  ...EVERYWHERE,
  ...PICKERS,
  ...MEMBERSHIP,
  invitationsKey,
  tagKeys.all,
  projectTagKeys.all,
  commentsKey,
  workspaceSettingsKey,
  // The branding (name and logos) rides on the public config.
  appConfigQuery.queryKey,
];

const BY_KIND: Record<ChangeKind, readonly (readonly unknown[])[]> = {
  task: EVERYWHERE,
  phase: EVERYWHERE,
  project: EVERYWHERE,
  dependency: EVERYWHERE,
  phase_dependency: EVERYWHERE,
  task_tags: [...EVERYWHERE, tagKeys.all],
  attachment: [...EVERYWHERE, commentsKey],
  comment: [...EVERYWHERE, commentsKey],
  tag: [...EVERYWHERE, tagKeys.all, commentsKey],
  project_tag: [...EVERYWHERE, projectTagKeys.all],
  project_tags: EVERYWHERE,
  subscriber: [...EVERYWHERE, ...PICKERS],
  task_subscriber: [...EVERYWHERE, ...PICKERS],
  project_member: [...EVERYWHERE, ...PICKERS],
  team: [...EVERYWHERE, ...PICKERS, ...MEMBERSHIP, invitationsKey],
  // Working weekends shifts the dates every view derives from them; membership moves the switcher.
  workspace: ALL_LIVE,
  unknown: ALL_LIVE,
};

/**
 * Refetches what the announced kinds can have changed. Every audited change writes the activity
 * log, and an undo can rewrite it, so the open activity feeds refresh with every event.
 */
export function applyChangeKinds(qc: QueryClient, kinds: readonly string[]): void {
  if (kinds.length === 0) return;
  void invalidateActivity(qc);
  const keys = new Set<readonly unknown[]>();
  for (const kind of kinds) {
    // A kind from a newer instance than this client: refetch everything rather than show a half-updated view.
    const mapped: readonly (readonly unknown[])[] = BY_KIND[kind as ChangeKind] ?? ALL_LIVE;
    for (const key of mapped) keys.add(key);
  }
  for (const queryKey of keys) void qc.invalidateQueries({ queryKey });
}

/** The stream was down: catch up on whatever changed while it was. */
export function catchUpLive(qc: QueryClient): void {
  void invalidateActivity(qc);
  for (const queryKey of ALL_LIVE) void qc.invalidateQueries({ queryKey });
}
