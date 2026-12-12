import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { as, bootstrap, PASSWORD, sessionCookie, setup, testApp, type TestContext } from "./helpers.js";
import { memberOf } from "./helpers.js";

/**
 * Mail delivery: the recording transport stands in for the SMTP relay, so these tests
 * see exactly what the app would have sent — and what happens when it sends nothing at all.
 */
let ctx: TestContext;
beforeEach(async () => {
  ctx = await setup();
});
afterEach(async () => {
  await ctx.app.close();
});

async function createInvitationViaApi(email = "new@example.com") {
  const res = await as(ctx, ctx.admin, { method: "POST", url: "/api/invitations", payload: { email, workspaces: await memberOf(ctx) } });
  expect(res.statusCode).toBe(201);
  return res;
}

describe("emailed invitations", () => {
  it("mails the link once the invitation is stored", async () => {
    const res = await createInvitationViaApi("invited@example.com");
    const body = res.json() as { invitation: { email: string }; inviteUrl: string; emailSent: boolean };
    expect(body.emailSent).toBe(true);

    expect(ctx.mail.sent).toHaveLength(1);
    const [mail] = ctx.mail.sent;
    expect(mail!.to).toBe("invited@example.com");
    expect(mail!.subject).toContain("Powerscape");
    expect(mail!.text).toContain(body.inviteUrl);
    expect(mail!.html).toContain(body.inviteUrl);
    // The mail says who invited, the role, and when the link expires.
    expect(mail!.text).toContain("Ada Admin has invited you");
    expect(mail!.text).toContain("You'll join Default.");
    expect(mail!.text).toMatch(/expires on \d{1,2} \w+ \d{4}/);
  });

  it("still returns the invitation when the send fails, and says why", async () => {
    ctx.mail.failNext = true;
    const res = await createInvitationViaApi();
    const body = res.json() as { invitation: { email: string }; inviteUrl: string; emailSent: boolean; emailError?: string };
    expect(body.emailSent).toBe(false);
    expect(body.emailError).toBeTruthy();
    expect(body.inviteUrl).toContain("/invite/");

    // The invitation exists and works: the failed mail rolled nothing back.
    const token = body.inviteUrl.split("/invite/")[1]!;
    const lookup = await ctx.app.inject({ method: "GET", url: `/api/auth/invitations/${token}` });
    expect(lookup.statusCode).toBe(200);

    // And the admin can register through the copied link, as before.
    const register = await ctx.app.inject({
      method: "POST",
      url: "/api/auth/local/register",
      payload: { token, displayName: "Invited", password: PASSWORD },
    });
    expect(register.statusCode).toBe(201);
  });

  it("re-inviting replaces the pending invitation", async () => {
    const first = await createInvitationViaApi("twice@example.com");
    const firstToken = ((first.json() as { inviteUrl: string }).inviteUrl.split("/invite/")[1])!;
    const second = await createInvitationViaApi("twice@example.com");
    const secondToken = ((second.json() as { inviteUrl: string }).inviteUrl.split("/invite/")[1])!;
    expect(secondToken).not.toBe(firstToken);
    expect((await ctx.app.inject({ method: "GET", url: `/api/auth/invitations/${firstToken}` })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "GET", url: `/api/auth/invitations/${secondToken}` })).statusCode).toBe(200);
  });

  it("resend issues a new token, invalidates the old link and mails the invitation again", async () => {
    const created = await createInvitationViaApi("resend@example.com");
    const oldToken = ((created.json() as { inviteUrl: string }).inviteUrl.split("/invite/")[1])!;
    const id = (created.json() as { invitation: { id: number } }).invitation.id;

    const resend = await as(ctx, ctx.admin, { method: "POST", url: `/api/invitations/${id}/resend` });
    expect(resend.statusCode).toBe(200);
    const body = resend.json() as { inviteUrl: string; emailSent: boolean };
    expect(body.emailSent).toBe(true);
    const newToken = body.inviteUrl.split("/invite/")[1]!;
    expect(newToken).not.toBe(oldToken);

    // The old link is dead; the new one works.
    expect((await ctx.app.inject({ method: "GET", url: `/api/auth/invitations/${oldToken}` })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "GET", url: `/api/auth/invitations/${newToken}` })).statusCode).toBe(200);

    expect(ctx.mail.sent).toHaveLength(2);
    expect(ctx.mail.sent[1]!.text).toContain(body.inviteUrl);
  });

  it("resend reports a failed send but still hands back the fresh link", async () => {
    const created = await createInvitationViaApi("flaky@example.com");
    const id = (created.json() as { invitation: { id: number } }).invitation.id;
    ctx.mail.failNext = true;
    const resend = await as(ctx, ctx.admin, { method: "POST", url: `/api/invitations/${id}/resend` });
    const body = resend.json() as { inviteUrl: string; emailSent: boolean; emailError?: string };
    expect(body.emailSent).toBe(false);
    expect(body.emailError).toBeTruthy();
    const token = body.inviteUrl.split("/invite/")[1]!;
    expect((await ctx.app.inject({ method: "GET", url: `/api/auth/invitations/${token}` })).statusCode).toBe(200);
  });

  it("refuses to resend an unknown or revoked invitation, and only admins resend", async () => {
    expect((await as(ctx, ctx.admin, { method: "POST", url: "/api/invitations/999999/resend" })).statusCode).toBe(404);
    const created = await createInvitationViaApi("gone@example.com");
    const id = (created.json() as { invitation: { id: number } }).invitation.id;
    await as(ctx, ctx.admin, { method: "DELETE", url: `/api/invitations/${id}` });
    expect((await as(ctx, ctx.admin, { method: "POST", url: `/api/invitations/${id}/resend` })).statusCode).toBe(404);

    const member = await (async () => {
      const res = await createInvitationViaApi("member@example.com");
      const token = ((res.json() as { inviteUrl: string }).inviteUrl.split("/invite/")[1])!;
      const reg = await ctx.app.inject({
        method: "POST",
        url: "/api/auth/local/register",
        payload: { token, displayName: "Mel Member", password: PASSWORD },
      });
      return sessionCookie(reg.headers["set-cookie"]);
    })();
    expect((await as(ctx, member, { method: "POST", url: "/api/invitations/1/resend" })).statusCode).toBe(403);
  });
});

describe("mail disabled", () => {
  // An app built exactly like setup()'s, but with mail switched off: the deployment today.
  async function setupWithoutMail(): Promise<TestContext> {
    const { freshDatabase } = await import("./db.js");
    const db = await freshDatabase();
    return bootstrap(await testApp(db, { mail: null }), db);
  }

  it("keeps the copy-the-link behaviour: the answer carries the URL and says no mail went out", async () => {
    const plain = await setupWithoutMail();
    try {
      const cfg = await plain.app.inject({ method: "GET", url: "/api/config" });
      expect(cfg.json()).toEqual({ env: "development", mailEnabled: false, branding: { appName: null, logoUrl: null, logoLightUrl: null } });

      const res = await as(plain, plain.admin, { method: "POST", url: "/api/invitations", payload: { email: "new@example.com", workspaces: await memberOf(plain) } });
      expect(res.statusCode).toBe(201);
      const body = res.json() as { inviteUrl: string; emailSent: boolean; emailError?: string };
      expect(body.emailSent).toBe(false);
      expect(body.emailError).toBeUndefined(); // "disabled" is not a failure
      const token = body.inviteUrl.split("/invite/")[1]!;
      expect((await plain.app.inject({ method: "GET", url: `/api/auth/invitations/${token}` })).statusCode).toBe(200);
      expect(plain.mail.sent).toHaveLength(0);
    } finally {
      await plain.app.close();
    }
  });

  it("hides the forgot-password door: the request endpoint refuses while mail is off", async () => {
    const plain = await setupWithoutMail();
    try {
      const res = await plain.app.inject({ method: "POST", url: "/api/auth/password-reset", payload: { email: "admin@example.com" } });
      expect(res.statusCode).toBe(400);
    } finally {
      await plain.app.close();
    }
  });

  it("hands the admin the reset link to pass on instead", async () => {
    const plain = await setupWithoutMail();
    try {
      const users = await as(plain, plain.admin, { method: "GET", url: "/api/users" });
      const target = (users.json() as { id: number; email: string }[]).find((u) => u.email === "admin@example.com")!;
      const res = await as(plain, plain.admin, { method: "POST", url: `/api/users/${target.id}/password-reset` });
      const body = res.json() as { emailSent: boolean; resetUrl?: string };
      expect(body.emailSent).toBe(false);
      expect(body.resetUrl).toContain("/reset/");

      // …and that link works: redeeming a reset needs no mail.
      const token = body.resetUrl!.split("/reset/")[1]!;
      const done = await plain.app.inject({
        method: "POST",
        url: `/api/auth/password-reset/${token}`,
        payload: { password: "a brand new sentence" },
      });
      expect(done.statusCode).toBe(204);
    } finally {
      await plain.app.close();
    }
  });
});

describe("mail configuration", () => {
  it("is off with neither SMTP_HOST nor MAIL_FROM", () => {
    expect(loadConfig({ NODE_ENV: "test" }).mail).toBeNull();
  });

  it("refuses a half-set configuration, naming what is missing", () => {
    expect(() => loadConfig({ NODE_ENV: "test", SMTP_HOST: "mail.example.com" })).toThrow(/MAIL_FROM/);
    expect(() => loadConfig({ NODE_ENV: "test", MAIL_FROM: "post@example.com" })).toThrow(/SMTP_HOST/);
    expect(() =>
      loadConfig({ NODE_ENV: "test", SMTP_HOST: "mail.example.com", MAIL_FROM: "post@example.com", SMTP_PASSWORD: "pw" }),
    ).toThrow(/SMTP_USER/);
    // Credentials with no host are just inert: mail stays off.
    expect(loadConfig({ NODE_ENV: "test", SMTP_PASSWORD: "pw" }).mail).toBeNull();
  });

  it("reads a full configuration", () => {
    const config = loadConfig({
      NODE_ENV: "test",
      SMTP_HOST: "mail.example.com",
      SMTP_PORT: "2525",
      SMTP_USER: "post",
      SMTP_PASSWORD: "secret",
      SMTP_SECURE: "true",
      MAIL_FROM: "Powerscape <post@example.com>",
    });
    expect(config.mail).toEqual({
      smtp: { host: "mail.example.com", port: 2525, user: "post", password: "secret", secure: true, auth: "password", oauth: null },
      from: "Powerscape <post@example.com>",
    });
  });

  it("defaults the port by the TLS mode, and rejects a nonsense one", () => {
    expect(loadConfig({ NODE_ENV: "test", SMTP_HOST: "h", MAIL_FROM: "a@b.co" }).mail!.smtp.port).toBe(587);
    expect(loadConfig({ NODE_ENV: "test", SMTP_HOST: "h", MAIL_FROM: "a@b.co", SMTP_SECURE: "1" }).mail!.smtp.port).toBe(465);
    expect(() => loadConfig({ NODE_ENV: "test", SMTP_HOST: "h", MAIL_FROM: "a@b.co", SMTP_PORT: "99999" })).toThrow(/SMTP_PORT/);
    expect(() => loadConfig({ NODE_ENV: "test", SMTP_HOST: "h", MAIL_FROM: "not-an-address" })).toThrow(/MAIL_FROM/);
  });
});

/** SMTP_AUTH picks the mail sign-in method; OAuth settings are validated at startup. */
describe("mail sign-in method (SMTP_AUTH)", () => {
  const OAUTH_ENV = {
    NODE_ENV: "test",
    SMTP_HOST: "smtp.office365.com",
    MAIL_FROM: "Powerscape <post@example.com>",
    SMTP_AUTH: "oauth2",
    SMTP_USER: "post@example.com",
    SMTP_OAUTH_CLIENT_ID: "client-id",
    SMTP_OAUTH_CLIENT_SECRET: "client-secret",
    SMTP_OAUTH_TOKEN_URL: "https://login.microsoftonline.com/tenant/oauth2/v2.0/token",
    SMTP_OAUTH_SCOPE: "https://outlook.office365.com/.default",
  };

  it("defaults to password mode, and reads it explicitly", () => {
    const base = { NODE_ENV: "test", SMTP_HOST: "h", MAIL_FROM: "a@b.co", SMTP_USER: "u", SMTP_PASSWORD: "pw" };
    for (const env of [base, { ...base, SMTP_AUTH: "password" }, { ...base, SMTP_AUTH: " PASSWORD " }]) {
      const smtp = loadConfig(env).mail!.smtp;
      expect(smtp.auth).toBe("password");
      expect(smtp.oauth).toBeNull();
      expect(smtp.password).toBe("pw");
    }
  });

  it("refuses an unknown method, naming SMTP_AUTH", () => {
    expect(() => loadConfig({ NODE_ENV: "test", SMTP_HOST: "h", MAIL_FROM: "a@b.co", SMTP_AUTH: "xoauth" })).toThrow(/SMTP_AUTH/);
  });

  it("reads a full OAuth configuration without a refresh token (client credentials)", () => {
    expect(loadConfig(OAUTH_ENV).mail).toEqual({
      smtp: {
        host: "smtp.office365.com",
        port: 587,
        user: "post@example.com",
        password: null,
        secure: false,
        auth: "oauth2",
        oauth: {
          clientId: "client-id",
          clientSecret: "client-secret",
          tokenUrl: "https://login.microsoftonline.com/tenant/oauth2/v2.0/token",
          scope: "https://outlook.office365.com/.default",
          refreshToken: null,
        },
      },
      from: "Powerscape <post@example.com>",
    });
  });

  it("reads the refresh token when one is set (the refresh-token grant)", () => {
    const smtp = loadConfig({ ...OAUTH_ENV, SMTP_OAUTH_REFRESH_TOKEN: "refresh-me" }).mail!.smtp;
    expect(smtp.oauth!.refreshToken).toBe("refresh-me");
  });

  it("stops at startup for each missing OAuth variable, naming it", () => {
    for (const name of ["SMTP_USER", "SMTP_OAUTH_CLIENT_ID", "SMTP_OAUTH_CLIENT_SECRET", "SMTP_OAUTH_TOKEN_URL", "SMTP_OAUTH_SCOPE"]) {
      const env: NodeJS.ProcessEnv = { ...OAUTH_ENV };
      delete env[name];
      expect(() => loadConfig(env)).toThrow(new RegExp(name));
    }
  });

  it("refuses a password beside OAuth, naming SMTP_PASSWORD", () => {
    expect(() => loadConfig({ ...OAUTH_ENV, SMTP_PASSWORD: "pw" })).toThrow(/SMTP_PASSWORD/);
  });

  it("refuses OAuth settings without SMTP_AUTH=oauth2, naming the stray variable", () => {
    expect(() =>
      loadConfig({ NODE_ENV: "test", SMTP_HOST: "h", MAIL_FROM: "a@b.co", SMTP_OAUTH_CLIENT_ID: "client-id" }),
    ).toThrow(/SMTP_OAUTH_CLIENT_ID.*SMTP_AUTH=oauth2/);
  });

  it("refuses a token URL that is not a full http(s) URL", () => {
    expect(() => loadConfig({ ...OAUTH_ENV, SMTP_OAUTH_TOKEN_URL: "not a url" })).toThrow(/SMTP_OAUTH_TOKEN_URL/);
    expect(() => loadConfig({ ...OAUTH_ENV, SMTP_OAUTH_TOKEN_URL: "ftp://tokens.example.com" })).toThrow(/SMTP_OAUTH_TOKEN_URL/);
  });
});
