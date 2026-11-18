/*
 * The wording and link target of a notification,
 * shared by the header bell and the notification emails so both say the same thing. Payloads are
 * JSON written by the backend (notificationService.ts, phaseEvents.ts, reminderJob.ts) and typed
 * `unknown` here: every field is read defensively, and a type this build doesn't know yet still
 * gets a sensible line instead of breaking the list.
 */
import { isValidDateTime } from "./calendar.js";
import type { NotificationDTO } from "./types.js";

export interface NotificationText {
  title: string;
  /** Secondary line (project name, dates), or null. */
  detail: string | null;
  tone: "info" | "success" | "warning" | "danger";
}

/** Where clicking a notification goes: a project, optionally a phase or task in it. */
export interface NotificationTarget {
  projectId: number;
  phaseId?: number;
  taskId?: number;
  /** The task is on the user's personal board, which opens at /board. */
  personal?: boolean;
  /** The task is in the shared backlog, which opens at /backlog. */
  backlog?: boolean;
  /** A comment on the task: the task sheet opens scrolled to it, briefly highlighted. */
  commentId?: number;
}

type Payload = Record<string, unknown>;

function payloadOf(n: Pick<NotificationDTO, "payload">): Payload {
  return n.payload !== null &&
    typeof n.payload === "object" &&
    !Array.isArray(n.payload)
    ? (n.payload as Payload)
    : {};
}

const str = (p: Payload, key: string): string | null => {
  const v = p[key];
  return typeof v === "string" && v.trim() !== "" ? v : null;
};

const id = (p: Payload, key: string): number | null => {
  const v = p[key];
  return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null;
};

const REMINDER_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/**
 * "12 Jan, 09:00" for a reminder ("YYYY-MM-DDTHH:mm" in the workspace's time zone, formatted from
 * its parts rather than through Date's local zone); the input unchanged when it isn't one.
 */
export function formatReminder(value: string): string {
  if (!isValidDateTime(value)) return value;
  const [date, time] = value.split("T") as [string, string];
  const [, month, day] = date.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  return `${day} ${REMINDER_MONTHS[month - 1]}, ${time}`;
}

/** "3 Nov 2026" from an ISO date, or the input when it isn't one. */
export function shortDay(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** "project_schedule_conflict" -> "Project schedule conflict". */
function humanise(type: string): string {
  const words = type.replace(/[_-]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : "Update";
}

export function notificationText(
  n: Pick<NotificationDTO, "type" | "payload">,
): NotificationText {
  const p = payloadOf(n);
  const project = str(p, "projectName");
  const quoted = (s: string | null, fallback: string) =>
    s ? `“${s}”` : fallback;

  switch (n.type) {
    case "project_started":
      return {
        title: `${quoted(project, "A project")} has started`,
        detail: null,
        tone: "info",
      };
    case "project_completed":
      return {
        title: `${quoted(project, "A project")} is complete`,
        detail: null,
        tone: "success",
      };
    case "project_delayed": {
      const oldEnd = str(p, "oldEnd");
      const newEnd = str(p, "newEnd");
      const cause = str(p, "causeProjectName");
      const dates =
        oldEnd && newEnd
          ? `Now ends ${shortDay(newEnd)} (was ${shortDay(oldEnd)})`
          : null;
      const because = cause ? `because ${quoted(cause, "")} moved` : null;
      return {
        title: `${quoted(project, "A project")} was pushed back`,
        detail: [dates, because].filter(Boolean).join(", ") || null,
        tone: "warning",
      };
    }
    case "phase_overdue": {
      const phase = str(p, "phaseName");
      const end = str(p, "endDate");
      return {
        title: `${quoted(phase, "A phase")} is overdue`,
        detail:
          [project, end ? `Was due to end ${shortDay(end)}` : null]
            .filter(Boolean)
            .join(" · ") || null,
        tone: "danger",
      };
    }
    case "phase_unblocked": {
      const phase = str(p, "phaseName");
      return {
        title: `${quoted(phase, "A phase")} is ready to start`,
        detail: project,
        tone: "success",
      };
    }
    case "task_sla_at_risk": {
      const task = str(p, "taskTitle");
      const due = str(p, "slaDueDate");
      return {
        title: `${quoted(task, "A task")} is at risk of missing its SLA`,
        detail:
          [project, due ? `SLA due ${shortDay(due)}` : null]
            .filter(Boolean)
            .join(" · ") || null,
        tone: "warning",
      };
    }
    case "task_sla_breached": {
      const task = str(p, "taskTitle");
      const due = str(p, "slaDueDate");
      return {
        title: `${quoted(task, "A task")} breached its SLA`,
        detail:
          [project, due ? `SLA was due ${shortDay(due)}` : null]
            .filter(Boolean)
            .join(" · ") || null,
        tone: "danger",
      };
    }
    case "task_reminder": {
      const task = str(p, "taskTitle");
      const at = str(p, "reminderAt");
      return {
        title: `${quoted(task, "A task")} is due`,
        detail:
          [project, at ? formatReminder(at) : null]
            .filter(Boolean)
            .join(" · ") || null,
        tone: "warning",
      };
    }
    case "task_due_soon": {
      const task = str(p, "taskTitle");
      const at = str(p, "reminderAt");
      return {
        title: `${quoted(task, "A task")} is almost due`,
        detail:
          [project, at ? `Due ${formatReminder(at)}` : null]
            .filter(Boolean)
            .join(" · ") || null,
        tone: "info",
      };
    }
    case "task_overdue": {
      const task = str(p, "taskTitle");
      const at = str(p, "reminderAt");
      return {
        title: `${quoted(task, "A task")} is overdue`,
        detail:
          [project, at ? `Was due ${formatReminder(at)}` : null]
            .filter(Boolean)
            .join(" · ") || null,
        tone: "danger",
      };
    }
    case "task_subscribed": {
      const task = str(p, "taskTitle");
      return {
        title: `You were subscribed to ${quoted(task, "a task")}`,
        detail: project,
        tone: "info",
      };
    }
    case "task_delegated": {
      const task = str(p, "taskTitle");
      return {
        title: `${quoted(task, "A task")} was delegated to you`,
        detail: project,
        tone: "info",
      };
    }
    case "comment_mention": {
      const task = str(p, "taskTitle");
      const author = str(p, "authorName") ?? "Someone";
      return {
        title: `${author} mentioned you on ${quoted(task, "a task")}`,
        detail: str(p, "excerpt") ?? project,
        tone: "info",
      };
    }
    case "workspace_member_added": {
      const workspace = str(p, "workspaceName");
      return {
        title: `You were added to ${quoted(workspace, "a workspace")}`,
        detail: str(p, "role") === "admin" ? "As a workspace admin" : null,
        tone: "info",
      };
    }
    case "global_admin_transferred": {
      const from = str(p, "fromName");
      return {
        title: "You are now the Global Admin",
        detail: from ? `${from} handed the role to you` : null,
        tone: "info",
      };
    }
    default:
      // Types added later (e.g. schedule conflicts): a readable label and the project, if any.
      return { title: humanise(String(n.type)), detail: project, tone: "info" };
  }
}

/** Where a notification leads, from its payload and entity; null when it names no project. */
export function notificationTarget(
  n: Pick<NotificationDTO, "entityType" | "entityId" | "payload">,
): NotificationTarget | null {
  const p = payloadOf(n);
  const projectId =
    id(p, "projectId") ?? (n.entityType === "project" ? n.entityId : null);
  if (projectId === null) return null;
  const taskId =
    id(p, "taskId") ?? (n.entityType === "task" ? n.entityId : null);
  if (taskId !== null) {
    const commentId = id(p, "commentId");
    const comment = commentId === null ? {} : { commentId };
    if (p.isBacklog === true)
      return { projectId, taskId, backlog: true, ...comment };
    return p.isPersonal === true
      ? { projectId, taskId, personal: true, ...comment }
      : { projectId, taskId, ...comment };
  }
  const phaseId =
    id(p, "phaseId") ?? (n.entityType === "phase" ? n.entityId : null);
  if (phaseId !== null) return { projectId, phaseId };
  return { projectId };
}

/**
 * The app path a target opens, as the bell navigates to it: the backlog or personal board with the
 * task's sheet open (`?task=`, plus `&comment=` to scroll to a comment), a project task's page
 * (`?comment=` likewise), or the project (a phase opens its project; the bell
 * then focuses the phase, which a link can't carry).
 */
export function notificationPath(target: NotificationTarget): string {
  // A comment adds `comment=<id>`: the sheet opens scrolled to it.
  const comment =
    target.commentId !== undefined ? `comment=${target.commentId}` : null;
  if (target.taskId !== undefined && target.backlog)
    return `/backlog?task=${target.taskId}${comment ? `&${comment}` : ""}`;
  if (target.taskId !== undefined && target.personal)
    return `/board?task=${target.taskId}${comment ? `&${comment}` : ""}`;
  if (target.taskId !== undefined)
    return `/projects/${target.projectId}/tasks/${target.taskId}${comment ? `?${comment}` : ""}`;
  return `/projects/${target.projectId}`;
}

/** The Profile page's Notifications section, where a user chooses what reaches them in the app, and by email. */
export const NOTIFICATION_SETTINGS_PATH = "/profile#notifications";

/** The Profile page, which holds the master "Email notifications" switch. */
export const PROFILE_PATH = "/profile";
