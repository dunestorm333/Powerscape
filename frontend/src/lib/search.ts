import type { SearchKind, SearchResultsDTO, SearchScope } from "@powerscape/shared";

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
  /** A task in the shared backlog (opens on /backlog). */
  isBacklog?: boolean;
  color?: string;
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

/** Where a result opens. Mapped to router calls by the HUD. */
export type SearchTarget =
  | { to: "/projects/$projectId/tasks/$taskId"; params: { projectId: string; taskId: string } }
  | { to: "/projects/$projectId"; params: { projectId: string }; phaseId?: number }
  | { to: "/board"; search?: { tag: number } | { task: number } }
  | { to: "/backlog"; search?: { tag: number } | { task: number } }
  /** A tag opened from the Roadmap scope: filters the roadmap, or the open project's focus view. */
  | { to: "roadmap-tag"; tagId: number }
  /** A member picked in the search panel: narrows the task results to their tasks. */
  | { to: "member-filter"; memberId: number };

/** The scopes in Tab order. `key` is the digit that jumps straight to one with Alt (Alt+0 is All). */
export const SEARCH_SCOPES: { scope: SearchScope; label: string; key: string }[] = [
  { scope: "all", label: "All", key: "0" },
  { scope: "roadmap", label: "Roadmap", key: "1" },
  { scope: "board", label: "My board", key: "2" },
  { scope: "backlog", label: "Shared Backlog", key: "3" },
];

/**
 * A search opened with Ctrl+F starts in the current view — My board and Shared Backlog on their pages,
 * the Roadmap on it and on a project's pages, All elsewhere. `/` starts on All instead (the HUD
 * overrides after focus).
 */
export function defaultScopeFor(pathname: string): SearchScope {
  if (pathname === "/board" || pathname.startsWith("/board/")) return "board";
  if (pathname === "/backlog" || pathname.startsWith("/backlog/")) return "backlog";
  if (pathname === "/" || pathname.startsWith("/projects")) return "roadmap";
  return "all";
}

/** The scope after Tab (delta 1) or Shift+Tab (-1); wraps around. */
export function cycleScope(current: SearchScope, delta: 1 | -1): SearchScope {
  const i = SEARCH_SCOPES.findIndex((s) => s.scope === current);
  return SEARCH_SCOPES[(i + delta + SEARCH_SCOPES.length) % SEARCH_SCOPES.length]!.scope;
}

/** The scope Alt+digit selects, or null for any other key. Uses `code` so Option+digit on macOS still matches. */
export function scopeForShortcut(e: Pick<KeyboardEvent, "code" | "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): SearchScope | null {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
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
  if (scope === "board") return { tasks: r.tasks.filter((t) => t.isPersonal), tags: r.tags, projects: [], phases: [], members: [] };
  return { ...r, tasks: r.tasks.filter((t) => !t.isPersonal && !t.isBacklog) };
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

/** Groups in display order; empty groups are dropped. */
export function groupResults(r: SearchResultsDTO | undefined): SearchGroup[] {
  if (!r) return [];
  const groups: SearchGroup[] = [
    {
      key: "tasks",
      label: SEARCH_GROUP_LABEL.tasks,
      items: r.tasks.map((t) => ({
        key: `tasks-${t.id}`,
        group: "tasks",
        id: t.id,
        label: t.title,
        detail: t.isBacklog ? "Shared Backlog" : t.isPersonal ? "My board" : `${t.projectName} / ${t.phaseName}`,
        projectId: t.projectId,
        isPersonal: t.isPersonal,
        isBacklog: t.isBacklog,
      })),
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
      items: r.projects.map((p) => ({ key: `projects-${p.id}`, group: "projects", id: p.id, label: p.name, detail: p.status, color: p.colorTag, projectId: p.id })),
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

export function targetFor(item: SearchItem, scope: SearchScope = "roadmap"): SearchTarget {
  switch (item.group) {
    case "tasks":
      if (item.isBacklog) return { to: "/backlog", search: { task: item.id } };
      if (item.isPersonal) return { to: "/board", search: { task: item.id } };
      return { to: "/projects/$projectId/tasks/$taskId", params: { projectId: String(item.projectId), taskId: String(item.id) } };
    case "phases":
      return { to: "/projects/$projectId", params: { projectId: String(item.projectId) }, phaseId: item.id };
    case "projects":
      return { to: "/projects/$projectId", params: { projectId: String(item.id) } };
    case "members":
      return { to: "member-filter", memberId: item.id };
    case "tags":
      if (scope === "board") return { to: "/board", search: { tag: item.id } };
      if (scope === "backlog") return { to: "/backlog", search: { tag: item.id } };
      return { to: "roadmap-tag", tagId: item.id };
  }
}

/** The members after toggling `id` in the filter: added when absent, removed when present. */
export function toggleMember(ids: readonly number[], id: number): number[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

/** The prefixes that limit a search to one kind of result: "@" members, "#" tags, "%" projects, "!" tasks. */
export const SEARCH_PREFIXES: Record<string, SearchKind> = { "@": "members", "#": "tags", "%": "projects", "!": "tasks" };

export interface ParsedSearch {
  /** What to search for, without the prefix. */
  term: string;
  /** The kind the prefix limits the search to, if there is one. */
  kind: SearchKind | null;
  /** The prefix itself ("" when there is none), so a pick can put it back. */
  prefix: string;
}

/** Splits a leading "@", "#", "%" or "!" off the input; it limits the results to that kind. */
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
