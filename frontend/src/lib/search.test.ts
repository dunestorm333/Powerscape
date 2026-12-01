import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SearchResultsDTO } from "@powerscape/shared";
import { chipCompletion, chipIds, completionChip, debounce, setCompletion, takeCompletionKey, flattenGroups, groupResults, isChipGroup, lastChip, limitToScope, moveIndex, defaultScopeFor, scopeChips, scopeForShortcut, SEARCH_SCOPES, isEditableTarget, isSearchAllShortcut, isSearchShortcut, parseSearch, targetFor, taskIdQueryOf, toggleChip, type SearchChip } from "./search";

const results: SearchResultsDTO = {
  tasks: [
    { id: 1, title: "Write spec", status: "todo", priority: null, reminderAt: "2026-11-01T09:00", projectId: 7, projectName: "Alpha", phaseId: 3, phaseName: "Design", isPersonal: false, isBacklog: false, isTeamBoard: false },
    { id: 2, title: "Buy milk", status: "todo", priority: null, reminderAt: null, projectId: 99, projectName: "Personal", phaseId: 98, phaseName: "General", isPersonal: true, isBacklog: false, isTeamBoard: false },
    { id: 3, title: "Shared idea", status: "todo", priority: null, reminderAt: null, projectId: 50, projectName: "Backlog", phaseId: 51, phaseName: "Backlog", isPersonal: false, isBacklog: true, isTeamBoard: false },
  ],
  tags: [],
  projects: [{ id: 7, name: "Alpha", color: "#fff", status: "active" }],
  phases: [{ id: 3, name: "Design", projectId: 7, projectName: "Alpha" }],
  members: [{ id: 4, displayName: "Carol Chen" }],
};

describe("search helpers", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("debounces to the last call and can cancel", () => {
    const fn = vi.fn();
    const d = debounce(fn, 200);
    d("a");
    vi.advanceTimersByTime(100);
    d("ab");
    vi.advanceTimersByTime(199);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledExactlyOnceWith("ab");
    d("c");
    d.cancel();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("groups in order and drops empty groups", () => {
    expect(groupResults(results).map((g) => g.key)).toEqual(["tasks", "members", "projects", "phases"]);
    expect(groupResults(undefined)).toEqual([]);
  });

  it("flattens in display order", () => {
    expect(flattenGroups(groupResults(results)).map((i) => i.key)).toEqual(["tasks-1", "tasks-2", "tasks-3", "members-4", "projects-7", "phases-3"]);
  });

  it("moves the index with wrap-around", () => {
    expect(moveIndex(-1, 1, 3)).toBe(0);
    expect(moveIndex(-1, -1, 3)).toBe(2);
    expect(moveIndex(2, 1, 3)).toBe(0);
    expect(moveIndex(0, -1, 3)).toBe(2);
    expect(moveIndex(0, 1, 0)).toBe(-1);
  });

  it("maps results to targets", () => {
    const items = flattenGroups(groupResults({ ...results, tags: [{ id: 9, name: "x", color: "#000" }] }));
    const by = (g: string) => targetFor(items.find((i) => i.group === g)!);
    expect(targetFor(items.find((i) => i.key === "tasks-2")!)).toEqual({ to: "/board", search: { task: 2 } });
    expect(targetFor(items.find((i) => i.key === "tasks-3")!)).toEqual({ to: "/backlog", search: { task: 3 } });
    expect(by("tasks")).toEqual({ to: "/projects/$projectId/tasks/$taskId", params: { projectId: "7", taskId: "1" } });
    expect(by("phases")).toEqual({ to: "/projects/$projectId", params: { projectId: "7" }, phaseId: 3 });
    expect(by("projects")).toEqual({ to: "/projects/$projectId", params: { projectId: "7" } });
  });

  it("picks members and tags as filter chips, never as a view change", () => {
    const items = flattenGroups(groupResults({ ...results, tags: [{ id: 9, name: "x", color: "#000" }] }));
    expect(targetFor(items.find((i) => i.group === "tags")!)).toEqual({ to: "chip" });
    expect(targetFor(items.find((i) => i.group === "members")!)).toEqual({ to: "chip" });
    expect(isChipGroup("tags") && isChipGroup("members") && isChipGroup("projects") && isChipGroup("phases")).toBe(true);
    expect(isChipGroup("tasks")).toBe(false);
  });
});

describe("search scope", () => {
  it("lists All, Roadmap, My board and Backlog crumbs", () => {
    expect(SEARCH_SCOPES.map((s) => s.label)).toEqual(["All", "Roadmap", "My board", "Backlog", "Unscheduled"]);
  });

  it("starts in the current view", () => {
    expect(defaultScopeFor("/")).toBe("roadmap");
    expect(defaultScopeFor("/projects/3")).toBe("roadmap");
    expect(defaultScopeFor("/projects/3/tasks/9")).toBe("roadmap");
    expect(defaultScopeFor("/board")).toBe("board");
    expect(defaultScopeFor("/backlog")).toBe("backlog");
    expect(defaultScopeFor("/unscheduled")).toBe("team-board");
    expect(defaultScopeFor("/team")).toBe("all");
    expect(defaultScopeFor("/settings")).toBe("all");
  });

  it("jumps with Ctrl+0-4 and ignores other chords", () => {
    const e = (code: string, mods: object = { ctrlKey: true }) => ({ code, key: code.slice(-1), ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
    expect([0, 1, 2, 3, 4].map((n) => scopeForShortcut(e(`Digit${n}`)))).toEqual(["all", "roadmap", "board", "backlog", "team-board"]);
    expect(scopeForShortcut(e("Digit1", {}))).toBeNull();
    // Alt alone no longer jumps (Option+3 types "#" on a Mac UK keyboard), nor does Ctrl+Alt (AltGr on Windows).
    expect(scopeForShortcut(e("Digit3", { altKey: true, key: "#" }))).toBeNull();
    expect(scopeForShortcut(e("Digit1", { altKey: true, ctrlKey: true }))).toBeNull();
    expect(scopeForShortcut(e("Digit1", { metaKey: true, ctrlKey: true }))).toBeNull();
    expect(scopeForShortcut(e("Digit5"))).toBeNull();
  });

  it("limits the Unscheduled board scope to its tasks and opens them on /unscheduled", () => {
    const team = { id: 4, title: "Plan offsite", status: "todo" as const, priority: null, reminderAt: null, projectId: 60, projectName: "Unscheduled", phaseId: 61, phaseName: "General", isPersonal: false, isBacklog: false, isTeamBoard: true };
    const mixed: SearchResultsDTO = { ...results, tasks: [...results.tasks, team] };
    const only = limitToScope(mixed, "team-board");
    expect(only.tasks.map((t) => t.id)).toEqual([4]);
    expect(only.projects).toEqual([]);
    expect(limitToScope(mixed, "roadmap").tasks.map((t) => t.id)).toEqual([1]);
    const item = flattenGroups(groupResults(only))[0]!;
    expect(item.detail).toBe("Unscheduled");
    expect(targetFor(item)).toEqual({ to: "/unscheduled", search: { task: 4 } });
  });

  it("keeps only the active scope's results, so board results never reach the Roadmap or the reverse", () => {
    const mixed: SearchResultsDTO = { ...results, tags: [{ id: 9, name: "x", color: "#000" }] };
    const road = limitToScope(mixed, "roadmap");
    expect(road.tasks.map((t) => t.id)).toEqual([1]);
    expect(road.tasks.every((t) => !t.isPersonal && !t.isBacklog)).toBe(true);
    const backlog = limitToScope(mixed, "backlog");
    expect(backlog.tasks.map((t) => t.id)).toEqual([3]);
    expect(backlog.projects).toEqual([]);
    expect(limitToScope(mixed, "all")).toEqual(mixed);
    expect(road.projects).toEqual(mixed.projects);
    expect(road.phases).toEqual(mixed.phases);
    expect(road.tags).toEqual(mixed.tags);
    const board = limitToScope(mixed, "board");
    expect(board.tasks.map((t) => t.id)).toEqual([2]);
    expect(board.projects).toEqual([]);
    expect(board.phases).toEqual([]);
    expect(board.tags).toEqual(mixed.tags);
  });

  it("lists members as a result group that filters instead of navigating, and drops them on the board", () => {
    const group = groupResults(results).find((g) => g.key === "members");
    expect(group?.items.map((i) => i.label)).toEqual(["Carol Chen"]);
    expect(targetFor(group!.items[0]!)).toEqual({ to: "chip" });
    expect(limitToScope(results, "board").members).toEqual([]);
  });

  it("toggles chips, added last and removed individually", () => {
    const ann: SearchChip = { kind: "members", id: 4, label: "Ann" };
    const urgent: SearchChip = { kind: "tags", id: 9, label: "urgent", color: "#f00" };
    expect(toggleChip([], ann)).toEqual([ann]);
    expect(toggleChip([ann], ann)).toEqual([]);
    expect(toggleChip([ann], urgent)).toEqual([ann, urgent]);
    expect(toggleChip([ann, urgent], urgent)).toEqual([ann]);
    expect(chipIds([ann, urgent], "members")).toEqual([4]);
    expect(chipIds([ann, urgent], "tags")).toEqual([9]);
    expect(chipIds([ann, urgent], "projects")).toEqual([]);
  });

  it("undoes the most recently applied filter of the current scope", () => {
    const ann: SearchChip = { kind: "members", id: 4, label: "Ann" };
    const urgent: SearchChip = { kind: "tags", id: 9, label: "urgent" };
    const alpha: SearchChip = { kind: "projects", id: 7, label: "Alpha" };
    expect(lastChip([], "roadmap")).toBeNull();
    expect(lastChip([ann, urgent], "roadmap")).toEqual(urgent);
    expect(lastChip([urgent, ann], "roadmap")).toEqual(ann);
    // A chip the scope hides is not the last filter there either: the board undoes tags only.
    expect(lastChip([alpha, urgent, ann], "board")).toEqual(urgent);
    expect(lastChip([alpha], "board")).toBeNull();
    expect(lastChip([ann, urgent, alpha], "backlog")).toEqual(urgent);
  });

  it("hides the chips a scope has nothing to filter by, and brings them back", () => {
    const alpha: SearchChip = { kind: "projects", id: 7, label: "Alpha" };
    const design: SearchChip = { kind: "phases", id: 3, label: "Design" };
    const all: SearchChip[] = [{ kind: "members", id: 4, label: "Ann" }, { kind: "tags", id: 9, label: "urgent" }, alpha, design];
    expect(scopeChips(all, "roadmap")).toEqual(all);
    expect(scopeChips(all, "all")).toEqual(all);
    expect(scopeChips(all, "board").map((c) => c.kind)).toEqual(["tags"]);
    expect(scopeChips(all, "backlog").map((c) => c.kind)).toEqual(["members", "tags"]);
  });

  it("takes a leading , or . as the Open or Complete filter", () => {
    expect(takeCompletionKey(",")).toEqual({ completion: "open", rest: "" });
    expect(takeCompletionKey(".launch")).toEqual({ completion: "complete", rest: "launch" });
    expect(takeCompletionKey("  ,spec")).toEqual({ completion: "open", rest: "  spec" });
    // Right after a kind prefix too: "!." is complete tasks, "%," open projects.
    expect(takeCompletionKey("!.")).toEqual({ completion: "complete", rest: "!" });
    expect(takeCompletionKey("%,alpha")).toEqual({ completion: "open", rest: "%alpha" });
    expect(takeCompletionKey("v1.2")).toBeNull();
    expect(takeCompletionKey("a, b")).toBeNull();
    expect(takeCompletionKey("")).toBeNull();
  });

  it("keeps one completion chip, replaced by the other key and removed by its own", () => {
    const ann: SearchChip = { kind: "members", id: 4, label: "Ann" };
    const open = setCompletion([ann], "open");
    expect(open).toEqual([ann, completionChip("open")]);
    expect(chipCompletion(open)).toBe("open");
    const complete = setCompletion(open, "complete");
    expect(complete).toEqual([ann, completionChip("complete")]);
    expect(chipCompletion(complete)).toBe("complete");
    expect(setCompletion(complete, "complete")).toEqual([ann]);
    expect(chipCompletion([ann])).toBeNull();
    expect(completionChip("open").label).toBe("Open");
    expect(completionChip("complete").label).toBe("Complete");
    // It applies in every scope, and undo takes it off like any other chip.
    for (const scope of ["all", "roadmap", "board", "backlog", "team-board"] as const) {
      expect(scopeChips(complete, scope)).toContainEqual(completionChip("complete"));
      expect(lastChip(complete, scope)).toEqual(completionChip("complete"));
    }
  });

  it("splits a leading @ & % ! prefix off the query", () => {
    expect(parseSearch("@ann")).toEqual({ term: "ann", kind: "members", prefix: "@" });
    expect(parseSearch("  &urgent ")).toEqual({ term: "urgent", kind: "tags", prefix: "&" });
    expect(parseSearch("%alpha")).toEqual({ term: "alpha", kind: "projects", prefix: "%" });
    expect(parseSearch("!spec")).toEqual({ term: "spec", kind: "tasks", prefix: "!" });
    expect(parseSearch("@")).toEqual({ term: "", kind: "members", prefix: "@" });
    expect(parseSearch("plain @ann")).toEqual({ term: "plain @ann", kind: null, prefix: "" });
  });

  it("recognises Ctrl+F alone as the search shortcut", () => {
    const key = { key: "f", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false };
    expect(isSearchShortcut(key)).toBe(true);
    expect(isSearchShortcut({ ...key, key: "F" })).toBe(true);
    expect(isSearchShortcut({ ...key, ctrlKey: false })).toBe(false);
    expect(isSearchShortcut({ ...key, metaKey: true })).toBe(false);
    expect(isSearchShortcut({ ...key, shiftKey: true })).toBe(false);
    expect(isSearchShortcut({ ...key, key: "x" })).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });

  it("recognises / alone as the search-everywhere shortcut", () => {
    const key = { key: "/", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
    expect(isSearchAllShortcut(key)).toBe(true);
    expect(isSearchAllShortcut({ ...key, ctrlKey: true })).toBe(false);
    expect(isSearchAllShortcut({ ...key, metaKey: true })).toBe(false);
    expect(isSearchAllShortcut({ ...key, altKey: true })).toBe(false);
    expect(isSearchAllShortcut({ ...key, key: "?" })).toBe(false);
  });
});

describe("search by #id", () => {
  const idHit = { id: 5, title: "Five", status: "todo", priority: null, reminderAt: null, projectId: 1, projectName: "P", phaseId: 2, phaseName: "Ph", isPersonal: false, isBacklog: true, isTeamBoard: false, workspaceId: 3 } as const;
  const res = (): SearchResultsDTO => ({
    tasks: [{ ...idHit, title: "Five" }, { ...idHit, id: 6, title: "Six" }],
    tags: [],
    projects: [],
    phases: [],
    members: [],
    taskById: idHit,
  });

  it("reads #id, with spaces or after the tasks prefix, and nothing else", () => {
    expect(taskIdQueryOf("#116")).toBe(116);
    expect(taskIdQueryOf(" # 116 ")).toBe(116);
    expect(taskIdQueryOf("!#116")).toBe(116);
    for (const q of ["116", "#", "#0", "#12a", "@#116", "#99999999999"]) expect(taskIdQueryOf(q), q).toBeNull();
  });

  it("puts the id match first, once, with its workspace", () => {
    const items = flattenGroups(groupResults(res()));
    expect(items.map((i) => [i.id, i.idMatch ?? false])).toEqual([
      [5, true],
      [6, false],
    ]);
    expect(items[0]).toMatchObject({ label: "#5 Five", detail: "Backlog", workspaceId: 3 });
  });

  it("keeps the id match in every scope", () => {
    for (const { scope } of SEARCH_SCOPES) expect(limitToScope(res(), scope).taskById?.id, scope).toBe(5);
  });
});
