import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { as, createUser, setup, type TestContext } from "./helpers.js";

let ctx: TestContext;

beforeEach(async () => {
  ctx = await setup();
});
afterEach(async () => {
  await ctx.app.close();
});

const kanban = { tagIds: [3], completion: "open", memberIds: [1], priorities: ["high"] };

describe("saved view filters", () => {
  it("are kept per user and per view, and replaced on each save", async () => {
    const bob = await createUser(ctx, "bob@example.com");
    expect((await as(ctx, ctx.admin, { method: "PUT", url: "/api/me/filters/project:4", payload: kanban })).statusCode).toBe(200);
    await as(ctx, ctx.admin, { method: "PUT", url: "/api/me/filters/roadmap:1", payload: { tagIds: [2], memberIds: [], hideChains: true } });
    await as(ctx, ctx.admin, { method: "PUT", url: "/api/me/filters/board", payload: { ...kanban, completion: "all", hideChains: true } });
    await as(ctx, ctx.admin, { method: "PUT", url: "/api/me/filters/project:4", payload: { ...kanban, tagIds: [] } });

    const mine = (await as(ctx, ctx.admin, { method: "GET", url: "/api/me/filters" })).json();
    expect(mine).toEqual({
      "project:4": { ...kanban, tagIds: [] },
      "roadmap:1": { tagIds: [2], memberIds: [], hideChains: true },
      board: { ...kanban, completion: "all", hideChains: true },
    });
    expect((await as(ctx, bob.cookie, { method: "GET", url: "/api/me/filters" })).json()).toEqual({});
  });

  it("refuse an unknown view or a selection of the wrong shape", async () => {
    expect((await as(ctx, ctx.admin, { method: "PUT", url: "/api/me/filters/elsewhere", payload: kanban })).statusCode).toBe(400);
    expect((await as(ctx, ctx.admin, { method: "PUT", url: "/api/me/filters/roadmap:1", payload: kanban })).statusCode).toBe(400);
    expect((await as(ctx, ctx.admin, { method: "PUT", url: "/api/me/filters/backlog:1", payload: { ...kanban, completion: "maybe" } })).statusCode).toBe(400);
  });

  it("need a signed-in user", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/me/filters" })).statusCode).toBe(401);
  });
});
