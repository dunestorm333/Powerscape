import { z } from "zod";
import type {
  NotificationSettings,
  NotificationSettingsEdit,
  NotificationSettingsPatch,
} from "./types.js";
import { isValidDate, isValidDateTime } from "./calendar.js";
import { TASK_PRIORITIES, TASK_STATUSES } from "./phases.js";

export const isoDate = z
  .string()
  .refine(isValidDate, "Must be a date in YYYY-MM-DD format");
/** A date and time in the workspace's time zone, "YYYY-MM-DDTHH:mm". */
export const localDateTime = z
  .string()
  .refine(isValidDateTime, "Must be a date and time like 2026-01-12T09:00");
/**
 * One end of an activity log's date range (`since`/`until`): a "YYYY-MM-DD" date, read as a
 * whole UTC day, or an ISO timestamp with a zone ("2026-11-12T09:30:00Z").
 */
export const activityRangeBound = z.union(
  [isoDate, z.iso.datetime({ offset: true })],
  {
    error: "Must be a date (YYYY-MM-DD) or an ISO date and time",
  },
);

export const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Must be a valid email address");

export const systemRole = z.enum(["global_admin", "member"]);
/** How a system role reads in the UI and in mail. */
export const SYSTEM_ROLE_LABELS: Record<z.infer<typeof systemRole>, string> = {
  global_admin: "Global Admin",
  member: "Member",
};
/** A user's role on one workspace: `admin` manages it, `member` is an ordinary member. */
export const workspaceRole = z.enum(["admin", "member"]);
export const themePreference = z.enum(["system", "light", "dark"]);
export const projectRole = z.enum(["viewer", "editor", "admin"]);
export const projectStatus = z.enum([
  "planning",
  "active",
  "completed",
  "archived",
]);
export const dependencyType = z.enum(["FS", "SS", "FF"]);
export const colorTag = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Must be a hex colour like #6366f1");

/** The app's accent colour: the profile colour of users who have not picked their own. */
export const DEFAULT_ACCENT_COLOR = "#6366f1";
/** The Team Board's colour until a workspace admin picks another (emerald-500). */
export const DEFAULT_TEAM_BOARD_COLOR = "#10b981";

export const PASSWORD_MIN_LENGTH = 12;

/** A positive integer id, as every entity's primary key is. */
const positiveId = z.number().int().positive();

export const password = z
  .string()
  .min(
    PASSWORD_MIN_LENGTH,
    `Must be at least ${PASSWORD_MIN_LENGTH} characters`,
  )
  .max(200);

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(200),
});

export const registerSchema = z.object({
  token: z.string().min(1),
  displayName: z.string().trim().min(1).max(100),
  password,
});

/** The email address typed into the login page's "Forgot password?" form. */
export const passwordResetRequestSchema = z.object({ email });

/** A new password reached through a reset link's token. Same rules as registration. */
export const passwordResetConfirmSchema = z.object({
  password,
});

/** A signed-in user changing their own password: the current one, verified first, plus the new one. */
export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: password,
});

/**
 * The rows of Settings > Notifications. Each row has an in-app switch (the row's own
 * key; it covers the header tray and the browser's system notification) and an email switch (`<row>Email`, see `notificationEmailKey`), independent of each other.
 * The first six are about tasks, the rest about projects.
 */
export const NOTIFICATION_ROW_KEYS = [
  "dueSoon",
  "due",
  "overdue",
  "assigned",
  "subscribed",
  "commentMention",
  "projectStarted",
  "projectCompleted",
  "projectDelayed",
  "phaseUnblocked",
  "scheduleConflict",
] as const;
export type NotificationRowKey = (typeof NOTIFICATION_ROW_KEYS)[number];
export type NotificationEmailKey = `${NotificationRowKey}Email`;

/** The email switch of a row: "overdue" -> "overdueEmail". */
export function notificationEmailKey(
  row: NotificationRowKey,
): NotificationEmailKey {
  return `${row}Email`;
}

/**
 * The row whose switches govern each notification type. Every type a build raises has one; the
 * SLA types are leftovers that nothing raises, so no row covers them (in-app always, email
 * following only the master switch).
 */
export const NOTIFICATION_TYPE_ROW: Record<
  z.infer<typeof notificationType>,
  NotificationRowKey | null
> = {
  project_started: "projectStarted",
  project_completed: "projectCompleted",
  project_delayed: "projectDelayed",
  phase_unblocked: "phaseUnblocked",
  project_schedule_conflict: "scheduleConflict",
  task_sla_at_risk: null,
  task_sla_breached: null,
  task_delegated: "assigned",
  task_reminder: "due",
  task_due_soon: "dueSoon",
  task_overdue: "overdue",
  task_subscribed: "subscribed",
  phase_overdue: "overdue",
  comment_mention: "commentMention",
  // Account changes nobody can switch off: in-app always, email following the master switch.
  workspace_member_added: null,
  global_admin_transferred: null,
};

/**
 * A user's notification settings (Settings > Notifications). Every key has a default, so a
 * stored object can be empty or partial; `notificationSettingsPatchSchema` is what a change may
 * carry. Everything defaults on: a key that was never stored (a row added later) resolves to on.
 */
export const NOTIFICATION_SETTING_DEFAULTS = {
  /** Tell me shortly before a task of mine (or one I follow) is due. */
  dueSoon: true,
  dueSoonEmail: true,
  /** How long before the reminder, in hours (both channels). */
  dueSoonHours: 24,
  /** Tell me when a task reaches its reminder time. */
  due: true,
  dueEmail: true,
  /** Tell me when a task is still not done some time after its reminder (or a phase I manage is past its end). */
  overdue: true,
  overdueEmail: true,
  /** How long after the reminder, in hours (both channels). */
  overdueAfterHours: 24,
  /** Tell me when a task is given to me. */
  assigned: true,
  assignedEmail: true,
  /** Tell me when I'm added as a subscriber of a task. */
  subscribed: true,
  subscribedEmail: true,
  /** Someone mentioned me in a task's comment. */
  commentMention: true,
  commentMentionEmail: true,
  /** A project I follow has started. */
  projectStarted: true,
  projectStartedEmail: true,
  /** A project I follow is complete. */
  projectCompleted: true,
  projectCompletedEmail: true,
  /** A project I follow was pushed back by auto-shift. */
  projectDelayed: true,
  projectDelayedEmail: true,
  /** A phase I have work in can start. */
  phaseUnblocked: true,
  phaseUnblockedEmail: true,
  /** A project I follow has a schedule conflict. */
  scheduleConflict: true,
  scheduleConflictEmail: true,
} as const satisfies NotificationSettings;

/** The lead and delay choices the settings offer, in hours. */
export const NOTIFICATION_HOUR_CHOICES = [1, 2, 4, 8, 24, 48, 72, 168] as const;

const hourChoice = z.number().int().min(1).max(720);

const notificationSettingsShape = z.object({
  dueSoon: z.boolean(),
  dueSoonEmail: z.boolean(),
  dueSoonHours: hourChoice,
  due: z.boolean(),
  dueEmail: z.boolean(),
  overdue: z.boolean(),
  overdueEmail: z.boolean(),
  overdueAfterHours: hourChoice,
  assigned: z.boolean(),
  assignedEmail: z.boolean(),
  subscribed: z.boolean(),
  subscribedEmail: z.boolean(),
  commentMention: z.boolean(),
  commentMentionEmail: z.boolean(),
  projectStarted: z.boolean(),
  projectStartedEmail: z.boolean(),
  projectCompleted: z.boolean(),
  projectCompletedEmail: z.boolean(),
  projectDelayed: z.boolean(),
  projectDelayedEmail: z.boolean(),
  phaseUnblocked: z.boolean(),
  phaseUnblockedEmail: z.boolean(),
  scheduleConflict: z.boolean(),
  scheduleConflictEmail: z.boolean(),
});

export const notificationSettingsPatchSchema = notificationSettingsShape
  .strict()
  .partial();

/**
 * An edit of a template or of a user's overrides: a value sets the key, `null` clears it (on a
 * user it falls back to the template, on the template to the built-in default).
 */
export const notificationSettingsEditSchema = z
  .object(
    Object.fromEntries(
      Object.entries(notificationSettingsShape.shape).map(([key, schema]) => [
        key,
        schema.nullable().optional(),
      ]),
    ) as {
      [K in keyof typeof notificationSettingsShape.shape]: z.ZodOptional<
        z.ZodNullable<(typeof notificationSettingsShape.shape)[K]>
      >;
    },
  )
  .strict();

/** True when `Intl` recognises the zone name (an IANA zone like "Europe/Berlin", or "UTC"). */
export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export const timeZoneName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(isValidTimeZone, "Must be a valid IANA time zone, like Europe/Berlin");

/** Settings > General: the current workspace's calendar and zone, and the app-wide email switch (system admins only). */
export const workspaceSettingsUpdateSchema = z
  .object({
    workingWeekends: z.boolean(),
    timeZone: timeZoneName,
    teamBoardColor: colorTag,
    emailNotifications: z.boolean(),
  })
  .partial()
  .strict();

/** Changes the signed-in user makes to their own account. */
export const profileUpdateSchema = z
  .object({
    displayName: z.string().trim().min(1).max(100),
    themePreference,
    /** The colour of the user's profile avatar (the Profile page); a `#rrggbb` hex. */
    accentColor: colorTag,
    /** Opts in to (or out of) features not yet ready for release (the Profile page). */
    experimentalFeatures: z.boolean(),
    /** Shows or hides the user's background without removing it (the Profile page). */
    backgroundEnabled: z.boolean(),
    /** Sets (or with `null` clears) the user's own overrides of the workspace template. */
    notificationSettings: notificationSettingsEditSchema,
    /** Clears every override: the user follows the template again. */
    resetNotificationSettings: z.literal(true),
  })
  .partial();

/** One workspace an invitation grants, with the role the invitee gets in it. */
export const invitationWorkspaceGrantSchema = z
  .object({
    workspaceId: positiveId,
    role: workspaceRole.default("member"),
  })
  .strict();

/** One project an invitation grants, with the project role the invitee gets on it. */
export const invitationProjectGrantSchema = z
  .object({
    projectId: positiveId,
    role: projectRole.default("viewer"),
  })
  .strict();

const uniqueBy = (key: string) => (list: readonly Record<string, unknown>[]) =>
  new Set(list.map((v) => v[key])).size === list.length;

/**
 * An invitation into at least one workspace, optionally with projects inside them. The invitee's
 * system role is never chosen here: only the bootstrap invitation is a Global Admin's, and the
 * role passes only through a transfer.
 */
export const invitationCreateSchema = z
  .object({
    email,
    workspaces: z
      .array(invitationWorkspaceGrantSchema)
      .min(1, "Pick at least one workspace")
      .refine(uniqueBy("workspaceId"), "A workspace can only be listed once"),
    projects: z
      .array(invitationProjectGrantSchema)
      .refine(uniqueBy("projectId"), "A project can only be listed once")
      .optional(),
  })
  .strict();

/**
 * What a Global Admin may change on another account: only whether it is active. Strict, so a
 * system role sent here is refused: the only change of system role is a transfer.
 */
export const userUpdateSchema = z
  .object({
    isActive: z.boolean(),
  })
  .partial()
  .strict();

const dateRange = <T extends { startDate: string; predictedEndDate: string }>(
  v: T,
) => v.predictedEndDate >= v.startDate;
const dateRangeMessage = {
  message: "End date must be on or after the start date",
  path: ["predictedEndDate"],
};

export const projectCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(10_000).default(""),
    status: projectStatus.exclude(["archived"]).default("planning"),
    startDate: isoDate,
    predictedEndDate: isoDate,
    ownerId: z.number().int().positive().optional(),
    isPinned: z.boolean().default(false),
  })
  .refine(dateRange, dateRangeMessage);

/** Dates are changed only through the move endpoint, so auto-shift always runs. */
export const projectUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(10_000),
    status: projectStatus,
    ownerId: z.number().int().positive(),
    isPinned: z.boolean(),
    actualStartDate: isoDate.nullable(),
    actualEndDate: isoDate.nullable(),
    /**
     * Starting (or completing) a project is refused with 409 CHAIN_BLOCKS_START while it waits on
     * unfinished projects, or a project waiting on it already starts before it ends and can't be
     * pushed back; true removes those links instead, in the same change.
     */
    breakChains: z.boolean(),
  })
  .partial();

/**
 * The details of a 409 "CHAIN_BLOCKS_START": the links that must be broken to start the project.
 * "waitsOn": a project it waits on isn't completed. "waitedOnBy": a project waiting on it starts
 * before it ends and is under way, completed or pinned, so it can't be pushed back.
 */
export interface ChainBlocksStartDetails {
  links: { dependencyId: number; projectId: number; name: string; direction: "waitsOn" | "waitedOnBy" }[];
}

export const moveSchema = z
  .object({
    startDate: isoDate,
    predictedEndDate: isoDate,
  })
  .refine(dateRange, dateRangeMessage);

export const dependencyCreateSchema = z.object({
  predecessorId: z.number().int().positive(),
  type: dependencyType.default("FS"),
  lagDays: z.number().int().min(-365).max(365).default(0),
});

/** Adds a member or changes their role. A project has one owner, changed through `ownerId` on the project. */
export const memberAddSchema = z
  .object({
    userId: z.number().int().positive(),
    role: projectRole,
    /** Leave a current member (or the owner) as they are instead of changing their role. */
    keepExisting: z.boolean().optional(),
  })
  .strict();

export type LoginInput = z.input<typeof loginSchema>;
export type RegisterInput = z.input<typeof registerSchema>;
export type PasswordResetRequestInput = z.input<
  typeof passwordResetRequestSchema
>;
export type PasswordResetConfirmInput = z.input<
  typeof passwordResetConfirmSchema
>;
export type PasswordChangeInput = z.input<typeof passwordChangeSchema>;
export type InvitationCreateInput = z.input<typeof invitationCreateSchema>;
export type ProfileUpdateInput = z.input<typeof profileUpdateSchema>;
export type UserUpdateInput = z.input<typeof userUpdateSchema>;
export type ProjectCreateInput = z.input<typeof projectCreateSchema>;
export type ProjectUpdateInput = z.input<typeof projectUpdateSchema>;
export type MoveInput = z.input<typeof moveSchema>;
export type DependencyCreateInput = z.input<typeof dependencyCreateSchema>;
export type MemberAddInput = z.input<typeof memberAddSchema>;

// ---- Tasks, project phases, subscribers, notifications ----

export const taskStatus = z.enum(TASK_STATUSES);
export const taskPriority = z.enum(TASK_PRIORITIES);
export const subscriberRole = z.enum(["reviewer", "approver", "notify", "cc"]);
export const notificationType = z.enum([
  "project_started",
  "project_completed",
  "project_delayed",
  "phase_unblocked",
  "project_schedule_conflict",
  "task_sla_at_risk",
  "task_sla_breached",
  "task_delegated",
  "task_reminder",
  "task_due_soon",
  "task_overdue",
  "task_subscribed",
  "phase_overdue",
  "comment_mention",
  "workspace_member_added",
  "global_admin_transferred",
]);

/**
 * A new phase: a name and description only. A roadmap phase starts unscheduled, with no dates,
 * until a project owner or admin schedules it (the Schedule dialog or the phase move endpoint).
 */
export const phaseCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(10_000).default(""),
  })
  .strict();

/** Name and description only: date changes go through the phase move endpoint. */
export const phaseUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(10_000),
  })
  .partial()
  .strict();

/** Sets a phase's start and/or end date (at least one); dependent phases are pushed later. */
export const phaseMoveSchema = z
  .object({ startDate: isoDate, endDate: isoDate })
  .partial()
  .strict()
  .refine(
    (v) => v.startDate !== undefined || v.endDate !== undefined,
    "Give a start date or an end date",
  )
  .refine(
    (v) =>
      v.startDate === undefined ||
      v.endDate === undefined ||
      v.endDate >= v.startDate,
    {
      message: "End date must be on or after the start date",
      path: ["endDate"],
    },
  );

/** Every phase's dates to set at once (the project's Schedule dialog); each is given in full. */
export const phaseScheduleSchema = z
  .object({
    phases: z
      .array(
        z
          .object({ id: positiveId, startDate: isoDate, endDate: isoDate })
          .strict()
          .refine((v) => v.endDate >= v.startDate, {
            message: "End date must be on or after the start date",
            path: ["endDate"],
          }),
      )
      .refine(
        (list) => new Set(list.map((p) => p.id)).size === list.length,
        "A phase can only be listed once",
      ),
    /** The project's own dates, when the dialog changes them in the same save. */
    project: z
      .object({ startDate: isoDate, predictedEndDate: isoDate })
      .strict()
      .refine(dateRange, dateRangeMessage)
      .optional(),
    /** Scheduled phases whose dates are removed: they become unscheduled again. */
    unschedule: z.array(positiveId).optional(),
  })
  .strict()
  .refine((v) => !v.unschedule?.some((id) => v.phases.some((p) => p.id === id)), {
    message: "A phase can't be given dates and unscheduled at once",
    path: ["unschedule"],
  })
  .refine((v) => v.phases.length > 0 || v.project !== undefined || (v.unschedule?.length ?? 0) > 0, {
    message: "List at least one phase or the project's dates",
  });

export const phaseReorderSchema = z
  .object({ phaseIds: z.array(positiveId).min(1) })
  .strict();

export const phaseDependencyCreateSchema = z
  .object({ predecessorId: positiveId })
  .strict();

/** Tasks have no start or due date; a top-level task may carry a reminder (sub-tasks may not). */
export const taskCreateSchema = z
  .object({
    phaseId: positiveId,
    /** Makes this a sub-task of that top-level task (same phase). */
    parentId: positiveId.optional(),
    title: z.string().trim().min(1).max(300),
    description: z.string().max(10_000).default(""),
    ownerId: positiveId.optional(),
    status: taskStatus.default("todo"),
    /** Top-level tasks only; none when omitted. */
    priority: taskPriority.nullable().optional(),
    reminderAt: localDateTime.nullable().optional(),
  })
  .strict();

export const taskUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(300),
    description: z.string().max(10_000),
    ownerId: positiveId.nullable(),
    status: taskStatus,
    /** Low, Medium or High; null clears it. Top-level tasks only. */
    priority: taskPriority.nullable(),
    /** Pins/unpins the task for its owner; Pin also sets the owner in the same request. */
    isPinned: z.boolean(),
    /** Date and time in the workspace's time zone; null clears it. Top-level tasks only. */
    reminderAt: localDateTime.nullable(),
    /** Moves the task (with its own sub-tasks; a linked partner stays put) to another phase of the same project. */
    phaseId: positiveId,
    /** Position among the phase's top-level tasks once the task is lifted out. */
    orderIndex: z.number().int().min(0),
  })
  .partial()
  .strict();

/**
 * Links a task's sub-tasks to another top-level task on the same board. `mode` is needed only when
 * both tasks already have sub-tasks: merge (this task's first, then the target's) or overwrite (the
 * target's own sub-tasks are replaced by this task's).
 */
/** Makes the task wait on another task (`blockerId`) or on a phase (`phaseId`). */
export const taskBlockerAddSchema = z.union([z.object({ blockerId: positiveId }).strict(), z.object({ phaseId: positiveId }).strict()]);

export const taskLinkSchema = z
  .object({
    targetId: positiveId,
    mode: z.enum(["merge", "overwrite"]).optional(),
  })
  .strict();

/**
 * Makes a task a sub-task of `parentId` (a top-level task of the same board), at `orderIndex` among
 * its sub-tasks (the end when omitted). A sub-task given here moves to the other task's list.
 */
export const taskNestSchema = z
  .object({
    parentId: positiveId,
    orderIndex: z.number().int().min(0).optional(),
  })
  .strict();

/**
 * Where a promoted sub-task lands: `phaseId` (its parent's phase when omitted) and `orderIndex`
 * among that phase's top-level tasks (directly after its former parent when both are omitted).
 */
export const taskPromoteSchema = z
  .object({
    phaseId: positiveId,
    orderIndex: z.number().int().min(0),
  })
  .partial()
  .strict();

export const linkCandidatesQuerySchema = z.object({
  q: z.string().trim().max(300).optional(),
});

export const subscriberSetSchema = z.object({
  userId: positiveId,
  role: subscriberRole,
});

/** A per-task override: set a role for a user, or exclude an inherited project subscriber. */
export const taskSubscriberSetSchema = z.discriminatedUnion("isExcluded", [
  z.object({
    userId: positiveId,
    isExcluded: z.literal(false),
    role: subscriberRole,
  }),
  z.object({ userId: positiveId, isExcluded: z.literal(true) }),
]);

export type TaskLinkInput = z.input<typeof taskLinkSchema>;
export type TaskNestInput = z.input<typeof taskNestSchema>;
export type TaskPromoteInput = z.input<typeof taskPromoteSchema>;
export type PhaseCreateInput = z.input<typeof phaseCreateSchema>;
export type PhaseUpdateInput = z.input<typeof phaseUpdateSchema>;
export type PhaseMoveInput = z.input<typeof phaseMoveSchema>;
export type PhaseScheduleInput = z.input<typeof phaseScheduleSchema>;
export type PhaseReorderInput = z.input<typeof phaseReorderSchema>;
export type PhaseDependencyCreateInput = z.input<
  typeof phaseDependencyCreateSchema
>;
export type TaskCreateInput = z.input<typeof taskCreateSchema>;
export type TaskUpdateInput = z.input<typeof taskUpdateSchema>;
export type SubscriberSetInput = z.input<typeof subscriberSetSchema>;
export type TaskSubscriberSetInput = z.input<typeof taskSubscriberSetSchema>;

/**
 * Stored settings (possibly empty or partial, from an older build) layered over `base` (the
 * built-in defaults; the workspace template when resolving a user's overrides). Each key is read
 * on its own, so one bad or unknown key never discards the others. This is the one resolver:
 * template = `resolveNotificationSettings(storedTemplate)`, a user's effective settings =
 * `resolveNotificationSettings(storedOverrides, template)`.
 */
export function resolveNotificationSettings(
  stored: unknown,
  base: NotificationSettings = NOTIFICATION_SETTING_DEFAULTS,
): NotificationSettings {
  const resolved: Record<string, unknown> = { ...base };
  const valid = validNotificationOverrides(stored);
  for (const [key, value] of Object.entries(valid)) resolved[key] = value;
  return resolved as unknown as NotificationSettings;
}

/** The recognised, well-typed keys of a stored settings object; everything else is dropped. */
export function validNotificationOverrides(
  stored: unknown,
): NotificationSettingsPatch {
  const out: Record<string, unknown> = {};
  if (stored !== null && typeof stored === "object" && !Array.isArray(stored)) {
    const shape = notificationSettingsPatchSchema.shape;
    for (const [key, value] of Object.entries(stored)) {
      if (!(key in shape)) continue;
      const parsed = shape[key as keyof typeof shape].safeParse(value);
      if (parsed.success && parsed.data !== undefined) out[key] = parsed.data;
    }
  }
  return out as NotificationSettingsPatch;
}

/** Applies an edit to stored overrides: values set keys, `null` removes them. */
export function applyNotificationEdit(
  stored: unknown,
  edit: NotificationSettingsEdit,
): NotificationSettingsPatch {
  const out: Record<string, unknown> = {
    ...validNotificationOverrides(stored),
  };
  for (const [key, value] of Object.entries(edit)) {
    if (value === null) delete out[key];
    else if (value !== undefined) out[key] = value;
  }
  return out as NotificationSettingsPatch;
}

/** The shape of an email change request: the new address, and the password unless the account has none. */
export const emailChangeRequestSchema = z.object({
  newEmail: email,
  currentPassword: z.string().max(200).optional(),
});

export const emailChangeConfirmSchema = z.object({
  token: z.string().min(1).max(200),
});

/** POST /api/mail/test: an optional recipient, defaulting to the signed-in admin's address. */
export const mailTestSchema = z.object({ to: email.optional() }).strict();
