import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PhaseListDTO, TaskDTO } from "@powerscape/shared";
import { changedKinds, routeChanges, type PendingChange } from "../src/services/notificationStream.js";
import { as, createApiKey, createProject, createUser, setup, toolOk, type TestContext } from "./helpers.js";

/*
 * Who hears a change: MCP writes and app writes announce on the change channel with the tab they
 * came from, and routing leaves out only that tab. So the key's user sees an assistant's change in
 * every open tab, and other members see it too. The channel delivery itself needs a real Postgres
 * and is covered in notifications.test.ts; here the announcements are recorded as they are made.
 */

/** Every announcement, parsed from the payload that goes out on the channel. */
const announced: PendingChange[] = [];
vi.mock("../src/services/changeStream.js", async (original) => {
  const real = await original<typeof import("../src/services/changeStream.js")>();
  return {
    ...real,
    announceChange: (db: Parameters<typeof real.announceChange>[0], kind: Parameters<typeof real.announceChange>[1], actor: number, audience: Parameters<typeof real.announceChange>[3] = null) => {
      const [k, a, aud, origin] = JSON.parse(real.changePayload(kind, actor, audience)) as [string, number, string | null, string | null];
      announced.push({ kind: k, actor: a, audience: aud, origin });
      return real.announceChange(db, kind, actor, audience);
    },
  };
});

type U = { cookie: string; id: number; key: string };
let ctx: TestContext;
let alex: U;
let sam: U;
let outsider: U;
let pid: number;
let general: number;

const TAB = "tab-aaaaaaaa";
const OTHER_TAB = "tab-bbbbbbbb";

async function user(email: string): Promise<U> {
  const u = await createUser(ctx, email);
  return { ...u, key: await createApiKey(ctx, u.cookie) };
}

/** Routes what was announced since `from` the way the stream does, for one tab of one user. */
async function heardBy(userId: number, clientId: string | null, from = 0): Promise<string[]> {
  const changes = announced.slice(from);
  const members = new Map<number, Set<number>>();
  for (const row of await ctx.db<{ workspace_id: number; user_id: number }[]>`SELECT workspace_id, user_id FROM workspace_members`) {
    members.set(row.workspace_id, (members.get(row.workspace_id) ?? new Set<number>()).add(row.user_id));
  }
  const admins = new Set((await ctx.db<{ id: number }[]>`SELECT id FROM users WHERE system_role = 'global_admin'`).map((r) => r.id));
  return changedKinds(routeChanges(changes, [userId], members, admins).get(userId) ?? [], clientId);
}

beforeEach(async () => {
  ctx = await setup();
  alex = await user("alex@example.com");
  sam = await user("sam@example.com");
  outsider = await user("out@example.com");
  pid = await createProject(ctx, alex.cookie, "Alpha", "2030-01-07", "2030-03-29");
  for (const u of [sam]) {
    const res = await as(ctx, alex.cookie, { method: "POST", url: `/api/projects/${pid}/members`, payload: { userId: u.id, role: "editor" } });
    expect(res.statusCode).toBe(200);
  }
  general = ((await as(ctx, alex.cookie, { method: "GET", url: `/api/projects/${pid}/phases` })).json() as PhaseListDTO).phases[0]!.id;
  announced.length = 0;
});
afterEach(async () => {
  await ctx.app.close();
});

describe("changes made through MCP", () => {
  it("come from no tab, so every tab of the key's user and of other members hears them", async () => {
    const created = await toolOk<{ task: TaskDTO }>(ctx, alex.key, "create_task", { projectId: pid, phaseId: general, title: "From Claude" });
    const task = created.task;
    expect(announced.length).toBeGreaterThan(0);
    expect(announced.every((c) => c.origin === null && c.actor === alex.id)).toBe(true);
    expect(await heardBy(alex.id, TAB)).toContain("task");
    expect(await heardBy(sam.id, TAB)).toContain("task");

    // Each kind of write the tools make reaches the actor's own tab.
    const writes: [string, Record<string, unknown>, string][] = [
      ["update_task", { taskId: task.id, title: "Renamed" }, "task"],
      ["set_task_tags", { taskId: task.id, tags: [{ name: "bug" }] }, "task_tags"],
      ["add_task_comment", { taskId: task.id, body: "Done from Claude" }, "comment"],
      ["update_phase", { phaseId: general, name: "Build" }, "phase"],
      ["update_project", { projectId: pid, description: "Notes" }, "project"],
      ["set_task_subscriber", { taskId: task.id, userId: sam.id, role: "notify" }, "task_subscriber"],
      ["archive_task", { taskId: task.id }, "task"],
      ["archive_task", { taskId: task.id, restore: true }, "task"],
    ];
    for (const [tool, args, kind] of writes) {
      const from = announced.length;
      await toolOk(ctx, alex.key, tool, args);
      expect(await heardBy(alex.id, TAB, from), tool).toContain(kind);
      expect(await heardBy(sam.id, TAB, from), tool).toContain(kind);
    }
  });

  it("don't reach users outside the project's workspace", async () => {
    const workspace = await ctx.db<{ id: number }[]>`INSERT INTO workspaces (name) VALUES ('Elsewhere') RETURNING id`;
    await ctx.db`DELETE FROM workspace_members WHERE user_id = ${outsider.id}`;
    await ctx.db`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${workspace[0]!.id}, ${outsider.id}, 'member')`;
    await toolOk(ctx, alex.key, "create_task", { projectId: pid, phaseId: general, title: "Private" });
    expect(await heardBy(outsider.id, TAB)).toEqual([]);
  });
});

describe("changes made in the app", () => {
  it("skip only the tab that made them: the actor's other tabs and other members hear them", async () => {
    const res = await as(ctx, alex.cookie, {
      method: "POST",
      url: `/api/projects/${pid}/tasks`,
      payload: { phaseId: general, title: "From the board" },
      headers: { "x-powerscape-client": TAB },
    });
    expect(res.statusCode).toBe(201);
    expect(announced.length).toBeGreaterThan(0);
    expect(announced.every((c) => c.origin === TAB)).toBe(true);
    expect(await heardBy(alex.id, TAB)).toEqual([]);
    expect(await heardBy(alex.id, OTHER_TAB)).toContain("task");
    expect(await heardBy(alex.id, null)).toContain("task");
    expect(await heardBy(sam.id, OTHER_TAB)).toContain("task");
  });

  it("ignore a malformed tab id, so nobody is skipped", async () => {
    await as(ctx, alex.cookie, {
      method: "POST",
      url: `/api/projects/${pid}/tasks`,
      payload: { phaseId: general, title: "Odd header" },
      headers: { "x-powerscape-client": "x" },
    });
    expect(announced.every((c) => c.origin === null)).toBe(true);
  });
});
