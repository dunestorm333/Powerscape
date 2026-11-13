import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIVITY_DEFAULTS, activityPrefsFor, useUiStore } from "./uiStore";

describe("toast holds", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useUiStore.setState({ toasts: [] });
  });
  afterEach(() => vi.useRealTimers());

  it("a toast held by focus and hover times out once the holds are released (region moved)", () => {
    const { toast, pauseToast, releaseToastHolds } = useUiStore.getState();
    toast({ message: "Saved" });
    const id = useUiStore.getState().toasts[0]!.id;
    pauseToast(id, "focus");
    pauseToast(id, "hover");
    vi.advanceTimersByTime(60_000);
    expect(useUiStore.getState().toasts).toHaveLength(1);

    releaseToastHolds();
    vi.advanceTimersByTime(4000);
    expect(useUiStore.getState().toasts).toHaveLength(0);
  });

  it("releasing holds doesn't change an unheld toast's time", () => {
    const { toast, releaseToastHolds } = useUiStore.getState();
    toast({ message: "Saved", action: { label: "Undo", onClick: () => {} } });
    vi.advanceTimersByTime(3000);
    releaseToastHolds();
    vi.advanceTimersByTime(4999);
    expect(useUiStore.getState().toasts).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(useUiStore.getState().toasts).toHaveLength(0);
  });
});

describe("expanded roadmap rows", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("toggles rows and keeps them per user in this browser", () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v) });
    useUiStore.setState({ expandedFor: null, expandedProjects: new Set() });
    const s = () => useUiStore.getState();

    s().loadExpanded(1);
    s().toggleExpanded(5);
    s().toggleExpanded(6);
    s().toggleExpanded(5);
    expect([...s().expandedProjects]).toEqual([6]);

    s().loadExpanded(2);
    expect(s().expandedProjects.size).toBe(0);
    s().loadExpanded(1);
    expect([...s().expandedProjects]).toEqual([6]);
  });

  it("expands or collapses every row at once and remembers it", () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v) });
    useUiStore.setState({ expandedFor: null, expandedProjects: new Set() });
    const s = () => useUiStore.getState();

    s().loadExpanded(1);
    s().setExpandedProjects([5, 6, 7]);
    expect([...s().expandedProjects]).toEqual([5, 6, 7]);
    s().setExpandedProjects([]);
    expect(s().expandedProjects.size).toBe(0);
    s().setExpandedProjects([5]);
    useUiStore.setState({ expandedFor: null, expandedProjects: new Set() });
    s().loadExpanded(1);
    expect([...s().expandedProjects]).toEqual([5]);
  });
});

describe("roadmap move lock", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is off by default, toggles, and is remembered per user", () => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v) });
    useUiStore.setState({ moveLockFor: null, moveLocked: false });
    const s = () => useUiStore.getState();

    s().loadMoveLock(1);
    expect(s().moveLocked).toBe(false);
    s().toggleMoveLock();
    expect(s().moveLocked).toBe(true);
    s().loadMoveLock(2);
    expect(s().moveLocked).toBe(false);
    s().loadMoveLock(1);
    expect(s().moveLocked).toBe(true);
  });

  it("still toggles when storage is unavailable", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    useUiStore.setState({ moveLockFor: null, moveLocked: false });
    useUiStore.getState().loadMoveLock(1);
    expect(() => useUiStore.getState().toggleMoveLock()).not.toThrow();
    expect(useUiStore.getState().moveLocked).toBe(true);
  });
});

describe("activity sections", () => {
  it("are collapsed on the task sheet and open on Details by default", () => {
    useUiStore.setState({ activityPrefs: { ...ACTIVITY_DEFAULTS, userId: null } });
    const prefs = activityPrefsFor(useUiStore.getState(), 1);
    expect(prefs.taskOpen).toBe(false);
    expect(prefs.projectOpen).toBe(true);
    expect(prefs.includeTasks).toBe(false);
  });

  it("remember a toggle for the session, for every task, per user", () => {
    useUiStore.setState({ activityPrefs: { ...ACTIVITY_DEFAULTS, userId: null } });
    const s = () => useUiStore.getState();
    s().setActivityPrefs(1, { taskOpen: true });
    s().setActivityPrefs(1, { projectOpen: false, includeTasks: true });
    expect(activityPrefsFor(s(), 1)).toMatchObject({ taskOpen: true, projectOpen: false, includeTasks: true });
    // Another user signing in on this tab starts from the defaults.
    expect(activityPrefsFor(s(), 2)).toEqual(ACTIVITY_DEFAULTS);
    s().setActivityPrefs(2, { taskOpen: true });
    expect(activityPrefsFor(s(), 2)).toMatchObject({ ...ACTIVITY_DEFAULTS, taskOpen: true });
  });
});
