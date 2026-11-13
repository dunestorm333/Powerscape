import { describeActivity, type ActivityActorDTO, type ActivityEntryDTO, type ActivitySegment, type ActivityTextOptions } from "@powerscape/shared";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useId, type CSSProperties, type ReactNode } from "react";
import { activityEntries, activitySummary, exactTime, relativeTime, undoneText } from "../../lib/activity";
import { useMe } from "../../queries/useAuth";
import { useProjectActivity, useTaskActivity } from "../../queries/useActivity";
import { activityPrefsFor, useUiStore } from "../../stores/uiStore";
import { Button, ErrorText, Switch } from "./ui";

/*
 * The read-only activity log (Phase 6.15) at the bottom of the task sheet (collapsed by default)
 * and of a project's Details tab (open by default). Its header names the entry count and the
 * latest change; opened, it lists entries newest first, 30 at a time, with "Show older". An entry
 * that was undone stays in place, struck through, with who undid it. No comments, edits or Undo.
 * Whether it is open is remembered per user for the session (uiStore's activityPrefs).
 */

type Query = ReturnType<typeof useTaskActivity>;

/** Renders a task named in a sentence as a link, or null to show it as plain emphasis. */
type TaskLink = (taskId: number, text: string) => ReactNode | null;

/** The person's avatar: their photo, else their initial in their profile colour. */
export function ActorAvatar({ actor }: { actor: ActivityActorDTO }) {
  if (actor.avatarUrl) return <img src={actor.avatarUrl} alt="" className="size-6 shrink-0 rounded-full object-cover" />;
  return (
    <span
      data-accent-avatar
      style={actor.accentColor ? ({ "--avatar-accent": actor.accentColor } as CSSProperties) : undefined}
      className="flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold"
      aria-hidden
    >
      {actor.name.slice(0, 1).toUpperCase() || "?"}
    </span>
  );
}

function Segment({ seg, taskLink }: { seg: ActivitySegment; taskLink?: TaskLink }) {
  if (seg.ref?.type === "task" && taskLink) {
    const link = taskLink(seg.ref.id, seg.text);
    if (link) return link;
  }
  if (seg.ref || seg.emphasis) return <span className="font-medium text-zinc-100">{seg.text}</span>;
  return <>{seg.text}</>;
}

/** The sentence, with the actor's name (its opening words, when there's no cause) in bold. */
function Sentence({ entry, opts, taskLink }: { entry: ActivityEntryDTO; opts: ActivityTextOptions; taskLink?: TaskLink }) {
  const segs = describeActivity(entry, { ...opts, omitVia: true });
  const [first, ...rest] = segs;
  const name = entry.actor.name;
  const lead = !entry.cause && first && !first.ref && !first.emphasis && first.text.startsWith(name) ? first : null;
  return (
    <>
      {lead && <span className="font-semibold text-zinc-100">{name}</span>}
      {lead && lead.text.slice(name.length)}
      {(lead ? rest : segs).map((seg, i) => (
        <Segment key={i} seg={seg} taskLink={taskLink} />
      ))}
    </>
  );
}

/**
 * Marks a change made through MCP (a personal API key, Phase 6.16). The key's name, which plain-text
 * sentences give as "via “key”", is in the tooltip shown on hover or keyboard focus.
 */
export function McpBadge({ keyName }: { keyName: string }) {
  const tip = `Made through MCP with the key \u201c${keyName}\u201d`;
  const tipId = useId();
  return (
    <span className="group relative inline-flex align-middle">
      <span
        tabIndex={0}
        aria-describedby={tipId}
        className="rounded-full bg-indigo-500/15 px-1.5 py-px text-[10px] leading-4 font-semibold tracking-wide text-indigo-300 ring-1 ring-indigo-500/30 ring-inset focus-visible:outline-2 focus-visible:outline-indigo-400"
      >
        MCP
      </span>
      <span
        id={tipId}
        role="tooltip"
        className="pointer-events-none invisible absolute bottom-full left-1/2 z-20 mb-1 -translate-x-1/2 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs whitespace-nowrap text-zinc-200 opacity-0 shadow-lg transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
      >
        {tip}
      </span>
    </span>
  );
}

function Entry({ entry, opts, taskLink, now }: { entry: ActivityEntryDTO; opts: ActivityTextOptions; taskLink?: TaskLink; now: number }) {
  const undone = undoneText(entry, now);
  return (
    <li className={`flex items-start gap-2.5 py-2 ${undone ? "opacity-60" : ""}`}>
      <ActorAvatar actor={entry.actor} />
      <div className="min-w-0 flex-1 text-sm text-zinc-300">
        <span className={undone ? "line-through decoration-zinc-500" : undefined}>
          <Sentence entry={entry} opts={opts} taskLink={taskLink} />
        </span>{" "}
        {entry.viaKey && (
          <>
            <McpBadge keyName={entry.viaKey} />{" "}
          </>
        )}
        <time dateTime={entry.createdAt} title={exactTime(entry.createdAt)} className="text-xs whitespace-nowrap text-zinc-500">
          {relativeTime(entry.createdAt, now)}
        </time>
        {undone && entry.undone && (
          <div className="text-xs text-zinc-500">
            <span title={exactTime(entry.undone.at)}>{undone}</span>
          </div>
        )}
      </div>
    </li>
  );
}

export function ActivitySection({
  query,
  perspective,
  open,
  onOpenChange,
  controls,
  taskLink,
  boxed = false,
}: {
  query: Query;
  perspective: ActivityTextOptions["perspective"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Controls beside the header (the Details tab's Include tasks switch). */
  controls?: ReactNode;
  /** Drawn as a bordered card, like the Details tab's other cards; otherwise a ruled-off section. */
  boxed?: boolean;
  taskLink?: TaskLink;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const opts: ActivityTextOptions = { perspective };
  const now = Date.now();
  const pages = query.data?.pages;
  const summary = activitySummary(pages?.[0], opts, now);
  const entries = activityEntries(pages);
  const olderError = query.isFetchNextPageError ? query.error : null;

  return (
    <section aria-labelledby={`${id}-heading`} className={boxed ? "card space-y-2" : "space-y-2 border-t border-zinc-800 pt-4"}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id={`${id}-heading`} className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => onOpenChange(!open)}
            className="flex w-full min-w-0 items-center gap-1.5 rounded-md py-0.5 text-left text-sm hover:text-zinc-100"
            title={summary ?? undefined}
          >
            <ChevronRight size={14} aria-hidden className={`shrink-0 text-zinc-500 transition-transform ${open ? "rotate-90" : ""}`} />
            <span className="font-semibold text-zinc-200">Activity</span>
            {summary && <span className="min-w-0 truncate text-xs text-zinc-500">· {summary}</span>}
          </button>
        </h3>
        {controls}
      </div>
      <div id={listId} hidden={!open}>
        {open &&
          (query.isPending ? (
            <p className="py-2 text-sm text-zinc-500">Loading activity…</p>
          ) : query.isError ? (
            <ErrorText error={query.error} />
          ) : entries.length === 0 ? (
            <p className="py-2 text-sm text-zinc-500">No activity yet.</p>
          ) : (
            <>
              <ul className="divide-y divide-zinc-800/60">
                {entries.map((e) => (
                  <Entry key={e.id} entry={e} opts={opts} taskLink={taskLink} now={now} />
                ))}
              </ul>
              {query.hasNextPage && (
                <Button className="mt-2" onClick={() => void query.fetchNextPage()} disabled={query.isFetchingNextPage}>
                  {query.isFetchingNextPage ? "Loading…" : "Show older"}
                </Button>
              )}
              {olderError && <ErrorText error={olderError} />}
            </>
          ))}
      </div>
    </section>
  );
}

/** A task's log, at the bottom of its sheet; collapsed by default. Sub-tasks named in it open their sheet. */
export function TaskActivity({ taskId, opener }: { taskId: number; opener?: (taskId: number) => (() => void) | null }) {
  const me = useMe();
  const open = useUiStore((s) => activityPrefsFor(s, me.id).taskOpen);
  const setPrefs = useUiStore((s) => s.setActivityPrefs);
  const query = useTaskActivity(taskId);
  const taskLink: TaskLink | undefined = opener
    ? (id, text) => {
        const openIt = id === taskId ? null : opener(id);
        return openIt ? (
          <button type="button" onClick={openIt} className="font-medium text-zinc-100 underline-offset-2 hover:text-indigo-300 hover:underline">
            {text}
          </button>
        ) : null;
      }
    : undefined;
  return (
    <ActivitySection
      query={query}
      perspective="task"
      open={open}
      onOpenChange={(taskOpen) => setPrefs(me.id, { taskOpen })}
      taskLink={taskLink}
    />
  );
}

/** A project's log, at the bottom of its Details tab; open by default, with an Include tasks switch. */
export function ProjectActivity({ projectId }: { projectId: number }) {
  const me = useMe();
  const prefs = useUiStore((s) => activityPrefsFor(s, me.id));
  const setPrefs = useUiStore((s) => s.setActivityPrefs);
  const query = useProjectActivity(projectId, prefs.includeTasks);
  return (
    <ActivitySection
      query={query}
      perspective="project"
      boxed
      open={prefs.projectOpen}
      onOpenChange={(projectOpen) => setPrefs(me.id, { projectOpen })}
      controls={
        <Switch label="Include tasks" checked={prefs.includeTasks} onChange={(includeTasks) => setPrefs(me.id, { includeTasks })} />
      }
      taskLink={(taskId, text) => (
        <Link
          to="/projects/$projectId/tasks/$taskId"
          params={{ projectId: String(projectId), taskId: String(taskId) }}
          className="font-medium text-zinc-100 underline-offset-2 hover:text-indigo-300 hover:underline"
        >
          {text}
        </Link>
      )}
    />
  );
}
