import type { z } from "zod";
import type { BrandingDTO } from "./branding.js";
import type { ISODate, LocalDateTime } from "./calendar.js";
import type { DueStatus } from "./eisenhower.js";
import type {
  PhaseDateChange,
  PhaseEscalation,
  Progress,
  ReminderChange,
  TaskPriority,
  TaskStatus,
} from "./phases.js";
import type {
  Conflict,
  DateChange,
  DependencyType,
  ProjectId,
} from "./scheduler.js";
import type {
  NotificationEmailKey,
  notificationSettingsEditSchema,
  NotificationRowKey,
  notificationSettingsPatchSchema,
  notificationType,
  projectRole,
  projectStatus,
  subscriberRole,
  systemRole,
  themePreference,
  workspaceRole,
} from "./schemas.js";

export type SubscriberRole = z.infer<typeof subscriberRole>;
export type NotificationType = z.infer<typeof notificationType>;

/**
 * Settings > Notifications, resolved: an in-app switch (the row's key) and an email switch
 * (`<row>Email`) per row, plus the "almost due" lead and "overdue" delay, which apply to both.
 */
export type NotificationSettings = {
  [K in NotificationRowKey | NotificationEmailKey]: boolean;
} & {
  dueSoonHours: number;
  overdueAfterHours: number;
};
export type NotificationSettingsPatch = z.infer<
  typeof notificationSettingsPatchSchema
>;
/** A change to a template or to a user's overrides; `null` clears a key. */
export type NotificationSettingsEdit = z.infer<
  typeof notificationSettingsEditSchema
>;

/** GET/PATCH /api/notifications/template (system admins): the workspace default for every user. */
export interface NotificationTemplateDTO {
  /** The template resolved over the built-in defaults. */
  settings: NotificationSettings;
  /** The keys an admin has changed from the built-in defaults. */
  customised: NotificationSettingsPatch;
}

/**
 * The live-update event `notification` (server-sent events on /api/notifications/stream): a new
 * in-app notification for this user, with what a system notification needs.
 */
export interface NotificationEventDTO {
  id: number;
  type: NotificationType;
  title: string;
  /** The bell's secondary line, or null. */
  text: string | null;
  /** App path the notification opens (e.g. "/projects/3/tasks/9"), or null when it names no place. */
  link: string | null;
}

export interface PhaseDTO {
  id: number;
  projectId: ProjectId;
  name: string;
  description: string;
  orderIndex: number;
  /** The phase's own dates; both null on the personal board, whose phases have none. */
  startDate: ISODate | null;
  endDate: ISODate | null;
  unblockedAt: string | null;
  progress: Progress;
  /** True while any phase upstream of this one (directly or through other phases) is incomplete. */
  isBlocked: boolean;
  /** Names of the incomplete upstream phases ("Waiting on: ..."), direct predecessors first. */
  waitingOn: string[];
  /** Ids of the same phases, in the same order. */
  waitingOnIds: number[];
  /** Which of `waitingOnIds` are indirect (upstream of a predecessor, not linked directly). */
  waitingOnIndirectIds: number[];
  /**
   * Escalation level: on track, behind (less done than the time elapsed) or overdue (past
   * its end date with tasks open), in the workspace's time zone. Always on track without dates.
   */
  escalation: PhaseEscalation;
  createdAt: string;
  updatedAt: string;
  /** Set only on the Team Board, which gathers phases from several projects. */
  board?: TeamBoardPhaseDTO;
}

/** Where a Team Board column comes from, and what the viewer may do with it. */
export interface TeamBoardPhaseDTO {
  /** The roadmap project the phase belongs to; null for one of the board's own (team-only) phases. */
  project: { id: number; name: string; color: string | null } | null;
  /** The viewer may edit the phase and its tasks (the project's own rules). */
  canEdit: boolean;
}

export interface PhaseDependencyDTO {
  id: number;
  sourcePhaseId: number;
  targetPhaseId: number;
}

/**
 * The newest active comment of a task's thread, shown on the expanded card. The text
 * is server-resolved so the card needs no comment queries of its own: mentions read "@Name" and
 * references "!Title" inside the comment's first line.
 */
export interface TaskCardCommentDTO {
  /** The comment's id, so clicking the line can open the sheet at it (`?comment=` deep link). */
  id: number;
  /** The author's current name; "Former member" for an author that is gone. */
  authorName: string;
  /** Up to the first few non-blank lines of the comment as plain text, mentions read `@Name` and references `!Title`, cut with "…". */
  text: string;
  createdAt: string;
}

/**
 * One end of a blocker link, as the signed-in user sees it. A task they can't see reads as
 * unavailable, with no title; it still counts while it is open.
 */
export interface TaskBlockerRefDTO {
  taskId: number;
  title: string;
  /** Done, or archived: either way it no longer holds the other task up. */
  done: boolean;
  projectId: number | null;
  /** Where the task lives, to open it: a roadmap project, the backlog, Personal Board or the Team Board. */
  place: "roadmap" | "backlog" | "board" | "team-board" | null;
  available: boolean;
}

/**
 * A phase a task waits on, as the signed-in user sees it: it holds the task up until every task in
 * it is done. A phase in a project they can't see reads as unavailable, with no names.
 */
export interface PhaseBlockerRefDTO {
  phaseId: number;
  /** The phase's name. */
  title: string;
  projectId: number | null;
  projectName: string;
  /** Where the phase lives: a roadmap project, or a column of the backlog, Personal Board or the Team Board. */
  place: TaskBlockerRefDTO["place"];
  /** No open task left in the phase (an empty phase counts): it no longer holds the task up. */
  done: boolean;
  available: boolean;
}

export interface TaskDTO {
  id: number;
  projectId: ProjectId;
  /** The workspace the task lives in, resolved through its project; null on the personal board. */
  workspaceId: number | null;
  phaseId: number;
  /** The task this is a sub-task of; null for a top-level task. Sub-tasks are one level deep. */
  parentId: number | null;
  orderIndex: number;
  /** Null for an unowned task; only tasks in the backlog may be unowned. */
  ownerId: number | null;
  title: string;
  description: string;
  status: TaskStatus;
  /** Low, Medium or High, or null for none. Always null for sub-tasks. */
  priority: TaskPriority | null;
  /** Pinned for its owner (the sidebar's Pinned list); Pin also makes the signed-in user the owner. */
  isPinned: boolean;
  /**
   * The reminder, "YYYY-MM-DDTHH:mm" in the workspace's time zone. Null when none; always null
   * for sub-tasks and backlog tasks.
   */
  reminderAt: LocalDateTime | null;
  /** Due today / overdue from the reminder in the workspace's time zone; null when neither (or done). */
  dueStatus: DueStatus;
  /** True when the task lives in the workspace's backlog, outside every project phase. */
  isBacklog: boolean;
  completedAt: string | null;
  /** Ids of the task's tags; resolve names and colours from GET /api/tags. Always empty for sub-tasks. */
  tagIds: number[];
  /**
   * A sub-task's tags, kept from when it was a top-level task. They are shown greyed out, never
   * filtered or searched on, and apply again if it is promoted. Always empty for top-level tasks.
   */
  keptTagIds: number[];
  /**
   * The root of the link group this task shares its sub-task list with: its own id when it is the
   * root, which any number of tasks can link to. Null when not linked, and always for sub-tasks.
   * Linked tasks stay separate cards on the same board.
   */
  linkRootId: number | null;
  /** The other tasks of its link group, root first; empty when not linked. */
  linkedIds: number[];
  /** The tasks this one waits on: it is blocked while any of them is open. */
  blockedBy: TaskBlockerRefDTO[];
  /** The phases this one waits on: it is blocked while any of them has an open task. */
  blockedByPhases: PhaseBlockerRefDTO[];
  /** The tasks that wait on this one. */
  blocking: TaskBlockerRefDTO[];
  /** Comments on this task, not counting deleted ones; a sub-task's never count here. */
  commentCount: number;
  /**
   * The signed-in user hasn't read some comment in this task's thread: the task's own comments or,
   * for a top-level task, those of any non-archived sub-task. Someone else wrote the
   * unread comment after they last opened its sheet, and after they could see the task.
   */
  hasUnreadComments: boolean;
  /**
   * The newest active (not deleted) comment of this task's thread — its own comments and, for a
   * top-level task, those of its non-archived sub-tasks (the merged thread the sheet shows) — for
   * the line under the markdown preview of the expanded card. Null when there is none.
   */
  latestComment: TaskCardCommentDTO | null;
  createdAt: string;
  updatedAt: string;
}

/** A task in its owner's Pinned list: pinned with the task's flag and owned by them. */
export interface PinnedTaskDTO extends TaskDTO {
  projectName: string;
  /** On the owner's personal board rather than a roadmap project. */
  isPersonal: boolean;
  /** The name of the task's workspace (for the "in another workspace" label); null on the Personal Board. */
  workspaceName: string | null;
}

export interface SubscriberDTO {
  id: number;
  projectId: ProjectId;
  userId: number;
  role: SubscriberRole;
  displayName: string;
  email: string;
}

export interface TaskSubscriberDTO {
  id: number;
  taskId: number;
  userId: number;
  role: SubscriberRole | null;
  isExcluded: boolean;
}

/** A task's resolved subscribers: project subscribers minus exclusions, plus overrides. */
export interface EffectiveSubscriberDTO {
  userId: number;
  role: SubscriberRole;
  displayName: string;
  inherited: boolean;
}

/** GET /api/tasks/:taskId/subscribers: the resolved list and the task's own override rows. */
export interface TaskSubscriberListDTO {
  effective: EffectiveSubscriberDTO[];
  overrides: TaskSubscriberDTO[];
}

export interface NotificationDTO {
  id: number;
  userId: number;
  type: NotificationType;
  entityType: string;
  entityId: number;
  payload: unknown;
  /** The workspace the notification came from; null for My-board and app-wide ones. */
  workspaceId: number | null;
  /** The workspace's name, resolved for the bell's label; null with `workspaceId`. */
  workspaceName: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListDTO {
  notifications: NotificationDTO[];
  unreadCount: number;
  /** Pass as `before` to fetch the next (older) page; null on the last page. */
  nextBefore: number | null;
}

export interface PhaseListDTO {
  phases: PhaseDTO[];
  dependencies: PhaseDependencyDTO[];
  tasks: TaskDTO[];
  progress: Progress;
}

export interface PhaseMoveResultDTO {
  /** The moved phase first, then shifted dependents in schedule order. */
  phaseChanges: PhaseDateChange[];
  /** Reminders carried along by the phases that moved (open tasks only). */
  reminderChanges: ReminderChange[];
  /** True when the move pushes a phase past the project's end, so the UI offers to extend it. */
  exceedsProjectEnd: boolean;
  /** Projects the change also moves (the Schedule dialog can set the project's dates too). */
  projectChanges?: ProjectChangeDTO[];
  /** Set when the move was applied; pass to the undo endpoint. */
  batchId?: string;
}

export type SystemRole = z.infer<typeof systemRole>;
export type WorkspaceRole = z.infer<typeof workspaceRole>;
export type ThemePreference = z.infer<typeof themePreference>;
export type ProjectRole = z.infer<typeof projectRole>;
export type ProjectStatus = z.infer<typeof projectStatus>;

export interface UserDTO {
  id: number;
  email: string;
  displayName: string;
  systemRole: SystemRole;
  isActive: boolean;
  avatarUrl: string | null;
  themePreference: ThemePreference;
  /** The colour of the user's profile avatar (see the Profile page); a "#rrggbb" hex. */
  accentColor: string;
  /** False for accounts that sign in without a password (SSO-only); they cannot change or reset one. */
  hasPassword: boolean;
  /** The workspace the user last switched to; null when they are in none (or never chose one). */
  currentWorkspaceId: number | null;
}

/** The signed-in user's own account (GET/PATCH /api/auth/me, sign-in and registration). */
export interface MeDTO extends UserDTO {
  /** True when this workspace has mail set up (SMTP), so notification emails can go out at all. */
  mailConfigured: boolean;
  /** The user has opted in to features not yet ready for release (the Profile page's Experimental features). */
  experimentalFeatures: boolean;
  /** Effective settings: the user's overrides over the workspace template. */
  notificationSettings: NotificationSettings;
  /** Only the keys the user has changed from the template (marked on the Profile page). */
  notificationOverrides: NotificationSettingsPatch;
  /** The workspace template resolved (what each setting shows until changed). */
  notificationTemplate: NotificationSettings;
  /** A requested email change that has not been confirmed yet. */
  pendingEmailChange: EmailChangePendingDTO | null;
  /** The user's background (the Profile page), shown behind the whole app; null for none. */
  backgroundUrl: string | null;
  /** False while the user has switched the background off; the image is kept (backgroundUrl). */
  backgroundEnabled: boolean;
}

/** An email change waiting for its link to be opened (POST /api/auth/me/email and friends). */
export interface EmailChangePendingDTO {
  newEmail: string;
  /** ISO timestamp the emailed link stops working. */
  expiresAt: string;
  /** ISO timestamp it was requested (or last resent). */
  requestedAt: string;
}

export interface ProjectDTO {
  id: ProjectId;
  ownerId: number;
  /** The workspace the project belongs to; null exactly for a personal-board project. */
  workspaceId: number | null;
  name: string;
  description: string;
  /** The primary project tag's colour (hex), or null while the project has no tags (drawn neutral). */
  color: string | null;
  /** Ids of the project's tags in the order they were added. */
  tagIds: number[];
  /** The tag the project takes its colour from; null exactly when it has no tags. */
  primaryTagId: number | null;
  status: ProjectStatus;
  startDate: ISODate;
  predictedEndDate: ISODate;
  /** The day it was started (moved from Planning to Active); null until then. */
  actualStartDate: ISODate | null;
  /** The day it was completed; null until then. */
  actualEndDate: ISODate | null;
  isPinned: boolean;
  createdAt: string;
  updatedAt: string;
  /** The current user's effective role on this project. */
  myRole: ProjectRole;
}

export interface DependencyDTO {
  id: number;
  sourceProjectId: ProjectId;
  targetProjectId: ProjectId;
  type: DependencyType;
  lagDays: number;
}

export interface MemberDTO {
  userId: number;
  role: ProjectRole;
  /** Owners (the primary owner plus any co-owners) are always project admins. */
  isOwner: boolean;
  displayName: string;
  email: string;
  /** The Global Admin is always a project admin; their role can't be lowered. */
  systemRole: SystemRole;
  /** An admin of the project's workspace is admin on every project in it; their role can't be lowered either. */
  isWorkspaceAdmin: boolean;
}

/** A roadmap row: the project plus its task roll-up (done ÷ all tasks across its phases). */
export interface ProjectListItemDTO extends ProjectDTO {
  progress: Progress;
}

export interface ProjectListDTO {
  projects: ProjectListItemDTO[];
  dependencies: DependencyDTO[];
}

export interface ProjectDetailDTO {
  project: ProjectDTO;
  dependencies: DependencyDTO[];
  members: MemberDTO[];
}

export interface ProjectChangeDTO extends DateChange {
  projectId: ProjectId;
}

export interface MoveResultDTO {
  /** The moved project first, then shifted dependents in schedule order. */
  changes: ProjectChangeDTO[];
  conflicts: Conflict[];
  /** Phases whose dates move with the shifted projects (all projects in `changes`). */
  shiftedPhases: number;
  /** Open (not done) tasks whose reminder moves with them; done tasks keep theirs. */
  shiftedTasks: number;
  /** Set when the move was applied; pass to the undo endpoint. */
  batchId?: string;
}

export interface DependencyResultDTO {
  dependency: DependencyDTO;
  changes: ProjectChangeDTO[];
  shiftedPhases: number;
  shiftedTasks: number;
  batchId: string;
}

/** One workspace an invitation grants, resolved for display. */
export interface InvitationWorkspaceGrantDTO {
  workspaceId: number;
  workspaceName: string;
  role: WorkspaceRole;
}

/** One project an invitation grants, resolved for display. */
export interface InvitationProjectGrantDTO {
  projectId: number;
  projectName: string;
  role: ProjectRole;
}

/** A pending invitation: the address, who sent it, and the workspace and project grants it carries. */
export interface InvitationDTO {
  id: number;
  email: string;
  invitedBy: number;
  expiresAt: string;
  createdAt: string;
  workspaces: InvitationWorkspaceGrantDTO[];
  projects: InvitationProjectGrantDTO[];
}

export interface InvitationCreatedDTO {
  invitation: InvitationDTO;
  /** Shown once to the admin; the token is stored hashed. */
  inviteUrl: string;
  /** Whether the invitation was emailed. False (with `emailError` on a failure) means mail is off. */
  emailSent: boolean;
  /** Why the email failed, when `emailSent` is false and mail is configured. */
  emailError?: string;
}

/**
 * The answer to an invite when the address already has an account: no invitation is created; the
 * memberships were added to that account directly (and it was notified).
 */
export interface InvitationAppliedDTO {
  appliedDirectly: true;
}

/** POST /api/invitations: either a fresh invitation, or the grants applied to an existing account. */
export type InvitationCreateResultDTO = InvitationCreatedDTO | InvitationAppliedDTO;

/** What an invitation link says about itself before the account is created. */
export interface InvitationLookupDTO {
  email: string;
  workspaces: { workspaceName: string; role: WorkspaceRole }[];
  projects: { projectName: string; role: ProjectRole }[];
}

/**
 * POST /api/users/:id/password-reset: the outcome of an admin-triggered reset. `resetUrl` is set
 * only when mail is disabled, so the admin can pass the link on themselves (like an invitation).
 */
export interface PasswordResetSendDTO {
  emailSent: boolean;
  emailError?: string;
  resetUrl?: string;
}

/** POST /api/mail/test: whether the test email left, and the failure when it did not. */
export interface MailTestResultDTO {
  sent: boolean;
  /** The address the test email was sent to. */
  to: string;
  /** Why the send failed (e.g. a refused OAuth token), without any secret. */
  error?: string;
}

/** One file of a backup run. */
export interface BackupFileDTO {
  name: string;
  kind: "database" | "attachments";
  sizeBytes: number;
}

/** One backup run on the volume: the files that share its timestamp. */
export interface BackupEntryDTO {
  /** The run's UTC timestamp as an ISO string. */
  createdAt: string;
  files: BackupFileDTO[];
}

/** How the last backup run ended. */
export interface BackupRunResultDTO {
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  ok: boolean;
  /** Why it failed; null when it succeeded. */
  error: string | null;
  trigger: "scheduled" | "manual";
}

/** GET /api/backups and POST /api/backups/run: the Settings > Backups section's data. */
export interface BackupStatusDTO {
  enabled: boolean;
  schedule: string;
  /** The time zone the schedule is read in. */
  timeZone: string;
  keep: number;
  directory: string;
  /** Whether the backup volume exists (or can be created) and can be written to. */
  writable: boolean;
  /** The next scheduled run; null while scheduled backups are off. */
  nextRun: string | null;
  /** True while a run started by this instance is under way. */
  running: boolean;
  lastRun: BackupRunResultDTO | null;
  /** The kept backups, newest first. */
  backups: BackupEntryDTO[];
}

export interface AuditEntryDTO {
  id: number;
  /** Null once the author's account has been deleted. */
  userId: number | null;
  batchId: string;
  action: string;
  entityType: string;
  entityId: number;
  oldValues: unknown;
  newValues: unknown;
  createdAt: string;
}

export interface UndoResultDTO {
  batchId: string;
  changes: ProjectChangeDTO[];
}

export interface ApiErrorDTO {
  error: string;
  details?: unknown;
  /** A machine-readable code for errors the UI reacts to, e.g. "SUBTASKS_CONFLICT". */
  code?: string;
}

/** Which environment an instance runs as (APP_ENV); the UI warns while it isn't production. */
export type AppEnv = "development" | "staging" | "production";

/** Workspace-wide settings (Settings > General); every user reads them, admins change them. */
export interface WorkspaceSettingsDTO {
  /**
   * Weekends are working days: durations and shifts count every day, and phases and projects may
   * start and end on a Saturday or Sunday. Off (the default), they start and end on weekdays.
   * A value of the CURRENT workspace.
   */
  workingWeekends: boolean;
  /**
   * The IANA time zone of the CURRENT workspace: what "today" and reminder times are read in.
   */
  timeZone: string;
  /** The colour the CURRENT workspace's Team Board wears; its admins choose it. */
  teamBoardColor: string;
  /**
   * The master switch for notification emails (Settings > Email), app-wide. Off, no notification
   * is emailed to anyone, whatever people's own Email switches say, until an admin turns it back
   * on; notifications in the app are unaffected.
   */
  emailNotifications: boolean;
}

/** GET /api/config: public instance configuration the frontend needs before (and without) signing in. */
export interface AppConfigDTO {
  env: AppEnv;
  /** True when an SMTP server is configured, so invitations and password resets can be emailed. */
  mailEnabled: boolean;
  /** The custom name and logos, shown on the sign-in pages too. */
  branding: BrandingDTO;
}

/** How two sub-task lists are combined when linking tasks that both have sub-tasks. */
export type LinkSubtasksMode = "merge" | "overwrite";

/** Details of the 409 "SUBTASKS_CONFLICT" error: both tasks have sub-tasks and no mode was given. */
export interface SubtasksConflictDetails {
  subtaskCount: number;
  targetSubtaskCount: number;
  /** This task's sub-tasks in order, so the UI can preview what Merge or Overwrite does. */
  subtasks: SubtaskPreview[];
  /** The target's sub-tasks in order. */
  targetSubtasks: SubtaskPreview[];
  /** The other tasks already sharing the target's list, which Merge or Overwrite change too. */
  targetSharedWith: string[];
}

/** A sub-task as shown in the link prompt's preview: its title and current status. */
export interface SubtaskPreview {
  title: string;
  status: TaskStatus;
}

/** A task that can be linked to another: a top-level task on the same board, unlinked or the root of a link group. */
export interface LinkCandidateDTO {
  id: number;
  title: string;
  phaseId: number;
  phaseName: string;
  ownerId: number | null;
  ownerName: string | null;
  subtaskCount: number;
  /** How many tasks are linked to it (it is their root); 0 when it isn't linked. */
  linkedCount: number;
}
