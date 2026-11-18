import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EmailChangePendingDTO, MeDTO } from "@powerscape/shared";
import { hashToken } from "../src/services/authService.js";
import { as, createUser, PASSWORD, sessionCookie, setup, testApp, type TestContext } from "./helpers.js";
import { memberOf } from "./helpers.js";

/**
 * Changing one's own email address: a request mails a single-use link to the new address and
 * leaves the old one in place; the link swaps it once, only for its own user.
 */

let ctx: TestContext;
type U = { cookie: string; id: number };
let sam: U;

const me = async (cookie: string) => (await as(ctx, cookie, { method: "GET", url: "/api/auth/me" })).json() as MeDTO;
const request = (cookie: string, newEmail: string, currentPassword: string | null = PASSWORD) =>
  as(ctx, cookie, { method: "POST", url: "/api/auth/me/email", payload: { newEmail, ...(currentPassword === null ? {} : { currentPassword }) } });
const confirm = (cookie: string, token: string) =>
  as(ctx, cookie, { method: "POST", url: "/api/auth/me/email/confirm", payload: { token } });
const tokenFrom = (mail: { text: string }) => /confirm-email\/([\w-]+)/.exec(mail.text)![1]!;
const lastMail = () => ctx.mail.sent[ctx.mail.sent.length - 1]!;

beforeEach(async () => {
  ctx = await setup();
  sam = await createUser(ctx, "sam@example.com");
  ctx.mail.sent.length = 0;
});
afterEach(async () => {
  await ctx.app.close();
});

describe("requesting a change", () => {
  it("mails the new address, keeps the old one and shows the pending change", async () => {
    const res = await request(sam.cookie, "Sam.New@Example.com");
    expect(res.statusCode).toBe(201);
    expect((res.json() as EmailChangePendingDTO).newEmail).toBe("sam.new@example.com");
    expect(ctx.mail.sent).toHaveLength(1);
    expect(lastMail().to).toBe("sam.new@example.com");
    expect(lastMail().text).toContain("http://localhost:8080/confirm-email/");
    const user = await me(sam.cookie);
    expect(user.email).toBe("sam@example.com");
    expect(user.pendingEmailChange?.newEmail).toBe("sam.new@example.com");
    // Only the hash is stored.
    const token = tokenFrom(lastMail());
    const [row] = await ctx.db<{ token_hash: string }[]>`SELECT token_hash FROM email_changes`;
    expect(row!.token_hash).toBe(hashToken(token));
    expect(row!.token_hash).not.toContain(token);
  });

  it("refuses a wrong or missing password", async () => {
    expect((await request(sam.cookie, "new@example.com", "wrong password here")).statusCode).toBe(400);
    expect((await request(sam.cookie, "new@example.com", null)).statusCode).toBe(400);
    expect(ctx.mail.sent).toHaveLength(0);
    expect((await me(sam.cookie)).pendingEmailChange).toBeNull();
  });

  it("does not ask an account without a password for one", async () => {
    await ctx.db`UPDATE users SET password_hash = NULL WHERE id = ${sam.id}`;
    expect((await request(sam.cookie, "new@example.com", null)).statusCode).toBe(201);
  });

  it("refuses an invalid address and the current address (any case)", async () => {
    expect((await request(sam.cookie, "nope")).statusCode).toBe(400);
    expect((await request(sam.cookie, "SAM@example.com")).statusCode).toBe(400);
  });

  it("refuses an address another user or a pending invitation has, in any case", async () => {
    const dup = await request(sam.cookie, "ADMIN@example.com");
    expect(dup.statusCode).toBe(409);
    expect((dup.json() as { code: string }).code).toBe("email_in_use");
    await as(ctx, ctx.admin, { method: "POST", url: "/api/invitations", payload: { email: "invited@example.com", workspaces: await memberOf(ctx) } });
    expect((await request(sam.cookie, "Invited@Example.com")).statusCode).toBe(409);
    expect(await ctx.db`SELECT 1 FROM email_changes`).toHaveLength(0);
  });

  it("needs a signed-in user and is refused while mail is off", async () => {
    expect((await ctx.app.inject({ method: "POST", url: "/api/auth/me/email", payload: { newEmail: "a@b.co" } })).statusCode).toBe(401);
    const plain = await testApp(ctx.db, { mail: null });
    const res = await plain.app.inject({
      method: "POST",
      url: "/api/auth/me/email",
      headers: { cookie: sam.cookie },
      payload: { newEmail: "new@example.com", currentPassword: PASSWORD },
    });
    expect(res.statusCode).toBe(400);
    expect(await ctx.db`SELECT 1 FROM email_changes`).toHaveLength(0);
    await plain.app.close();
  });

  it("withdraws the request when the mail does not leave", async () => {
    ctx.mail.failNext = true;
    expect((await request(sam.cookie, "new@example.com")).statusCode).toBe(502);
    expect((await me(sam.cookie)).pendingEmailChange).toBeNull();
  });
});

describe("confirming", () => {
  it("swaps the address once, ends the other sessions, notifies the old address and logs it", async () => {
    await request(sam.cookie, "new@example.com");
    const token = tokenFrom(lastMail());
    ctx.mail.sent.length = 0;
    // A second session of Sam's, which must end.
    const second = await ctx.app.inject({ method: "POST", url: "/api/auth/local/login", payload: { email: "sam@example.com", password: PASSWORD } });
    const other = sessionCookie(second.headers["set-cookie"]);
    expect((await me(other)).id).toBe(sam.id);

    const res = await confirm(sam.cookie, token);
    expect(res.statusCode).toBe(200);
    expect((res.json() as MeDTO).email).toBe("new@example.com");
    expect((res.json() as MeDTO).pendingEmailChange).toBeNull();
    expect((await as(ctx, other, { method: "GET", url: "/api/auth/me" })).statusCode).toBe(401);
    expect((await me(sam.cookie)).email).toBe("new@example.com");

    for (let i = 0; i < 100 && ctx.mail.sent.length < 1; i++) await new Promise((r) => setTimeout(r, 5));
    expect(ctx.mail.sent).toHaveLength(1);
    expect(ctx.mail.sent[0]!.to).toBe("sam@example.com");
    expect(ctx.mail.sent[0]!.text).toContain("new@example.com");

    const [audit] = await ctx.db<{ user_id: number; action: string; entity_id: number }[]>`
      SELECT user_id, action, entity_id FROM audit_log WHERE action = 'email_changed'`;
    expect(audit).toMatchObject({ user_id: sam.id, entity_id: sam.id });

    // Single use.
    expect((await confirm(sam.cookie, token)).statusCode).toBe(400);
    // The new address works for signing in; the old one no longer does.
    const login = (email: string) => ctx.app.inject({ method: "POST", url: "/api/auth/local/login", payload: { email, password: PASSWORD } });
    expect((await login("new@example.com")).statusCode).toBe(200);
    expect((await login("sam@example.com")).statusCode).toBe(401);
  });

  it("works only for the user it was sent for, and then stays usable by them", async () => {
    await request(sam.cookie, "new@example.com");
    const token = tokenFrom(lastMail());
    const res = await confirm(ctx.admin, token);
    expect(res.statusCode).toBe(403);
    expect((await me(sam.cookie)).email).toBe("sam@example.com");
    expect((await confirm(sam.cookie, token)).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: "POST", url: "/api/auth/me/email/confirm", payload: { token } })).statusCode).toBe(401);
  });

  it("rejects an unknown token", async () => {
    expect((await confirm(sam.cookie, "nonsense")).statusCode).toBe(400);
  });

  it("rejects an expired token", async () => {
    await request(sam.cookie, "new@example.com");
    const token = tokenFrom(lastMail());
    await ctx.db`UPDATE email_changes SET expires_at = now() - interval '1 minute'`;
    const res = await confirm(sam.cookie, token);
    expect(res.statusCode).toBe(400);
    expect((res.json() as { code: string }).code).toBe("invalid_link");
    expect((await me(sam.cookie)).email).toBe("sam@example.com");
    expect((await me(sam.cookie)).pendingEmailChange).toBeNull();
  });

  it("expires after 24 hours", async () => {
    await request(sam.cookie, "new@example.com");
    const [row] = await ctx.db<{ hours: number }[]>`SELECT EXTRACT(EPOCH FROM (expires_at - created_at)) / 3600 AS hours FROM email_changes`;
    expect(Math.round(Number(row!.hours))).toBe(24);
  });

  it("rejects a cancelled token", async () => {
    await request(sam.cookie, "new@example.com");
    const token = tokenFrom(lastMail());
    expect((await as(ctx, sam.cookie, { method: "DELETE", url: "/api/auth/me/email" })).statusCode).toBe(204);
    expect((await me(sam.cookie)).pendingEmailChange).toBeNull();
    expect((await confirm(sam.cookie, token)).statusCode).toBe(400);
    expect((await me(sam.cookie)).email).toBe("sam@example.com");
  });

  it("rejects a superseded token: a new request replaces the earlier one", async () => {
    await request(sam.cookie, "first@example.com");
    const first = tokenFrom(lastMail());
    await request(sam.cookie, "second@example.com");
    const second = tokenFrom(lastMail());
    expect(await ctx.db`SELECT 1 FROM email_changes`).toHaveLength(1);
    expect((await confirm(sam.cookie, first)).statusCode).toBe(400);
    expect((await confirm(sam.cookie, second)).statusCode).toBe(200);
    expect((await me(sam.cookie)).email).toBe("second@example.com");
  });

  it("resend replaces the link and mails the same pending address again", async () => {
    await request(sam.cookie, "new@example.com");
    const first = tokenFrom(lastMail());
    const res = await as(ctx, sam.cookie, { method: "POST", url: "/api/auth/me/email/resend" });
    expect(res.statusCode).toBe(200);
    expect(ctx.mail.sent).toHaveLength(2);
    expect(lastMail().to).toBe("new@example.com");
    expect((await confirm(sam.cookie, first)).statusCode).toBe(400);
    expect((await confirm(sam.cookie, tokenFrom(lastMail()))).statusCode).toBe(200);
    expect((await as(ctx, sam.cookie, { method: "POST", url: "/api/auth/me/email/resend" })).statusCode).toBe(404);
  });

  it("refuses again on confirmation when the address was taken meanwhile, changing nothing", async () => {
    await request(sam.cookie, "new@example.com");
    const token = tokenFrom(lastMail());
    await as(ctx, ctx.admin, { method: "POST", url: "/api/invitations", payload: { email: "New@Example.com", workspaces: await memberOf(ctx) } });
    const res = await confirm(sam.cookie, token);
    expect(res.statusCode).toBe(409);
    expect((await me(sam.cookie)).email).toBe("sam@example.com");

    await ctx.db`DELETE FROM invitations`;
    await ctx.db`UPDATE users SET email = 'NEW@example.com' WHERE id <> ${sam.id} AND email = 'admin@example.com'`;
    expect((await confirm(sam.cookie, token)).statusCode).toBe(409);
    expect((await me(sam.cookie)).email).toBe("sam@example.com");
  });
});
