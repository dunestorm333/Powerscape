import { TASK_PRIORITIES, TASK_PRIORITY_LABEL, taskIdQuery, type SearchCompletion, type SearchKind, type SearchResultsDTO, type SearchScope, type SearchTaskHit, type TaskPriority } from "@powerscape/shared";
import { PRIORITY_COLOR } from "./priority";
import { projectColor } from "./projectColor";

export type SearchGroupKey = "tasks" | "members" | "tags" | "projects" | "phases";

export interface SearchItem {
  /** Unique across groups, used as the option element id suffix. */
  key: string;
  group: SearchGroupKey;
  id: number;
  label: string;
  detail?: string;
  projectId?: number;
  /** A task on the user's personal board (opens on /board). */
  isPersonal?: boolean;
  /** A task in the backlog (opens on /backlog). */
  isBacklog?: boolean;
  /** A task on the workspace's Team Board (opens on /team-board). */
  isTeamBoard?: boolean;
  color?: string;
  /** The task a "#<id>" query names; it leads the list and Enter opens it. */
  idMatch?: boolean;
  /** For an id match: the workspace it lives in (null on the user's own board), switched to before opening. */
  workspaceId?: number | null;
}

export interface SearchGroup {
  key: SearchGroupKey;
  label: string;
  items: SearchItem[];
}

export const SEARCH_GROUP_LABEL: Record<SearchGroupKey, string> = {
  tasks: "Tasks",
  members: "Members",
  tags: "Tags",
  projects: "Projects",
  phases: "Phases",
};

/** Where a result opens. Mapped to router calls by the HUD. Everything the search bar filters by is a chip. */
export type SearchTarget =
  | { to: "/projects/$projectId/tasks/$taskId"; params: { projectId: string; taskId: string } }
  | { to: "/projects/$projectId"; params: { projectId: string }; phaseId?: number }
  | { to: "/board"; search?: { task: number } }
  | { to: "/backlog"; search?: { task: number } }
  | { to: "/team-board"; search?: { task: number } }
  /** A member, tag, project or phase picked in the search panel: toggles its filter chip and stays open. */
  | { to: "chip" };

/**
 * The kinds a search can be filtered by; picking one never leaves the panel. "completion" is the
 * Open/Complete filter, typed rather than picked from the results, and only one of it applies.
 * "priority" is typed too ("$h", "$m", "$l"); any of the typed levels match.
 */
export type SearchChipKind = Exclude<SearchGroupKey, "tasks"> | "completion" | "priority";

export const SEARCH_CHIP_KINDS: readonly SearchChipKind[] = ["completion", "priority", "members", "tags", "projects", "phases"];

/** The character that starts a priority filter, and the letters after it that pick a level. */
export const SEARCH_PRIORITY_KEY = "$";
export const SEARCH_PRIORITY_LETTERS: Record<string, TaskPriority> = { h: "high", m: "medium", l: "low" };

/** A priority chip's id is its level's rank, 1 (Low) to 3 (High). */
const priorityId = (p: TaskPriority) => TASK_PRIORITIES.indexOf(p) + 1;

/** The chip for a priority filter, in its level's colour. */
export function priorityChip(priority: TaskPriority): SearchChip {
  return { kind: "priority", id: priorityId(priority), label: TASK_PRIORITY_LABEL[priority], color: PRIORITY_COLOR[priority] };
}

/** The priorities the chips filter by, in the order they were added. */
export function chipPriorities(chips: readonly SearchChip[]): TaskPriority[] {
  return chips.filter((c) => c.kind === "priority").map((c) => TASK_PRIORITIES[c.id - 1]!).filter((p) => p !== undefined);
}

/**
 * Takes a priority key ("$h" High, "$m" Medium, "$l" Low, any case) off the start of the input, or
 * off the start of the term right after a kind prefix ("!$h" is High priority tasks). Returns null
 * when there is none; a lone "$" waits for its letter.
 */
export function takePriorityKey(input: string): { priority: TaskPriority; rest: string } | null {
  const lead = input.length - input.trimStart().length;
  const at = (i: number) => (input.charAt(i) === SEARCH_PRIORITY_KEY ? SEARCH_PRIORITY_LETTERS[input.charAt(i + 1).toLowerCase()] : undefined);
  if (at(lead)) return { priority: at(lead)!, rest: input.slice(0, lead) + input.slice(lead + 2) };
  if (SEARCH_PREFIXES[input.charAt(lead)] !== undefined && at(lead + 1)) {
    return { priority: at(lead + 1)!, rest: input.slice(0, lead + 1) + input.slice(lead + 3) };
  }
  return null;
}

/** The characters that set the completion filter when typed at the start of the search. */
export const SEARCH_COMPLETION_KEYS: Record<string, SearchCompletion> = { ",": "open", ".": "complete" };

const COMPLETION_ID: Record<SearchCompletion, number> = { open: 1, complete: 2 };
const COMPLETION_LABEL: Record<SearchCompletion, string> = { open: "Open", complete: "Complete" };

/** The chip for an Open or Complete filter. */
export function completionChip(completion: SearchCompletion): SearchChip {
  return { kind: "completion", id: COMPLETION_ID[completion], label: COMPLETION_LABEL[completion] };
}

/** The completion filter the chips apply, if any. */
export function chipCompletion(chips: readonly SearchChip[]): SearchCompletion | null {
  const chip = chips.find((c) => c.kind === "completion");
  if (!chip) return null;
  return chip.id === COMPLETION_ID.complete ? "complete" : "open";
}

/**
 * The chips after typing a completion key: it replaces any other completion filter (added last, so
 * undo takes it off first), and typing the active one again removes it.
 */
export function setCompletion(chips: readonly SearchChip[], completion: SearchCompletion): SearchChip[] {
  const rest = chips.filter((c) => c.kind !== "completion");
  return chipCompletion(chips) === completion ? rest : [...rest, completionChip(completion)];
}

/**
 * Takes a completion key ("," open, "." complete) off the start of the input, or off the start of
 * the term right after a kind prefix ("!." is complete tasks). Returns null when there is none.
 */
export function takeCompletionKey(input: string): { completion: SearchCompletion; rest: string } | null {
  const lead = input.length - input.trimStart().length;
  const at = (i: number) => SEARCH_COMPLETION_KEYS[input.charAt(i)];
  if (at(lead)) return { completion: at(lead)!, rest: input.slice(0, lead) + input.slice(lead + 1) };
  if (SEARCH_PREFIXES[input.charAt(lead)] !== undefined && at(lead + 1)) {
    return { completion: at(lead + 1)!, rest: input.slice(0, lead + 1) + input.slice(lead + 2) };
  }
  return null;
}

export function isChipGroup(group: SearchGroupKey): group is Exclude<SearchGroupKey, "tasks"> {
  return group !== "tasks";
}

/** An active search-bar filter: one member, tag, project or phase. These never touch a view's filters. */
export interface SearchChip {
  kind: SearchChipKind;
  id: number;
  /** What to show on the chip; picked up from the result, which may no longer be listed once the query changes. */
  label: string;
  color?: string;
}

/** The chips after toggling `chip`: added when absent (last), removed when present. */
export function toggleChip(chips: readonly SearchChip[], chip: SearchChip): SearchChip[] {
  return chips.some((c) => c.kind === chip.kind && c.id === chip.id)
    ? chips.filter((c) => !(c.kind === chip.kind && c.id === chip.id))
    : [...chips, chip];
}

/** The ids selected for one kind, in the order they were added. */
export function chipIds(chips: readonly SearchChip[], kind: SearchChipKind): number[] {
  return chips.filter((c) => c.kind === kind).map((c) => c.id);
}

/**
 * The chip an undo (backtick) removes: the most recently applied one **in scope** — a chip the
 * current scope hides was not the last filter the user could act on, so it is not undone either.
 */
export function lastChip(chips: readonly SearchChip[], scope: SearchScope): SearchChip | null {
  const active = scopeChips(chips, scope);
  return active.length > 0 ? active[active.length - 1]! : null;
}

/**
 * The chips that apply to a scope: Personal Board holds only your own tasks in one hidden project, and the
 * backlog is its own hidden project, so member, project and phase chips are hidden there (and come
 * back when the scope switches) — the same rule the member filter always followed. The completion
 * and priority chips apply in every scope.
 */
export function scopeChips(chips: readonly SearchChip[], scope: SearchScope): SearchChip[] {
  // Completion and priority apply everywhere: every scope has tasks that are open or done, and prioritised.
  const everywhere = (c: SearchChip) => c.kind === "completion" || c.kind === "priority";
  if (scope === "board") return chips.filter((c) => c.kind === "tags" || everywhere(c));
  if (scope === "backlog" || scope === "team-board") return chips.filter((c) => c.kind === "members" || c.kind === "tags" || everywhere(c));
  return [...chips];
}

/** The scopes in Ctrl-key order. `key` is the digit that jumps straight to one with Ctrl (Ctrl+0 is All). */
export const SEARCH_SCOPES: { scope: SearchScope; label: string; key: string }[] = [
  { scope: "all", label: "All", key: "0" },
  { scope: "roadmap", label: "Roadmap", key: "1" },
  { scope: "board", label: "Personal Board", key: "2" },
  { scope: "backlog", label: "Backlog", key: "3" },
  { scope: "team-board", label: "Team Board", key: "4" },
];

/**
 * A search opened with Ctrl+F starts in the current view — Personal Board and Backlog on their pages,
 * the Roadmap on it and on a project's pages, All elsewhere. `/` starts on All instead (the HUD
 * overrides after focus).
 */
export function defaultScopeFor(pathname: string): SearchScope {
  if (pathname === "/board" || pathname.startsWith("/board/")) return "board";
  if (pathname === "/backlog" || pathname.startsWith("/backlog/")) return "backlog";
  if (pathname === "/team-board" || pathname.startsWith("/team-board/")) return "team-board";
  if (pathname === "/" || pathname.startsWith("/projects")) return "roadmap";
  return "all";
}

/** The scope Alt+digit selects, or null for any other key. Uses `code` so Option+digit on macOS still matches. */
export function scopeForShortcut(e: Pick<KeyboardEvent, "code" | "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): SearchScope | null {
  // Ctrl, not Alt: Option/Alt and a digit types characters on some layouts ("#" is Option+3 on a Mac UK keyboard).
  if (!e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return null;
  const digit = /^Digit(\d)$/.exec(e.code)?.[1] ?? (/^\d$/.test(e.key) ? e.key : undefined);
  return SEARCH_SCOPES.find((s) => s.key === digit)?.scope ?? null;
}

/**
 * Drops anything outside `scope`. The server already limits results; this keeps a stale or
 * cached response for the other scope from ever showing (the personal board is private).
 */
export function limitToScope(r: SearchResultsDTO, scope: SearchScope): SearchResultsDTO {
  if (scope === "all") return r;
  if (scope === "backlog") return { ...r, tasks: r.tasks.filter((t) => t.isBacklog), projects: [], phases: [] };
  // The task a "#<id>" query names is kept whatever the scope: it was asked for by id.
  if (scope === "board") return { tasks: r.tasks.filter((t) => t.isPersonal), tags: r.tags, projects: [], phases: [], members: [], taskById: r.taskById };
  if (scope === "team-board") return { ...r, tasks: r.tasks.filter((t) => t.isTeamBoard), projects: [], phases: [] };
  return { ...r, tasks: r.tasks.filter((t) => !t.isPersonal && !t.isBacklog && !t.isTeamBoard) };
}

/** Trailing-edge debounce with cancel. */
export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wrapped = (...args: A) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      fn(...args);
    }, ms);
  };
  wrapped.cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return wrapped;
}

/** Where a task result lives, shown beside its title. */
function taskDetail(t: SearchTaskHit): string {
  return t.isBacklog ? "Backlog" : t.isPersonal ? "Personal Board" : t.isTeamBoard ? "Team Board" : `${t.projectName} / ${t.phaseName}`;
}

/** Groups in display order; empty groups are dropped. A "#<id>" match leads the tasks. */
export function groupResults(r: SearchResultsDTO | undefined): SearchGroup[] {
  if (!r) return [];
  const byId = r.taskById;
  const idItem: SearchItem[] = byId
    ? [
        {
          key: `tasks-id-${byId.id}`,
          group: "tasks",
          id: byId.id,
          label: `#${byId.id} ${byId.title}`,
          detail: taskDetail(byId),
          projectId: byId.projectId,
          isPersonal: byId.isPersonal,
          isBacklog: byId.isBacklog,
          isTeamBoard: byId.isTeamBoard,
          idMatch: true,
          workspaceId: byId.workspaceId,
        },
      ]
    : [];
  const groups: SearchGroup[] = [
    {
      key: "tasks",
      label: SEARCH_GROUP_LABEL.tasks,
      items: [...idItem, ...r.tasks.filter((t) => t.id !== byId?.id).map((t): SearchItem => ({
        key: `tasks-${t.id}`,
        group: "tasks",
        id: t.id,
        label: t.title,
        detail: taskDetail(t),
        projectId: t.projectId,
        isPersonal: t.isPersonal,
        isBacklog: t.isBacklog,
        isTeamBoard: t.isTeamBoard,
      }))],
    },
    {
      key: "members",
      label: SEARCH_GROUP_LABEL.members,
      items: r.members.map((m) => ({ key: `members-${m.id}`, group: "members", id: m.id, label: m.displayName })),
    },
    {
      key: "tags",
      label: SEARCH_GROUP_LABEL.tags,
      items: r.tags.map((t) => ({ key: `tags-${t.id}`, group: "tags", id: t.id, label: t.name, color: t.color })),
    },
    {
      key: "projects",
      label: SEARCH_GROUP_LABEL.projects,
      items: r.projects.map((p) => ({ key: `projects-${p.id}`, group: "projects", id: p.id, label: p.name, detail: p.status, color: projectColor(p), projectId: p.id })),
    },
    {
      key: "phases",
      label: SEARCH_GROUP_LABEL.phases,
      items: r.phases.map((p) => ({ key: `phases-${p.id}`, group: "phases", id: p.id, label: p.name, detail: p.projectName, projectId: p.projectId })),
    },
  ];
  return groups.filter((g) => g.items.length > 0);
}

export function flattenGroups(groups: SearchGroup[]): SearchItem[] {
  return groups.flatMap((g) => g.items);
}

/** Next highlighted index for ArrowUp/ArrowDown; wraps, and -1 means nothing highlighted. */
export function moveIndex(current: number, delta: 1 | -1, count: number): number {
  if (count <= 0) return -1;
  if (current < 0) return delta === 1 ? 0 : count - 1;
  return (current + delta + count) % count;
}

/** Where a result goes: tasks, projects and phases open; members and tags toggle a filter chip instead. */
export function targetFor(item: SearchItem): SearchTarget {
  switch (item.group) {
    case "tasks":
      if (item.isBacklog) return { to: "/backlog", search: { task: item.id } };
      if (item.isPersonal) return { to: "/board", search: { task: item.id } };
      if (item.isTeamBoard) return { to: "/team-board", search: { task: item.id } };
      return { to: "/projects/$projectId/tasks/$taskId", params: { projectId: String(item.projectId), taskId: String(item.id) } };
    case "phases":
      return { to: "/projects/$projectId", params: { projectId: String(item.projectId) }, phaseId: item.id };
    case "projects":
      return { to: "/projects/$projectId", params: { projectId: String(item.id) } };
    case "members":
    case "tags":
      return { to: "chip" };
  }
}

/** The prefixes that limit a search to one kind of result: "@" members, "&" tags, "%" projects, "!" tasks. */
export const SEARCH_PREFIXES: Record<string, SearchKind> = { "@": "members", "&": "tags", "%": "projects", "!": "tasks" };

export interface ParsedSearch {
  /** What to search for, without the prefix. */
  term: string;
  /** The kind the prefix limits the search to, if there is one. */
  kind: SearchKind | null;
  /** The prefix itself ("" when there is none), so a pick can put it back. */
  prefix: string;
}

/** The task id the box names ("#116", or "!#116"), or null; other prefixes never search tasks by id. */
export function taskIdQueryOf(input: string): number | null {
  const { term, kind } = parseSearch(input);
  return kind === null || kind === "tasks" ? taskIdQuery(term) : null;
}

/** Splits a leading "@", "&", "%" or "!" off the input; it limits the results to that kind. */
export function parseSearch(input: string): ParsedSearch {
  const text = input.trimStart();
  const kind = SEARCH_PREFIXES[text.charAt(0)];
  if (kind === undefined) return { term: input.trim(), kind: null, prefix: "" };
  return { term: text.slice(1).trim(), kind, prefix: text.charAt(0) };
}

/** Ctrl+F, with no other modifier (on macOS this is the Control key, not Command). */
export function isSearchShortcut(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): boolean {
  return e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f";
}

/** "/" with no modifier: the search-everywhere hotkey (it opens the search on All). */
export function isSearchAllShortcut(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): boolean {
  return e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
}

/** A text field (or anything editable), where Ctrl+F and "/" keep their usual meaning. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}
