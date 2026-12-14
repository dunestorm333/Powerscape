import { describe, expect, it } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import { applyChangeKinds, catchUpLive } from "./useLiveSync";

/*
 * What a `changed` event refetches. The stream merges kinds server-side, so these tests cover
 * the mapping: each kind refreshes the views it can move (and the activity feeds, which every
 * audited change writes), an unrecognised kind refreshes everything.
 */

/** A QueryClient that only records the query keys it is asked to invalidate. */
function recorder(): { qc: QueryClient; keys: string[] } {
  const keys: string[] = [];
  const qc = {
    invalidateQueries: ({ queryKey }: { queryKey: readonly unknown[] }) => {
      keys.push(queryKey.join("/"));
      return Promise.resolve();
    },
  } as unknown as QueryClient;
  return { qc, keys };
}

describe("applyChangeKinds", () => {
  it("refreshes nothing when no kind arrived", () => {
    const { qc, keys } = recorder();
    applyChangeKinds(qc, []);
    expect(keys).toEqual([]);
  });

  it("refreshes the board views and the activity feed for a task change", () => {
    const { qc, keys } = recorder();
    applyChangeKinds(qc, ["task"]);
    expect(keys).toContain("tasks");
    expect(keys).toContain("phases");
    expect(keys).toContain("projects");
    expect(keys).toContain("backlog");
    expect(keys).toContain("personal-tasks");
    expect(keys).toContain("archive");
    expect(keys).toContain("dashboard");
    expect(keys).toContain("activity");
    // A board change doesn't touch the settings-side lists.
    expect(keys).not.toContain("users");
    expect(keys).not.toContain("comments");
    expect(keys).not.toContain("workspace-settings");
  });

  it("adds the lists each extra kind can move", () => {
    const { qc, keys } = recorder();
    applyChangeKinds(qc, ["comment", "tag"]);
    expect(keys).toContain("comments");
    expect(keys).toContain("tags");

    const team = recorder();
    applyChangeKinds(team.qc, ["team"]);
    expect(team.keys).toContain("users");
    expect(team.keys).toContain("invitations");
    expect(team.keys).toContain("tasks");

    const subs = recorder();
    applyChangeKinds(subs.qc, ["subscriber"]);
    expect(subs.keys).toContain("subscribers");
    expect(subs.keys).toContain("taskSubscribers");
  });

  it("refreshes every view for a workspace setting or a kind it doesn't know", () => {
    for (const kind of ["workspace", "quantum_flux_from_a_newer_server"]) {
      const { qc, keys } = recorder();
      applyChangeKinds(qc, [kind]);
      expect(keys).toContain("workspace-settings");
      expect(keys).toContain("users");
      expect(keys).toContain("comments");
      expect(keys).toContain("tags");
      expect(keys).toContain("tasks");
    }
  });

  it("never invalidates the same family twice for one merged event", () => {
    const { qc, keys } = recorder();
    applyChangeKinds(qc, ["task", "phase", "project", "comment"]);
    expect(keys.filter((k) => k === "tasks")).toHaveLength(1);
    expect(keys.filter((k) => k === "activity")).toHaveLength(1);
  });
});

describe("catchUpLive", () => {
  it("refreshes every live view after a reconnect", () => {
    const { qc, keys } = recorder();
    catchUpLive(qc);
    expect(keys).toContain("workspace-settings");
    expect(keys).toContain("users");
    expect(keys).toContain("invitations");
    expect(keys).toContain("comments");
    expect(keys).toContain("tasks");
    expect(keys).toContain("activity");
  });
});

describe("project tag kinds", () => {
  it("refreshes the project tag list and the project views for a project_tag change", () => {
    const { qc, keys } = recorder();
    applyChangeKinds(qc, ["project_tag"]);
    expect(keys).toContain("project-tags");
    expect(keys).toContain("projects");
    expect(keys).not.toContain("tags");
  });

  it("refreshes the project views for a project_tags change", () => {
    const { qc, keys } = recorder();
    applyChangeKinds(qc, ["project_tags"]);
    expect(keys).toContain("projects");
    expect(keys).toContain("activity");
    expect(keys).not.toContain("tags");
  });
});
