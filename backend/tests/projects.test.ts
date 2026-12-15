import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MoveResultDTO, ProjectDTO, ProjectListDTO } from "@powerscape/shared";
import { as, createProject, createOutsider, createUser, setup, type TestContext } from "./helpers.js";

let ctx: TestContext;
beforeEach(async () => {
  ctx = await setup();
});
afterEach(async () => {
  await ctx.app.close();
});

async function getProject(cookie: string, id: number): Promise<ProjectDTO> {
  return ((await as(ctx, cookie, { method: "GET", url: `/api/projects/${id}` })).json() as { project: ProjectDTO }).project;
}

async function link(cookie: string, predecessorId: number, successorId: number, extra: Record<string, unknown> = {}) {
  return as(ctx, cookie, {
    method: "POST",
    url: `/api/projects/${successorId}/dependencies`,
    payload: { predecessorId, ...extra },
  });
}

describe("project CRUD and access", () => {
  it("validates input", async () => {
    const res = await as(ctx, ctx.admin, {
      method: "POST",
      url: "/api/projects",
      payload: { name: "Backwards", startDate: "2026-01-09", predictedEndDate: "2026-01-05" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("makes the owner a project admin, lets the rest of the workspace read, and hides projects from everyone else", async () => {
    const alice = await createUser(ctx, "alice@example.com");
    const bob = await createUser(ctx, "bob@example.com");
    const carol = await createOutsider(ctx, "carol@example.com");
    const id = await createProject(ctx, alice.cookie, "Alpha", "2026-01-05", "2026-01-09");

    expect((await getProject(alice.cookie, id)).myRole).toBe("admin");
    // Bob is in the workspace but not on the project: he reads it.
    expect((await getProject(bob.cookie, id)).myRole).toBe("viewer");
    const bobList = (await as(ctx, bob.cookie, { method: "GET", url: "/api/projects" })).json() as ProjectListDTO;
    expect(bobList.projects).toMatchObject([{ id, myRole: "viewer" }]);
    // Carol is in another workspace: she sees nothing of it.
    expect((await as(ctx, carol.cookie, { method: "GET", url: `/api/projects/${id}` })).statusCode).toBe(404);
    const carolList = (await as(ctx, carol.cookie, { method: "GET", url: "/api/projects" })).json() as ProjectListDTO;
    expect(carolList.projects).toHaveLength(0);
    // System admins see everything.
    expect((await getProject(ctx.admin, id)).myRole).toBe("admin");
  });

  it("enforces viewer / editor / admin roles", async () => {
    const alice = await createUser(ctx, "alice@example.com");
    const bob = await createUser(ctx, "bob@example.com");
    const id = await createProject(ctx, alice.cookie, "Alpha", "2026-01-05", "2026-01-09");

    await as(ctx, alice.cookie, { method: "POST", url: `/api/projects/${id}/members`, payload: { userId: bob.id, role: "viewer" } });
    const viewerEdit = await as(ctx, bob.cookie, { method: "PATCH", url: `/api/projects/${id}`, payload: { name: "Nope" } });
    expect(viewerEdit.statusCode).toBe(403);

    await as(ctx, alice.cookie, { method: "POST", url: `/api/projects/${id}/members`, payload: { userId: bob.id, role: "editor" } });
    const editorEdit = await as(ctx, bob.cookie, { method: "PATCH", url: `/api/projects/${id}`, payload: { name: "Renamed" } });
    expect(editorEdit.json()).toMatchObject({ name: "Renamed", myRole: "editor" });

    const editorArchive = await as(ctx, bob.cookie, { method: "DELETE", url: `/api/projects/${id}` });
    expect(editorArchive.statusCode).toBe(403);
    const ownerRemoval = await as(ctx, bob.cookie, { method: "DELETE", url: `/api/projects/${id}/members/${alice.id}` });
    expect(ownerRemoval.statusCode).toBe(403);
  });

  it("records the days a project is started and completed, and clears them when it is moved back", async () => {
    const alice = await createUser(ctx, "alice@example.com");
    const id = await createProject(ctx, alice.cookie, "Alpha", "2099-01-05", "2099-03-09");
    const patch = async (payload: Record<string, unknown>) =>
      (await as(ctx, alice.cookie, { method: "PATCH", url: `/api/projects/${id}`, payload })).json() as ProjectDTO;
    const today = new Date().toISOString().slice(0, 10);

    expect(await getProject(alice.cookie, id)).toMatchObject({ status: "planning", actualStartDate: null, actualEndDate: null });
    expect(await patch({ status: "active" })).toMatchObject({ actualStartDate: today, actualEndDate: null });
    expect(await patch({ status: "completed" })).toMatchObject({ actualStartDate: today, actualEndDate: today });
    // Reopening clears the finish; going back to planning clears the start.
    expect(await patch({ status: "active" })).toMatchObject({ actualStartDate: today, actualEndDate: null });
    expect(await patch({ status: "planning" })).toMatchObject({ actualStartDate: null, actualEndDate: null });
    // An explicit date wins over today.
    expect(await patch({ status: "active", actualStartDate: "2098-12-20" })).toMatchObject({ actualStartDate: "2098-12-20" });
  });

  it("counts a project created as active as started that day", async () => {
    const res = await as(ctx, ctx.admin, {
      method: "POST",
      url: "/api/projects",
      payload: { name: "Running", status: "active", startDate: "2099-01-05", predictedEndDate: "2099-01-09" },
    });
    expect(res.json()).toMatchObject({ actualStartDate: new Date().toISOString().slice(0, 10) });
  });

  it("transfers ownership and refuses to remove the owner", async () => {
    const alice = await createUser(ctx, "alice@example.com");
    const bob = await createUser(ctx, "bob@example.com");
    const id = await createProject(ctx, alice.cookie, "Alpha", "2026-01-05", "2026-01-09");
    await as(ctx, alice.cookie, { method: "PATCH", url: `/api/projects/${id}`, payload: { ownerId: bob.id } });
    expect((await getProject(bob.cookie, id)).ownerId).toBe(bob.id);
    const res = await as(ctx, alice.cookie, { method: "DELETE", url: `/api/projects/${id}/members/${bob.id}` });
    expect(res.statusCode).toBe(409);
  });

  it("has exactly one owner: the primary owner, who stays an admin; transferring moves the flag", async () => {
    const alice = await createUser(ctx, "alice@example.com");
    const bob = await createUser(ctx, "bob@example.com");
    const id = await createProject(ctx, alice.cookie, "Alpha", "2026-01-05", "2026-01-09");
    const members = async () =>
      (await as(ctx, alice.cookie, { method: "GET", url: `/api/projects/${id}/members` })).json() as { userId: number; isOwner: boolean }[];
    const add = (payload: Record<string, unknown>) =>
      as(ctx, alice.cookie, { method: "POST", url: `/api/projects/${id}/members`, payload });

    await add({ userId: bob.id, role: "admin" });
    expect((await members()).map((m) => [m.userId, m.isOwner])).toEqual([[alice.id, true], [bob.id, false]]);

    // There is no way to flag a second owner, or to demote the owner below admin.
    expect((await add({ userId: bob.id, role: "admin", isOwner: true })).statusCode).toBe(400);
    expect((await add({ userId: alice.id, role: "editor" })).statusCode).toBe(409);

    // Transferring ownership moves the single flag.
    await as(ctx, alice.cookie, { method: "PATCH", url: `/api/projects/${id}`, payload: { ownerId: bob.id } });
    expect((await members()).map((m) => [m.userId, m.isOwner])).toEqual([[alice.id, false], [bob.id, true]]);
  });

  it("archives instead of deleting and hides archived projects by default", async () => {
    const id = await createProject(ctx, ctx.admin, "Alpha", "2026-01-05", "2026-01-09");
    await as(ctx, ctx.admin, { method: "DELETE", url: `/api/projects/${id}` });
    const list = (await as(ctx, ctx.admin, { method: "GET", url: "/api/projects" })).json() as ProjectListDTO;
    expect(list.projects).toHaveLength(0);
    const all = (await as(ctx, ctx.admin, { method: "GET", url: "/api/projects?includeArchived=1" })).json() as ProjectListDTO;
    expect(all.projects[0]?.status).toBe("archived");
  });

  it("won't deactivate a user who still owns projects", async () => {
    const alice = await createUser(ctx, "alice@example.com");
    await createProject(ctx, alice.cookie, "Alpha", "2026-01-05", "2026-01-09");
    const res = await as(ctx, ctx.admin, { method: "PATCH", url: `/api/users/${alice.id}`, payload: { isActive: false } });
    expect(res.statusCode).toBe(409);
  });
});

describe("dependencies and auto-shift", () => {
  it("rejects cycles and self links", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2026-01-05", "2026-01-09");
    const b = await createProject(ctx, ctx.admin, "B", "2026-01-12", "2026-01-16");
    expect((await link(ctx.admin, a, b)).statusCode).toBe(201);
    expect((await link(ctx.admin, b, a)).statusCode).toBe(400);
    expect((await link(ctx.admin, a, a)).statusCode).toBe(400);
    expect((await link(ctx.admin, a, b)).statusCode).toBe(409);
  });

  it("shifts a successor when a new link is already violated", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2026-01-05", "2026-01-09");
    const b = await createProject(ctx, ctx.admin, "B", "2026-01-07", "2026-01-08");
    const res = await link(ctx.admin, a, b);
    expect(res.json()).toMatchObject({ changes: [{ projectId: b, newStart: "2026-01-12", newEnd: "2026-01-13" }] });
  });

  it("requires editor rights on both ends of a link", async () => {
    const alice = await createUser(ctx, "alice@example.com");
    const a = await createProject(ctx, ctx.admin, "A", "2026-01-05", "2026-01-09");
    const b = await createProject(ctx, alice.cookie, "B", "2026-01-12", "2026-01-16");
    // Alice can read A, as a member of its workspace, but not edit it.
    expect((await link(alice.cookie, a, b)).statusCode).toBe(403);
  });

  it("lets a project lead on to several projects and wait on several", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2026-01-05", "2026-01-09");
    const b = await createProject(ctx, ctx.admin, "B", "2026-01-05", "2026-01-16");
    const c = await createProject(ctx, ctx.admin, "C", "2026-01-12", "2026-01-13");
    const d = await createProject(ctx, ctx.admin, "D", "2026-01-12", "2026-01-13");
    // Fan out: A leads on to C and D.
    expect((await link(ctx.admin, a, c)).statusCode).toBe(201);
    expect((await link(ctx.admin, a, d)).statusCode).toBe(201);
    // Fan in: C also waits on B, which ends later, so C moves to start after B.
    const fanIn = await link(ctx.admin, b, c);
    expect(fanIn.statusCode).toBe(201);
    expect(fanIn.json()).toMatchObject({ changes: [{ projectId: c, newStart: "2026-01-19", newEnd: "2026-01-20" }] });
    expect((await link(ctx.admin, a, c)).statusCode).toBe(409);
    expect((await link(ctx.admin, c, a)).statusCode).toBe(400);
  });

  it("previews without writing, then moves a chain in one transaction", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2026-01-05", "2026-01-09");
    const b = await createProject(ctx, ctx.admin, "B", "2026-01-12", "2026-01-16");
    const c = await createProject(ctx, ctx.admin, "C", "2026-01-19", "2026-01-23");
    await link(ctx.admin, a, b);
    await link(ctx.admin, b, c);

    const move = { startDate: "2026-01-12", predictedEndDate: "2026-01-16" };
    const preview = (
      await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${a}/move/preview`, payload: move })
    ).json() as MoveResultDTO;
    expect(preview.changes.map((c) => c.projectId)).toEqual([a, b, c]);
    expect((await getProject(ctx.admin, a)).startDate).toBe("2026-01-05");

    const applied = (
      await as(ctx, ctx.admin, { method: "POST", url: `/api/projects/${a}/move`, payload: move })
    ).json() as MoveResultDTO;
    expect(applied.batchId).toBeTruthy();
    expect((await getProject(ctx.admin, c)).startDate).toBe("2026-01-26");
  });

  it("refuses to chain a project with pinned dates, at either end", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2026-01-05", "2026-01-09");
    const b = await createProject(ctx, ctx.admin, "B", "2026-01-12", "2026-01-16", { isPinned: true });
    const forward = await link(ctx.admin, a, b);
    expect(forward.statusCode).toBe(409);
    expect(forward.json()).toMatchObject({ error: expect.stringContaining("pinned") });
    const backward = await link(ctx.admin, b, a);
    expect(backward.statusCode).toBe(409);
    expect(backward.json()).toMatchObject({ error: expect.stringContaining("pinned") });
    const dependencies = async (id: number) =>
      ((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${id}` })).json() as { dependencies: unknown[] }).dependencies;
    expect(await dependencies(a)).toHaveLength(0);
    expect(await dependencies(b)).toHaveLength(0);
  });

  it("refuses moves that would push a pinned project and writes nothing", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2026-01-05", "2026-01-09");
    const b = await createProject(ctx, ctx.admin, "B", "2026-01-12", "2026-01-16");
    await link(ctx.admin, a, b);
    // The link predates the pin; pinning it keeps the existing chain but freezes its dates.
    await as(ctx, ctx.admin, { method: "PATCH", url: `/api/projects/${b}`, payload: { isPinned: true } });
    const res = await as(ctx, ctx.admin, {
      method: "POST",
      url: `/api/projects/${a}/move`,
      payload: { startDate: "2026-01-12", predictedEndDate: "2026-01-16" },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ details: { conflicts: [{ projectId: b, requiredStart: "2026-01-19" }] } });
    expect((await getProject(ctx.admin, a)).startDate).toBe("2026-01-05");
  });

  it("undoes a move with all its shifts, and redoes it by undoing the undo", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2026-01-05", "2026-01-09");
    const b = await createProject(ctx, ctx.admin, "B", "2026-01-12", "2026-01-16");
    await link(ctx.admin, a, b);
    const moved = (
      await as(ctx, ctx.admin, {
        method: "POST",
        url: `/api/projects/${a}/move`,
        payload: { startDate: "2026-01-12", predictedEndDate: "2026-01-16" },
      })
    ).json() as MoveResultDTO;

    const undo = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${moved.batchId}/undo` });
    expect(undo.statusCode).toBe(200);
    expect((await getProject(ctx.admin, a)).startDate).toBe("2026-01-05");
    expect((await getProject(ctx.admin, b)).startDate).toBe("2026-01-12");

    const again = await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${moved.batchId}/undo` });
    expect(again.statusCode).toBe(409);

    const redo = await as(ctx, ctx.admin, {
      method: "POST",
      url: `/api/audit/batches/${(undo.json() as { batchId: string }).batchId}/undo`,
    });
    expect(redo.statusCode).toBe(200);
    expect((await getProject(ctx.admin, b)).startDate).toBe("2026-01-19");
  });

  it("undoes adding a link, including the shift it caused", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2026-01-05", "2026-01-09");
    const b = await createProject(ctx, ctx.admin, "B", "2026-01-07", "2026-01-08");
    const { batchId } = (await link(ctx.admin, a, b)).json() as { batchId: string };
    await as(ctx, ctx.admin, { method: "POST", url: `/api/audit/batches/${batchId}/undo` });
    const detail = (await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${b}` })).json() as {
      project: ProjectDTO;
      dependencies: unknown[];
    };
    expect(detail.project.startDate).toBe("2026-01-07");
    expect(detail.dependencies).toHaveLength(0);
  });

  it("only lets the author or an admin undo", async () => {
    const alice = await createUser(ctx, "alice@example.com");
    const bob = await createUser(ctx, "bob@example.com");
    const a = await createProject(ctx, alice.cookie, "A", "2026-01-05", "2026-01-09");
    await as(ctx, alice.cookie, { method: "POST", url: `/api/projects/${a}/members`, payload: { userId: bob.id, role: "editor" } });
    const moved = (
      await as(ctx, alice.cookie, {
        method: "POST",
        url: `/api/projects/${a}/move`,
        payload: { startDate: "2026-01-12", predictedEndDate: "2026-01-16" },
      })
    ).json() as MoveResultDTO;
    const res = await as(ctx, bob.cookie, { method: "POST", url: `/api/audit/batches/${moved.batchId}/undo` });
    expect(res.statusCode).toBe(403);
  });

  describe("undo and redo re-check project access", () => {
    const undoUrl = (batch: string) => `/api/audit/batches/${batch}/undo`;
    const post = (cookie: string, url: string, payload?: object) =>
      as(ctx, cookie, { method: "POST", url, ...(payload ? { payload } : {}) });
    /** Alice owns A and B; bob is an editor on both. */
    async function team(tag = "") {
      const alice = await createUser(ctx, `alice${tag}@example.com`);
      const bob = await createUser(ctx, `bob${tag}@example.com`);
      const a = await createProject(ctx, alice.cookie, "A", "2026-01-05", "2026-01-09");
      const b = await createProject(ctx, alice.cookie, "B", "2026-02-02", "2026-02-06");
      for (const id of [a, b]) await post(alice.cookie, `/api/projects/${id}/members`, { userId: bob.id, role: "editor" });
      const demote = () => post(alice.cookie, `/api/projects/${b}/members`, { userId: bob.id, role: "viewer" });
      const remove = () => as(ctx, alice.cookie, { method: "DELETE", url: `/api/projects/${b}/members/${bob.id}` });
      return { alice, bob, a, b, demote, remove };
    }

    it("refuses to undo or redo a project move once the author can't reschedule it or is removed", async () => {
      for (const how of ["demote", "remove"] as const) {
        const { alice, bob, a, b, remove } = await team(how);
        const promote = () => post(alice.cookie, `/api/projects/${b}/members`, { userId: bob.id, role: "admin" });
        // An editor can no longer reschedule, so losing admin is enough.
        const demote = () => post(alice.cookie, `/api/projects/${b}/members`, { userId: bob.id, role: "editor" });
        const lose = how === "demote" ? demote : remove;
        await promote();
        const moved = (await post(bob.cookie, `/api/projects/${b}/move`, { startDate: "2026-02-09", predictedEndDate: "2026-02-13" })).json() as MoveResultDTO;
        // Removed from the project, Bob can still read it as a member of its workspace.
        const stuck = 403;
        // Undo path.
        await lose();
        expect((await post(bob.cookie, undoUrl(moved.batchId!))).statusCode).toBe(stuck);
        expect((await getProject(alice.cookie, b)).startDate).toBe("2026-02-09");
        // Redo path: restore access, undo, lose access again.
        await promote();
        const undone = await post(bob.cookie, undoUrl(moved.batchId!));
        expect(undone.statusCode).toBe(200);
        await lose();
        expect((await post(bob.cookie, undoUrl((undone.json() as { batchId: string }).batchId))).statusCode).toBe(stuck);
        expect((await getProject(alice.cookie, b)).startDate).toBe("2026-02-02");
        expect(a).toBeGreaterThan(0);
      }
    });

    it("refuses to undo or redo a link added or removed by someone who lost access to one end", async () => {
      for (const how of ["demote", "remove"] as const) {
        const { alice, bob, a, b, demote, remove } = await team(how);
        const lose = how === "demote" ? demote : remove;
        // Removed from the project, Bob can still read it as a member of its workspace.
        const stuck = 403;
        const links = async () =>
          ((await as(ctx, alice.cookie, { method: "GET", url: `/api/projects/${b}` })).json() as { dependencies: { id: number }[] }).dependencies;
        // Added: undo refused, link stays.
        const added = (await link(bob.cookie, a, b)).json() as { batchId: string };
        await lose();
        expect((await post(bob.cookie, undoUrl(added.batchId))).statusCode).toBe(stuck);
        expect(await links()).toHaveLength(1);
        // Removed: undo refused, link stays gone.
        await post(alice.cookie, `/api/projects/${b}/members`, { userId: bob.id, role: "editor" });
        const depId = (await links())[0]!.id;
        const removed = (await as(ctx, bob.cookie, { method: "DELETE", url: `/api/projects/${b}/dependencies/${depId}` })).json() as { batchId: string };
        await lose();
        expect((await post(bob.cookie, undoUrl(removed.batchId))).statusCode).toBe(stuck);
        expect(await links()).toHaveLength(0);
        // Redo of an undo made while still an editor is refused too.
        await post(alice.cookie, `/api/projects/${b}/members`, { userId: bob.id, role: "editor" });
        const restored = await post(bob.cookie, undoUrl(removed.batchId));
        expect(restored.statusCode).toBe(200);
        await lose();
        expect((await post(bob.cookie, undoUrl((restored.json() as { batchId: string }).batchId))).statusCode).toBe(stuck);
        expect(await links()).toHaveLength(1);
      }
    });

    it("still lets a system admin undo a project move made by a project admin", async () => {
      const { alice, bob, b } = await team();
      await post(alice.cookie, `/api/projects/${b}/members`, { userId: bob.id, role: "admin" });
      const moved = (await post(bob.cookie, `/api/projects/${b}/move`, { startDate: "2026-02-09", predictedEndDate: "2026-02-13" })).json() as MoveResultDTO;
      expect((await post(ctx.admin, undoUrl(moved.batchId!))).statusCode).toBe(200);
      expect((await getProject(ctx.admin, b)).startDate).toBe("2026-02-02");
    });
  });
});

describe("waiting on predecessors", () => {
  const patch = (id: number, payload: Record<string, unknown>) => as(ctx, ctx.admin, { method: "PATCH", url: `/api/projects/${id}`, payload });

  it("won't start a project until the projects it depends on are completed", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2099-01-05", "2099-01-09");
    const b = await createProject(ctx, ctx.admin, "B", "2099-01-12", "2099-01-16");
    await link(ctx.admin, a, b);
    for (const status of ["active", "completed"]) {
      const res = await patch(b, { status });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ error: expect.stringContaining('waits on "A", which isn\'t completed') });
    }
    await patch(a, { status: "active" });
    expect((await patch(b, { status: "active" })).statusCode).toBe(409);
    expect((await patch(a, { status: "completed", actualEndDate: "2099-01-09" })).statusCode).toBe(200);
    expect((await patch(b, { status: "active" })).statusCode).toBe(200);
  });

  it("names the unfinished links, and starts the project once told to break them", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2099-01-05", "2099-01-09");
    const done = await createProject(ctx, ctx.admin, "Done", "2099-01-05", "2099-01-09");
    const b = await createProject(ctx, ctx.admin, "B", "2099-01-12", "2099-01-16");
    await link(ctx.admin, a, b);
    await link(ctx.admin, done, b);
    await patch(done, { status: "completed", actualEndDate: "2099-01-09" });
    const refused = await patch(b, { status: "active" });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ code: "CHAIN_BLOCKS_START", details: { links: [{ projectId: a, name: "A", direction: "waitsOn" }] } });

    const res = await patch(b, { status: "active", breakChains: true });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "active" });
    // Only the link to the unfinished project went; the completed one still holds.
    const deps = (await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${b}` })).json().dependencies as { sourceProjectId: number }[];
    expect(deps.map((d) => d.sourceProjectId)).toEqual([done]);
  });

  it("won't start a project while one waiting on it is under way before it ends, until the chain is broken", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2099-01-05", "2099-01-16");
    const b = await createProject(ctx, ctx.admin, "B", "2099-01-19", "2099-01-23");
    await link(ctx.admin, a, b);
    // Started out of order: B's link to A broken, B started, then relinked as it was.
    const { dependencies } = (await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${b}` })).json() as { dependencies: { id: number }[] };
    await ctx.db`DELETE FROM dependencies WHERE id = ${dependencies[0]!.id}`;
    await patch(b, { status: "active" });
    await ctx.db`UPDATE projects SET start_date = '2099-01-12', predicted_end_date = '2099-01-16' WHERE id = ${b}`;
    await ctx.db`INSERT INTO dependencies (source_project_id, target_project_id, dependency_type, lag_days) VALUES (${a}, ${b}, 'FS', 0)`;

    const refused = await patch(a, { status: "active" });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ code: "CHAIN_BLOCKS_START", details: { links: [{ projectId: b, direction: "waitedOnBy" }] } });
    expect(await getProject(ctx.admin, a)).toMatchObject({ status: "planning" });

    expect((await patch(a, { status: "active", breakChains: true })).statusCode).toBe(200);
    expect((await as(ctx, ctx.admin, { method: "GET", url: `/api/projects/${a}` })).json().dependencies).toEqual([]);
  });

  it("pushes back a project not yet started that begins before the one it waits on ends, when that starts", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2099-01-05", "2099-01-16");
    const b = await createProject(ctx, ctx.admin, "B", "2099-01-19", "2099-01-23");
    await link(ctx.admin, a, b);
    await ctx.db`UPDATE projects SET start_date = '2099-01-12', predicted_end_date = '2099-01-16' WHERE id = ${b}`;
    expect((await patch(a, { status: "active" })).statusCode).toBe(200);
    expect(await getProject(ctx.admin, b)).toMatchObject({ startDate: "2099-01-19", predictedEndDate: "2099-01-23" });
  });

  it("moves the chain up when a project finishes early, and back when it is reopened", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2099-01-05", "2099-01-16");
    const b = await createProject(ctx, ctx.admin, "B", "2099-01-19", "2099-01-23");
    const c = await createProject(ctx, ctx.admin, "C", "2099-01-26", "2099-01-30");
    await link(ctx.admin, a, b);
    await link(ctx.admin, b, c);
    await patch(a, { status: "completed", actualEndDate: "2099-01-09" });
    expect(await getProject(ctx.admin, b)).toMatchObject({ startDate: "2099-01-12", predictedEndDate: "2099-01-16" });
    expect(await getProject(ctx.admin, c)).toMatchObject({ startDate: "2099-01-19", predictedEndDate: "2099-01-23" });

    // Reopened, A runs to its planned end again and pushes the chain back after it.
    await patch(a, { status: "active" });
    expect(await getProject(ctx.admin, b)).toMatchObject({ startDate: "2099-01-19", predictedEndDate: "2099-01-23" });
    expect(await getProject(ctx.admin, c)).toMatchObject({ startDate: "2099-01-26", predictedEndDate: "2099-01-30" });
  });

  it("pushes the chain back when a project finishes late", async () => {
    const a = await createProject(ctx, ctx.admin, "A", "2099-01-05", "2099-01-09");
    const b = await createProject(ctx, ctx.admin, "B", "2099-01-12", "2099-01-16");
    await link(ctx.admin, a, b);
    await patch(a, { status: "completed", actualEndDate: "2099-01-13" });
    expect(await getProject(ctx.admin, b)).toMatchObject({ startDate: "2099-01-14", predictedEndDate: "2099-01-20" });
  });
});
