import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { as, createUser, PASSWORD, sessionCookie, setup, type TestContext } from "./helpers.js";

let ctx: TestContext;
beforeEach(async () => {
  ctx = await setup();
});
afterEach(async () => {
  await ctx.app.close();
});

describe("health", () => {
  it("reports ok", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/health" });
    expect(res.json()).toEqual({ status: "ok" });
  });
});

describe("config", () => {
  it("reports the environment publicly, so the UI can warn when it isn't production", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/config" });
    expect(res.json()).toEqual({ env: "development" });
  });
});

describe("bootstrap and invitations", () => {
  it("makes the bootstrap user a system admin", async () => {
    const res = await as(ctx, ctx.admin, { method: "GET", url: "/api/auth/me" });
    expect(res.json()).toMatchObject({ email: "admin@example.com", systemRole: "admin" });
  });

  it("defaults to the device theme and saves each user's own preference", async () => {
    const member = await createUser(ctx, "member@example.com");
    expect((await as(ctx, member.cookie, { method: "GET", url: "/api/auth/me" })).json()).toMatchObject({
      themePreference: "system",
    });
    const res = await as(ctx, member.cookie, { method: "PATCH", url: "/api/auth/me", payload: { themePreference: "light" } });
    expect(res.json()).toMatchObject({ themePreference: "light" });
    const admin = await as(ctx, ctx.admin, { method: "GET", url: "/api/auth/me" });
    expect(admin.json()).toMatchObject({ themePreference: "system" });
    const bad = await as(ctx, member.cookie, { method: "PATCH", url: "/api/auth/me", payload: { themePreference: "sepia" } });
    expect(bad.statusCode).toBe(400);
  });

  it("saves each user's own profile accent colour", async () => {
    const member = await createUser(ctx, "member@example.com");
    // Accounts start in the app's default indigo, the colour the avatar wore before the Profile page.
    expect((await as(ctx, member.cookie, { method: "GET", url: "/api/auth/me" })).json()).toMatchObject({
      accentColor: "#6366f1",
    });
    const res = await as(ctx, member.cookie, { method: "PATCH", url: "/api/auth/me", payload: { accentColor: "#f59e0b" } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ accentColor: "#f59e0b" });
    expect((await as(ctx, ctx.admin, { method: "GET", url: "/api/auth/me" })).json()).toMatchObject({ accentColor: "#6366f1" });
    const bad = await as(ctx, member.cookie, { method: "PATCH", url: "/api/auth/me", payload: { accentColor: "orange" } });
    expect(bad.statusCode).toBe(400);
  });

  it("does not create a bootstrap invitation once users exist", async () => {
    const { bootstrapAdminInvitation } = await import("../src/services/authService.js");
    expect(await bootstrapAdminInvitation(ctx.db, "other@example.com")).toBeNull();
  });

  it("only lets admins invite", async () => {
    const member = await createUser(ctx, "member@example.com");
    const res = await as(ctx, member.cookie, {
      method: "POST",
      url: "/api/invitations",
      payload: { email: "x@example.com" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("rejects used, unknown and common-password registrations", async () => {
    const invite = await as(ctx, ctx.admin, {
      method: "POST",
      url: "/api/invitations",
      payload: { email: "new@example.com" },
    });
    const token = (invite.json() as { inviteUrl: string }).inviteUrl.split("/invite/")[1];

    const lookup = await ctx.app.inject({ method: "GET", url: `/api/auth/invitations/${token}` });
    expect(lookup.json()).toEqual({ email: "new@example.com", systemRole: "member" });

    const common = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/local/register",
      payload: { token, displayName: "New", password: "password1234" },
    });
    expect(common.statusCode).toBe(400);

    const short = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/local/register",
      payload: { token, displayName: "New", password: "short" },
    });
    expect(short.statusCode).toBe(400);

    const ok = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/local/register",
      payload: { token, displayName: "New", password: PASSWORD },
    });
    expect(ok.statusCode).toBe(201);

    const reused = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/local/register",
      payload: { token, displayName: "Again", password: PASSWORD },
    });
    expect(reused.statusCode).toBe(404);
  });
});

describe("sessions", () => {
  it("logs in, rejects bad passwords without revealing whether the email exists", async () => {
    const good = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/local/login",
      payload: { email: "ADMIN@example.com", password: PASSWORD },
    });
    expect(good.statusCode).toBe(200);
    const cookieHeader = [good.headers["set-cookie"]].flat().join(";");
    expect(cookieHeader).toMatch(/HttpOnly/);
    expect(cookieHeader).toMatch(/SameSite=Lax/);

    const wrong = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/local/login",
      payload: { email: "admin@example.com", password: "wrong password!" },
    });
    const unknown = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/local/login",
      payload: { email: "nobody@example.com", password: "wrong password!" },
    });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json());
  });

  it("locks an account after repeated failures", async () => {
    for (let i = 0; i < 5; i++) {
      await ctx.app.inject({
        method: "POST",
        url: "/api/auth/local/login",
        payload: { email: "admin@example.com", password: "wrong password!" },
      });
    }
    const locked = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/local/login",
      payload: { email: "admin@example.com", password: PASSWORD },
    });
    expect(locked.statusCode).toBe(429);
  });

  it("revokes the session on logout", async () => {
    const login = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/local/login",
      payload: { email: "admin@example.com", password: PASSWORD },
    });
    const cookie = sessionCookie(login.headers["set-cookie"]);
    expect((await as(ctx, cookie, { method: "GET", url: "/api/auth/me" })).statusCode).toBe(200);
    await as(ctx, cookie, { method: "POST", url: "/api/auth/logout" });
    expect((await as(ctx, cookie, { method: "GET", url: "/api/auth/me" })).statusCode).toBe(401);
  });

  it("signs out deactivated users immediately", async () => {
    const member = await createUser(ctx, "member@example.com");
    await as(ctx, ctx.admin, { method: "PATCH", url: `/api/users/${member.id}`, payload: { isActive: false } });
    expect((await as(ctx, member.cookie, { method: "GET", url: "/api/auth/me" })).statusCode).toBe(401);
  });

  it("blocks cross-origin state-changing requests", async () => {
    const res = await as(ctx, ctx.admin, {
      method: "POST",
      url: "/api/projects",
      headers: { origin: "https://evil.example" },
      payload: { name: "x", startDate: "2026-01-05", predictedEndDate: "2026-01-09" },
    });
    expect(res.statusCode).toBe(403);
  });
});
