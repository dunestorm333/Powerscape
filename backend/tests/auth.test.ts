import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hashToken } from "../src/services/authService.js";
import { as, createUser, PASSWORD, sessionCookie, setup, waitForMails, type TestContext } from "./helpers.js";
import { memberOf } from "./helpers.js";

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
    expect(res.json()).toEqual({ env: "development", mailEnabled: true, branding: { appName: null, logoUrl: null, logoLightUrl: null } });
  });
});

describe("bootstrap and invitations", () => {
  it("makes the bootstrap user a system admin", async () => {
    const res = await as(ctx, ctx.admin, { method: "GET", url: "/api/auth/me" });
    expect(res.json()).toMatchObject({ email: "admin@example.com", systemRole: "global_admin" });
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

  it("saves each user's own opt-in to experimental features, off by default", async () => {
    const member = await createUser(ctx, "member@example.com");
    expect((await as(ctx, member.cookie, { method: "GET", url: "/api/auth/me" })).json()).toMatchObject({ experimentalFeatures: false });
    const res = await as(ctx, member.cookie, { method: "PATCH", url: "/api/auth/me", payload: { experimentalFeatures: true } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ experimentalFeatures: true });
    expect((await as(ctx, member.cookie, { method: "GET", url: "/api/auth/me" })).json()).toMatchObject({ experimentalFeatures: true });
    expect((await as(ctx, ctx.admin, { method: "GET", url: "/api/auth/me" })).json()).toMatchObject({ experimentalFeatures: false });
    const bad = await as(ctx, member.cookie, { method: "PATCH", url: "/api/auth/me", payload: { experimentalFeatures: "yes" } });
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
      payload: { email: "x@example.com", workspaces: await memberOf(ctx) },
    });
    expect(res.statusCode).toBe(403);
  });

  it("rejects used, unknown and common-password registrations", async () => {
    const invite = await as(ctx, ctx.admin, {
      method: "POST",
      url: "/api/invitations",
      payload: { email: "new@example.com", workspaces: await memberOf(ctx) },
    });
    const token = (invite.json() as { inviteUrl: string }).inviteUrl.split("/invite/")[1];

    const lookup = await ctx.app.inject({ method: "GET", url: `/api/auth/invitations/${token}` });
    expect(lookup.json()).toEqual({ email: "new@example.com", workspaces: [{ workspaceName: "Default", role: "member" }], projects: [] });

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

/** The newest reset link the app mailed, pulled out of the recording transport. */
function lastResetToken(): string {
  const mail = [...ctx.mail.sent].reverse().find((m) => m.text.includes("/reset/"));
  if (!mail) throw new Error("No reset mail was sent");
  return mail.text.match(/\/reset\/([A-Za-z0-9_-]+)/)![1]!;
}

/** Ask for a reset for `email` and wait for the (post-response) mail, so the link is readable. */
async function requestReset(email: string) {
  const before = ctx.mail.sent.length;
  const res = await ctx.app.inject({ method: "POST", url: "/api/auth/password-reset", payload: { email } });
  await waitForMails(ctx.mail, before + 1);
  return res;
}

describe("password reset by the user (forgot password)", () => {
  it("answers identically whether or not the address has an account, and mails only the real one", async () => {
    const known = await requestReset("admin@example.com");
    expect(known.statusCode).toBe(200);
    expect(ctx.mail.sent[0]!.subject).toContain("reset");
    expect(ctx.mail.sent[0]!.text).toContain("If you didn't ask");

    const unknown = await ctx.app.inject({ method: "POST", url: "/api/auth/password-reset", payload: { email: "nobody@example.com" } });
    expect(unknown.statusCode).toBe(200);
    expect(unknown.json()).toEqual(known.json());
    // …and nothing went out for the address that has no account.
    expect(ctx.mail.sent).toHaveLength(1);
  });

  it("skips accounts with no password without any visible difference", async () => {
    const member = await createUser(ctx, "sso@example.com");
    await ctx.db`UPDATE users SET password_hash = NULL WHERE id = ${member.id}`;
    const res = await ctx.app.inject({ method: "POST", url: "/api/auth/password-reset", payload: { email: "sso@example.com" } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ message: "If that address has an account, we've sent a link." });
    expect(ctx.mail.sent.filter((m) => m.to === "sso@example.com" && m.text.includes("/reset/"))).toHaveLength(0);
  });

  it("sends at most one mail per address every few minutes, with the same answer", async () => {
    await requestReset("admin@example.com");
    const again = await ctx.app.inject({ method: "POST", url: "/api/auth/password-reset", payload: { email: "admin@example.com" } });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ message: "If that address has an account, we've sent a link." });
    expect(ctx.mail.sent).toHaveLength(1); // silently skipped
    // The first link stays valid: nothing was superseded by the blocked ask.
    const done = await ctx.app.inject({ method: "POST", url: `/api/auth/password-reset/${lastResetToken()}`, payload: { password: "a brand new sentence" } });
    expect(done.statusCode).toBe(204);
  });

  it("resets through a valid link: the new password works and every session is gone", async () => {
    const member = await createUser(ctx, "forgetful@example.com");
    await requestReset("forgetful@example.com");

    const res = await ctx.app.inject({ method: "POST", url: `/api/auth/password-reset/${lastResetToken()}`, payload: { password: "a brand new sentence" } });
    expect(res.statusCode).toBe(204);

    // "signs them in nowhere": the old session died with the old password.
    expect((await as(ctx, member.cookie, { method: "GET", url: "/api/auth/me" })).statusCode).toBe(401);
    const fresh = await ctx.app.inject({ method: "POST", url: "/api/auth/local/login", payload: { email: "forgetful@example.com", password: "a brand new sentence" } });
    expect(fresh.statusCode).toBe(200);
    const old = await ctx.app.inject({ method: "POST", url: "/api/auth/local/login", payload: { email: "forgetful@example.com", password: PASSWORD } });
    expect(old.statusCode).toBe(401);
  });

  it("applies the registration password rules to the new password", async () => {
    await requestReset("admin@example.com");
    const token = lastResetToken();
    const short = await ctx.app.inject({ method: "POST", url: `/api/auth/password-reset/${token}`, payload: { password: "short" } });
    expect(short.statusCode).toBe(400);
    const common = await ctx.app.inject({ method: "POST", url: `/api/auth/password-reset/${token}`, payload: { password: "password1234" } });
    expect(common.statusCode).toBe(400);
    // The refused attempts did not spend the link.
    expect((await ctx.app.inject({ method: "POST", url: `/api/auth/password-reset/${token}`, payload: { password: "a brand new sentence" } })).statusCode).toBe(204);
  });

  it("refuses a used and an expired token", async () => {
    // Resetting a user kills their own sessions, so these flows use members, not the admin.
    await createUser(ctx, "paul@example.com");
    await requestReset("paul@example.com");
    const first = lastResetToken();

    // Single use: the second attempt with the same token fails.
    expect((await ctx.app.inject({ method: "POST", url: `/api/auth/password-reset/${first}`, payload: { password: "a brand new sentence" } })).statusCode).toBe(204);
    expect((await ctx.app.inject({ method: "POST", url: `/api/auth/password-reset/${first}`, payload: { password: "another new sentence" } })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "POST", url: `/api/auth/password-reset/${first}`, payload: { password: "short" } })).statusCode).toBe(400);

    // Expired: the same flow, with the clock wound past the row's expiry.
    const member = await createUser(ctx, "petra@example.com");
    await requestReset("petra@example.com");
    const expired = lastResetToken();
    await ctx.db`UPDATE password_resets SET expires_at = ${new Date(Date.now() - 1000).toISOString()} WHERE token_hash = ${hashToken(expired)} AND user_id = ${member.id}`;
    expect((await ctx.app.inject({ method: "POST", url: `/api/auth/password-reset/${expired}`, payload: { password: "a brand new sentence" } })).statusCode).toBe(404);
  });

  it("an admin reset invalidates the user's earlier link", async () => {
    const member = await createUser(ctx, "ada@example.com");
    await requestReset("ada@example.com");
    const first = lastResetToken();

    // The admin asks again inside the mail window: a new link is made (the mail waits its turn).
    const admin = await as(ctx, ctx.admin, { method: "POST", url: `/api/users/${member.id}/password-reset` });
    expect(admin.statusCode).toBe(200);
    const body = admin.json() as { emailSent: boolean; resetUrl: string };
    expect(body.emailSent).toBe(false); // within the per-address window
    expect(body.resetUrl).toContain("/reset/");
    const second = body.resetUrl.split("/reset/")[1]!;

    expect((await ctx.app.inject({ method: "POST", url: `/api/auth/password-reset/${first}`, payload: { password: "a brand new sentence" } })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "POST", url: `/api/auth/password-reset/${second}`, payload: { password: "a brand new sentence" } })).statusCode).toBe(204);
  });

  it("only admins may send a reset, and the unknown user is a 404", async () => {
    const member = await createUser(ctx, "nosy@example.com");
    const users = await as(ctx, ctx.admin, { method: "GET", url: "/api/users" });
    const memberId = (users.json() as { email: string; id: number }[]).find((u) => u.email === "nosy@example.com")!.id;
    const res = await as(ctx, member.cookie, { method: "POST", url: `/api/users/${memberId}/password-reset` });
    expect(res.statusCode).toBe(403);
    expect((await as(ctx, ctx.admin, { method: "POST", url: "/api/users/999999/password-reset" })).statusCode).toBe(404);
  });

  it("limits the reset request endpoint per IP, as login is", async () => {
    for (let i = 0; i < 10; i++) {
      const res = await ctx.app.inject({ method: "POST", url: "/api/auth/password-reset", payload: { email: `person${i}@example.com` } });
      expect(res.statusCode).toBe(200);
    }
    const blocked = await ctx.app.inject({ method: "POST", url: "/api/auth/password-reset", payload: { email: "late@example.com" } });
    expect(blocked.statusCode).toBe(429);
  });

  it("purges used and expired resets with the expired sessions", async () => {
    const { purgeExpiredSessions } = await import("../src/services/authService.js");
    await createUser(ctx, "ada@example.com");
    await requestReset("admin@example.com");
    await requestReset("ada@example.com");
    const before = await ctx.db<{ n: number }[]>`SELECT COUNT(*) AS n FROM password_resets`;
    expect(Number(before[0]!.n)).toBe(2);
    await ctx.db`UPDATE password_resets SET expires_at = ${new Date(Date.now() - 60_000).toISOString()} WHERE used_at IS NULL`;
    await purgeExpiredSessions(ctx.db);
    const after = await ctx.db<{ n: number }[]>`SELECT COUNT(*) AS n FROM password_resets`;
    expect(Number(after[0]!.n)).toBe(0);
  });
});

describe("changing one's own password (Profile page)", () => {
  it("changes it with the current one, keeping this session and killing the others", async () => {
    const first = await ctx.app.inject({ method: "POST", url: "/api/auth/local/login", payload: { email: "admin@example.com", password: PASSWORD } });
    const second = await ctx.app.inject({ method: "POST", url: "/api/auth/local/login", payload: { email: "admin@example.com", password: PASSWORD } });
    const cookieA = sessionCookie(first.headers["set-cookie"]);
    const cookieB = sessionCookie(second.headers["set-cookie"]);

    const res = await as(ctx, cookieA, {
      method: "POST",
      url: "/api/auth/me/password",
      payload: { currentPassword: PASSWORD, newPassword: "an entirely new sentence" },
    });
    expect(res.statusCode).toBe(204);

    // The device that asked stays signed in; every other session is gone.
    expect((await as(ctx, cookieA, { method: "GET", url: "/api/auth/me" })).statusCode).toBe(200);
    expect((await as(ctx, cookieB, { method: "GET", url: "/api/auth/me" })).statusCode).toBe(401);
    const old = await ctx.app.inject({ method: "POST", url: "/api/auth/local/login", payload: { email: "admin@example.com", password: PASSWORD } });
    expect(old.statusCode).toBe(401);
    const renewed = await ctx.app.inject({ method: "POST", url: "/api/auth/local/login", payload: { email: "admin@example.com", password: "an entirely new sentence" } });
    expect(renewed.statusCode).toBe(200);
  });

  it("refuses a wrong current password and counts it towards the login lockout", async () => {
    for (let i = 0; i < 5; i++) {
      const wrong = await as(ctx, ctx.admin, {
        method: "POST",
        url: "/api/auth/me/password",
        payload: { currentPassword: `not the password ${i}`, newPassword: "an entirely new sentence" },
      });
      expect(wrong.statusCode).toBe(400);
      expect(wrong.json()).toEqual({ error: "Current password is incorrect" });
    }
    // Locked: even the right current password now waits.
    const locked = await as(ctx, ctx.admin, {
      method: "POST",
      url: "/api/auth/me/password",
      payload: { currentPassword: PASSWORD, newPassword: "an entirely new sentence" },
    });
    expect(locked.statusCode).toBe(429);
    // …and signing in is locked too: one throttle, not a second door.
    const login = await ctx.app.inject({ method: "POST", url: "/api/auth/local/login", payload: { email: "admin@example.com", password: PASSWORD } });
    expect(login.statusCode).toBe(429);
  });

  it("applies the registration rules and requires a different password", async () => {
    const short = await as(ctx, ctx.admin, { method: "POST", url: "/api/auth/me/password", payload: { currentPassword: PASSWORD, newPassword: "short" } });
    expect(short.statusCode).toBe(400);
    const common = await as(ctx, ctx.admin, {
      method: "POST",
      url: "/api/auth/me/password",
      payload: { currentPassword: PASSWORD, newPassword: "password1234" },
    });
    expect(common.statusCode).toBe(400);
    const same = await as(ctx, ctx.admin, { method: "POST", url: "/api/auth/me/password", payload: { currentPassword: PASSWORD, newPassword: PASSWORD } });
    expect(same.statusCode).toBe(400);
    expect(same.json()).toEqual({ error: "The new password must be different from the current one" });
  });

  it("refuses accounts that sign in without a password", async () => {
    const member = await createUser(ctx, "sso2@example.com");
    await ctx.db`UPDATE users SET password_hash = NULL WHERE id = ${member.id}`;
    const res = await as(ctx, member.cookie, { method: "POST", url: "/api/auth/me/password", payload: { currentPassword: PASSWORD, newPassword: "an entirely new sentence" } });
    expect(res.statusCode).toBe(400);
    const me = await as(ctx, member.cookie, { method: "GET", url: "/api/auth/me" });
    expect((me.json() as { hasPassword: boolean }).hasPassword).toBe(false);
  });

  it("requires being signed in", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/api/auth/me/password", payload: { currentPassword: PASSWORD, newPassword: "an entirely new sentence" } });
    expect(res.statusCode).toBe(401);
  });
});
