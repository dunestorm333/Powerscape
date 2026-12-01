/*
 * Sentences for activity log entries. An entry (one batch, one subject) becomes one
 * sentence, actor first: "Sam moved it to Review and changed its due date to 14 Dec, 09:00". In a
 * task's own log the task is "it"; in a project's log a task is named (as a link) on first
 * mention and is "it" after that. A change the system made for another action is phrased with
 * that action as the doer: "Sam's shift of *Build* moved it to 3 Dec – 7 Dec". A change made through
 * a personal API key (MCP) ends with the key's name: "Sam moved it to Review via “Claude desktop”" (the log
 * drops it with `omitVia` and shows an MCP badge instead).
 *
 * `describeActivity` returns segments so the UI can render names as links or emphasis;
 * `activityText` joins them into plain text (tests, the section header, titles and aria labels).
 */
import type {
  ActivityCause,
  ActivityChange,
  ActivityDates,
  ActivityEntryDTO,
  ActivityPlace,
  ActivityRef,
  ActivityTagRef,
  SubtaskAction,
} from "./activity.js";
import { formatReminder } from "./notifications.js";
import type { TaskPriority, TaskStatus } from "./phases.js";
import type { ProjectRole, ProjectStatus, SubscriberRole } from "./types.js";

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  review: "Review",
  done: "Done",
};

export const TASK_PRIORITY_LABEL: Record<TaskPriority, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  planning: "Planning",
  active: "Active",
  completed: "Completed",
  archived: "Archived",
};

export const PROJECT_ROLE_LABEL: Record<ProjectRole, string> = {
  viewer: "Viewer",
  editor: "Editor",
  admin: "Admin",
};

export const SUBSCRIBER_ROLE_LABEL: Record<SubscriberRole, string> = {
  reviewer: "Reviewer",
  approver: "Approver",
  notify: "Notify",
  cc: "CC",
};

export type ActivityRefType = "task" | "phase" | "project";

/** A piece of a sentence: plain text, a named thing (a link where the UI can open it), or emphasis. */
export type ActivitySegment =
  | { text: string; ref?: undefined; emphasis?: undefined }
  | { text: string; ref: { type: ActivityRefType; id: number }; emphasis?: undefined }
  | { text: string; emphasis: true; ref?: undefined };

export interface ActivityTextOptions {
  /** "task": the entry is in the subject task's own log ("it"); "project": in a project's log. */
  perspective: "task" | "project";
  /**
   * Leave out the closing ` via “key”` of a change made through an API key: the activity log
   * shows an MCP badge (with the key in its tooltip) instead. Plain-text uses keep it.
   */
  omitVia?: boolean;
}

type Seg = ActivitySegment;

const t = (text: string): Seg => ({ text });
const em = (text: string): Seg => ({ text, emphasis: true });
const ref = (type: ActivityRefType, r: ActivityRef): Seg => ({ text: r.name, ref: { type, id: r.id } });

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "14 Dec" from an ISO date (from its parts, so no time zone can shift it); the input otherwise. */
export function activityDay(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${Number(m[3])} ${month}` : date;
}

/** "3 Dec – 7 Dec", "from 3 Dec", "until 7 Dec" or "no dates". */
export function activityDates(d: ActivityDates): string {
  if (d.start && d.end) return `${activityDay(d.start)} – ${activityDay(d.end)}`;
  if (d.start) return `from ${activityDay(d.start)}`;
  if (d.end) return `until ${activityDay(d.end)}`;
  return "no dates";
}

/** "a", "a and b", "a, b and c", each item its own segments. */
function list(items: Seg[][]): Seg[] {
  const out: Seg[] = [];
  items.forEach((item, i) => {
    if (i > 0) out.push(t(i === items.length - 1 ? " and " : ", "));
    out.push(...item);
  });
  return out;
}

/**
 * How the subject is named in this sentence. A task in a project log is named on first mention
 * and "it" afterwards; in its own log it is always "it"; the project in its own log is "the project".
 */
class Subject {
  private named = false;
  constructor(
    private readonly entry: ActivityEntryDTO,
    private readonly perspective: ActivityTextOptions["perspective"],
  ) {}

  private nameOnce(): Seg | null {
    if (this.entry.subject.type !== "task" || this.perspective === "task" || this.named) return null;
    this.named = true;
    return ref("task", this.entry.subject);
  }

  /** "it" / "*Build*" / "the project". */
  obj(): Seg[] {
    if (this.entry.subject.type === "project") return [t("the project")];
    const name = this.nameOnce();
    return name ? [name] : [t("it")];
  }

  /** "its due date" / "*Build*'s due date" / "the project's due date". */
  poss(noun: string): Seg[] {
    if (this.entry.subject.type === "project") return [t(`the project's ${noun}`)];
    const name = this.nameOnce();
    return name ? [name, t(`'s ${noun}`)] : [t(`its ${noun}`)];
  }

  /** "the title" in its own log; "the title of *Build*" (then "its title") in a project's. */
  the(noun: string): Seg[] {
    if (this.entry.subject.type === "task" && this.perspective === "task") return [t(`the ${noun}`)];
    if (this.entry.subject.type === "project") return [t(`the project ${noun}`)];
    const name = this.nameOnce();
    return name ? [t(`the ${noun} of `), name] : [t(`its ${noun}`)];
  }

  /** "" in its own log; " on *Build*" (first mention) in a project's, for sub-task summaries. */
  on(): Seg[] {
    const name = this.perspective === "project" ? this.nameOnce() : null;
    return name ? [t(" on "), name] : [];
  }
}

/** Where a task sits: "*Build* in *Website*", "the backlog", "Alex's board". */
function place(p: ActivityPlace): Seg[] {
  switch (p.kind) {
    case "project":
      return [ref("phase", p.phase), t(" in "), ref("project", p.project)];
    case "backlog":
      return [t("the backlog")];
    case "personal":
      return [t(p.owner ? `${p.owner.name}'s board` : "a personal board")];
  }
}

/** A move's destination; within one project only the phase is named. */
function moveClause(s: Subject, from: ActivityPlace, to: ActivityPlace): Seg[] {
  if (from.kind === "project" && to.kind === "project" && from.project.id === to.project.id) {
    return [t("moved "), ...s.obj(), t(" from "), ref("phase", from.phase), t(" to "), ref("phase", to.phase)];
  }
  return [t("moved "), ...s.obj(), t(" from "), ...place(from), t(" to "), ...place(to)];
}

function tagList(tags: ActivityTagRef[]): Seg[] {
  return list(tags.map((tag) => [em(tag.name)]));
}

/** A sub-task summary in its parent's log: [before the name, after it]. */
const SUBTASK_WORDS: Record<SubtaskAction, [string, string]> = {
  added: ["added sub-task ", ""],
  completed: ["completed sub-task ", ""],
  reopened: ["reopened sub-task ", ""],
  reordered: ["reordered sub-task ", ""],
  nested: ["moved ", " in as a sub-task"],
  promoted: ["made sub-task ", " a task of its own"],
  removed: ["removed sub-task ", ""],
};

/** One change as a clause without its doer: "moved it to Review". */
function clause(change: ActivityChange, s: Subject): Seg[] {
  switch (change.type) {
    // ---- Task changes ----
    case "task_created":
      return change.parent
        ? [t("created "), ...s.obj(), t(" as a sub-task of "), ref("task", change.parent)]
        : [t("created "), ...s.obj(), t(" in "), ...place(change.place)];
    case "status":
      if (change.to === "done") return [t("completed "), ...s.obj()];
      if (change.from === "done") return [t("reopened "), ...s.obj(), t(` as ${TASK_STATUS_LABEL[change.to]}`)];
      return [t("moved "), ...s.obj(), t(` to ${TASK_STATUS_LABEL[change.to]}`)];
    case "priority":
      if (!change.to) return [t("cleared "), ...s.poss("priority")];
      return [t("set "), ...s.poss("priority"), t(` to ${TASK_PRIORITY_LABEL[change.to]}`)];
    case "owner":
      if (!change.to) return [t("unassigned "), ...s.obj(), ...(change.from ? [t(` from ${change.from.name}`)] : [])];
      if (!change.from) return [t("assigned "), ...s.obj(), t(` to ${change.to.name}`)];
      return [t("reassigned "), ...s.obj(), t(` from ${change.from.name} to ${change.to.name}`)];
    case "reminder":
      if (!change.to) return [t("cleared "), ...s.poss("due date")];
      if (!change.from) return [t("set "), ...s.poss("due date"), t(` to ${formatReminder(change.to)}`)];
      return [t("changed "), ...s.poss("due date"), t(` from ${formatReminder(change.from)} to ${formatReminder(change.to)}`)];
    case "moved":
      return moveClause(s, change.from, change.to);
    case "reordered":
      return [t("reordered "), ...s.obj()];
    case "tags": {
      const parts: Seg[][] = [];
      if (change.added.length > 0) parts.push([t("tagged "), ...s.obj(), t(" "), ...tagList(change.added)]);
      if (change.removed.length > 0) {
        parts.push([t(change.removed.length === 1 ? "removed tag " : "removed tags "), ...tagList(change.removed), t(" from "), ...s.obj()]);
      }
      return parts.length > 0 ? list(parts) : [t("changed "), ...s.poss("tags")];
    }
    case "pinned":
      return [t(change.pinned ? "pinned " : "unpinned "), ...s.obj()];
    case "title_edited":
      return [t("edited "), ...s.the("title")];
    case "description_edited":
      return [t("edited "), ...s.the("description")];
    case "nested":
      return [t("made "), ...s.obj(), t(" a sub-task of "), ref("task", change.into)];
    case "promoted":
      return [t("made "), ...s.obj(), t(" a task of its own, out of "), ref("task", change.from)];
    case "subtask": {
      const [before, after] = SUBTASK_WORDS[change.action];
      return [t(before), ref("task", change.subtask), ...(after ? [t(after)] : []), ...s.on()];
    }
    case "linked":
      return [t("linked "), ...s.poss("sub-tasks"), t(" with "), ref("task", change.with)];
    case "unlinked":
      return [t("unlinked "), ...s.poss("sub-tasks"), ...(change.with ? [t(" from "), ref("task", change.with)] : [])];
    case "task_subscriber": {
      const who = change.user.name;
      if (change.excluded) {
        return change.action === "removed"
          ? [t(`stopped excluding ${who} from `), ...s.obj()]
          : [t(`excluded ${who} from `), ...s.obj()];
      }
      const role = change.role ? SUBSCRIBER_ROLE_LABEL[change.role] : null;
      if (change.action === "removed") return [t(`removed ${who}${role ? ` as ${role}` : ""} from `), ...s.obj()];
      if (change.action === "changed") return [t(`made ${who} ${role ?? "a subscriber"} on `), ...s.obj()];
      return [t(`added ${who} as ${role ?? "a subscriber"} on `), ...s.obj()];
    }
    case "attachment":
      return change.action === "added"
        ? [t("attached "), em(change.fileName), t(" to "), ...s.obj()]
        : [t("removed attachment "), em(change.fileName), t(" from "), ...s.obj()];
    case "archived":
      return [t("archived "), ...s.obj()];
    case "restored":
      return [t("restored "), ...s.obj()];

    // ---- Project changes ----
    case "project_created":
      return [t("created "), ...s.obj()];
    case "project_renamed":
      return [t("renamed "), ...s.obj(), t(" from "), em(change.from), t(" to "), em(change.to)];
    case "project_described":
      return [t("edited "), ...s.the("description")];
    case "project_tags": {
      const parts: Seg[][] = [];
      if (change.added.length > 0) parts.push([t("tagged "), ...s.obj(), t(" "), ...tagList(change.added)]);
      if (change.removed.length > 0) {
        parts.push([t(change.removed.length === 1 ? "removed tag " : "removed tags "), ...tagList(change.removed), t(" from "), ...s.obj()]);
      }
      return parts.length > 0 ? list(parts) : [t("changed "), ...s.poss("tags")];
    }
    case "project_primary_tag":
      if (!change.to) return [t("cleared "), ...s.poss("primary tag")];
      return [t("made "), em(change.to.name), t(" "), ...s.poss("primary tag")];
    case "project_status":
      return [
        t("changed "),
        ...s.the("status"),
        t(` from ${PROJECT_STATUS_LABEL[change.from]} to ${PROJECT_STATUS_LABEL[change.to]}`),
      ];
    case "project_dates":
      return [t("changed "), ...s.the("dates"), t(` from ${activityDates(change.from)} to ${activityDates(change.to)}`)];
    case "project_shifted": {
      const others = change.projectsMoved > 1 ? ` (${change.projectsMoved} projects moved)` : "";
      return [t("moved "), ...s.obj(), t(` from ${activityDates(change.from)} to ${activityDates(change.to)}${others}`)];
    }
    case "project_pinned":
      return [t(change.pinned ? "pinned " : "unpinned "), ...s.poss("dates")];
    case "member": {
      const who = change.user.name;
      if (change.action === "removed") return [t(`removed ${who} from `), ...s.obj()];
      const role = change.role ? PROJECT_ROLE_LABEL[change.role] : "a member";
      if (change.action === "role_changed") {
        return [t(`changed ${who}'s role${change.fromRole ? ` from ${PROJECT_ROLE_LABEL[change.fromRole]}` : ""} to ${role}`)];
      }
      return [t(`added ${who} as ${role}`)];
    }
    case "subscriber": {
      const who = change.user.name;
      const role = change.role ? SUBSCRIBER_ROLE_LABEL[change.role] : null;
      if (change.action === "removed") return [t(`removed ${who} as ${role ?? "a subscriber"}`)];
      if (change.action === "changed") return [t(`made ${who} ${role ?? "a subscriber"}`)];
      return [t(`added ${who} as ${role ?? "a subscriber"}`)];
    }
    case "project_dependency": {
      const other = ref("project", change.other);
      if (change.action === "added") {
        return change.direction === "after"
          ? [t("chained "), ...s.obj(), t(" after "), other]
          : [t("chained "), other, t(" after "), ...s.obj()];
      }
      return change.direction === "after"
        ? [t("unchained "), ...s.obj(), t(" from "), other]
        : [t("unchained "), other, t(" from "), ...s.obj()];
    }

    // ---- Phase events ----
    case "phase_added":
      return [t("added phase "), ref("phase", change.phase)];
    case "phase_renamed":
      return [t("renamed phase "), em(change.from), t(" to "), ref("phase", { id: change.phase.id, name: change.to })];
    case "phase_described":
      return [t("edited the description of phase "), ref("phase", change.phase)];
    case "phase_reordered":
      return [t("reordered phase "), ref("phase", change.phase)];
    case "phase_moved":
      return [t("moved phase "), ref("phase", change.phase), t(` from ${activityDates(change.from)} to ${activityDates(change.to)}`)];
    case "phase_dated":
      // A new phase has no dates until it is scheduled; undoing that unschedules it again.
      if (!change.from.start && !change.from.end) return [t("scheduled phase "), ref("phase", change.phase), t(` for ${activityDates(change.to)}`)];
      if (!change.to.start && !change.to.end) return [t("unscheduled phase "), ref("phase", change.phase)];
      return [
        t("changed the dates of phase "),
        ref("phase", change.phase),
        t(` from ${activityDates(change.from)} to ${activityDates(change.to)}`),
      ];
    case "phase_dependency":
      return change.action === "added"
        ? [t("made phase "), ref("phase", change.phase), t(" wait on "), ref("phase", change.other)]
        : [t("stopped phase "), ref("phase", change.phase), t(" waiting on "), ref("phase", change.other)];
    case "phase_unblocked":
      return [t("unblocked phase "), ref("phase", change.phase)];
    case "phase_removed":
      return [t("removed phase "), ref("phase", change.phase)];
    case "phase_archived":
      return [t("archived phase "), ref("phase", change.phase)];
    case "phase_restored":
      return [t("restored phase "), ref("phase", change.phase)];
    default: {
      // A variant this build doesn't know (a newer backend): still a readable line.
      const unknown: never = change;
      void unknown;
      return [t("made a change")];
    }
  }
}

const CAUSE_NOUN: Record<ActivityCause["kind"], string> = {
  shift: "shift of",
  move: "move of",
  reopen: "reopening of",
  change: "change to",
};

/** "Sam's shift of *Build*": the doer of a change the system made for another action. */
function causeDoer(entry: ActivityEntryDTO, cause: ActivityCause): Seg[] {
  const what = cause.kind === "reopen" && cause.subject.type === "task" ? "reopening of sub-task" : CAUSE_NOUN[cause.kind];
  return [t(`${entry.actor.name}'s ${what} `), ref(cause.subject.type, cause.subject)];
}

/** Merges neighbouring plain-text segments, so the result is easy to render and compare. */
function compact(segs: Seg[]): Seg[] {
  const out: Seg[] = [];
  for (const seg of segs) {
    const last = out.at(-1);
    if (last && seg.ref === undefined && !seg.emphasis && last.ref === undefined && !last.emphasis) {
      out[out.length - 1] = t(last.text + seg.text);
    } else {
      out.push(seg);
    }
  }
  return out;
}

/** The entry as one sentence (no full stop), in segments. */
export function describeActivity(entry: ActivityEntryDTO, opts: ActivityTextOptions): ActivitySegment[] {
  const s = new Subject(entry, opts.perspective);
  const doer = entry.cause ? causeDoer(entry, entry.cause) : [t(entry.actor.name)];
  const clauses = entry.changes.map((c) => clause(c, s));
  const body = clauses.length > 0 ? list(clauses) : [t("made a change")];
  const via = entry.viaKey && !opts.omitVia ? [t(` via \u201c${entry.viaKey}\u201d`)] : [];
  return compact([...doer, t(" "), ...body, ...via]);
}

/** Segments as plain text. */
export function activitySegmentsText(segments: readonly ActivitySegment[]): string {
  return segments.map((seg) => seg.text).join("");
}

/** The entry as one plain sentence: "Sam moved it to Review". */
export function activityText(entry: ActivityEntryDTO, opts: ActivityTextOptions): string {
  return activitySegmentsText(describeActivity(entry, opts));
}
