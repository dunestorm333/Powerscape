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

export const SEARCH_SCOPES: { scope: SearchScope; label: string }[] = [
  { scope: "roadmap", label: "Roadmap" },
  { scope: "board", label: "My board" },
];

/** The scope a search starts in: My board on the personal board, the Roadmap everywhere else. */
export function scopeForPath(pathname: string): SearchScope {
  return pathname === "/board" || pathname.startsWith("/board/") ? "board" : "roadmap";
}

/**
 * Drops anything outside `scope`. The server already limits results; this keeps a stale or
 * cached response for the other scope from ever showing (the personal board is private).
 */
export function limitToScope(r: SearchResultsDTO, scope: SearchScope): SearchResultsDTO {
  if (scope === "board") return { tasks: r.tasks.filter((t) => t.isPersonal), tags: r.tags, projects: [], phases: [], members: [] };
  // The shared backlog belongs to the Roadmap scope (it is not private to anyone).
  return { ...r, tasks: r.tasks.filter((t) => !t.isPersonal) };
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
        detail: t.isBacklog ? "Backlog" : t.isPersonal ? "My board" : `${t.projectName} / ${t.phaseName}`,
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
      return scope === "board" ? { to: "/board", search: { tag: item.id } } : { to: "roadmap-tag", tagId: item.id };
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

/** Ctrl+X, with no other modifier (on macOS this is the Control key, not Command). */
export function isSearchShortcut(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): boolean {
  return e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "x";
}

/** A text field (or anything editable), where Ctrl+X keeps its usual meaning. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}
