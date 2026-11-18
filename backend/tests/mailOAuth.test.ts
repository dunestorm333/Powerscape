import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadConfig, type SmtpOAuthSettings } from "../src/config.js";
import {
  createMailService,
  recordingTransport,
  smtpTransport,
  type OAuthSmtpSend,
  type OutgoingMail,
} from "../src/services/mailService.js";
import { MailOAuthTokens, type TokenFetch } from "../src/services/mailOAuth.js";
import { as, bootstrap, createUser, setup, testApp, type TestContext } from "./helpers.js";
import { memberOf } from "./helpers.js";
import { freshDatabase } from "./db.js";

/**
 * OAuth sign-in for the mail server. The token manager is exercised with a stub
 * fetch and a fake clock (no provider is contacted), the XOAUTH2 transport with a stub SMTP
 * attempt, and the whole path — invitation kept on a token failure, the admin's test email —
 * against the app.
 */

const OAUTH: SmtpOAuthSettings = {
  clientId: "client-id",
  clientSecret: "client-secret-value",
  tokenUrl: "https://tokens.example.com/token",
  scope: "https://outlook.office365.com/.default",
  refreshToken: null,
};

/** A stub token endpoint: each call takes the next answer (the last one repeats). */
function stubFetch(answers: ({ ok?: boolean; status?: number; body: unknown } | Error)[]) {
  const calls: { url: string; body: URLSearchParams }[] = [];
  let i = 0;
  const impl: TokenFetch = async (url, init) => {
    calls.push({ url, body: new URLSearchParams(init.body) });
    const answer = answers[Math.min(i++, answers.length - 1)]!;
    if (answer instanceof Error) throw answer;
    return { ok: answer.ok ?? true, status: answer.status ?? 200, json: async () => answer.body };
  };
  return { impl, calls };
}

function tokenResponse(token: string, extra: Record<string, unknown> = {}) {
  return { body: { access_token: token, expires_in: 3600, token_type: "Bearer", ...extra } };
}

describe("the OAuth grant", () => {
  it("requests client credentials when no refresh token is set", async () => {
    const { impl, calls } = stubFetch([tokenResponse("tok-1")]);
    const tokens = new MailOAuthTokens(OAUTH, { fetch: impl });
    expect(await tokens.accessToken()).toBe("tok-1");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(OAUTH.tokenUrl);
    const body = calls[0]!.body;
    expect(body.get("grant_type")).toBe("client_credentials");
    expect(body.get("client_id")).toBe("client-id");
    expect(body.get("client_secret")).toBe("client-secret-value");
    expect(body.get("scope")).toBe(OAUTH.scope);
    expect(body.get("refresh_token")).toBeNull();
  });

  it("requests the refresh-token grant when a refresh token is set", async () => {
    const { impl, calls } = stubFetch([tokenResponse("tok-1")]);
    const tokens = new MailOAuthTokens({ ...OAUTH, refreshToken: "refresh-0" }, { fetch: impl });
    expect(await tokens.accessToken()).toBe("tok-1");
    const body = calls[0]!.body;
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("refresh-0");
    expect(body.get("client_id")).toBe("client-id");
    expect(body.get("client_secret")).toBe("client-secret-value");
    expect(body.get("scope")).toBe(OAUTH.scope);
  });

  it("keeps a refresh token the provider rotates, for the rest of the process's life", async () => {
    let now = 0;
    const { impl, calls } = stubFetch([tokenResponse("tok-1", { refresh_token: "refresh-1" }), tokenResponse("tok-2")]);
    const tokens = new MailOAuthTokens({ ...OAUTH, refreshToken: "refresh-0" }, { fetch: impl, now: () => now });
    await tokens.accessToken();
    now = 3600_000; // past the expiry: the next send grants again
    await tokens.accessToken();
    expect(calls[1]!.body.get("refresh_token")).toBe("refresh-1");
  });
});

describe("the access-token cache", () => {
  it("reuses the token until a minute before it expires, then renews", async () => {
    let now = 0;
    const { impl, calls } = stubFetch([tokenResponse("tok-1"), tokenResponse("tok-2")]);
    const tokens = new MailOAuthTokens(OAUTH, { fetch: impl, now: () => now });
    expect(await tokens.accessToken()).toBe("tok-1");
    now = 3600_000 - 60_000 - 1; // a millisecond before the renewal margin
    expect(await tokens.accessToken()).toBe("tok-1");
    expect(calls).toHaveLength(1);
    now = 3600_000 - 60_000; // a minute before expiry: renew
    expect(await tokens.accessToken()).toBe("tok-2");
    expect(calls).toHaveLength(2);
  });

  it("renews at once when forced (the server rejected the token)", async () => {
    const { impl, calls } = stubFetch([tokenResponse("tok-1"), tokenResponse("tok-2")]);
    const tokens = new MailOAuthTokens(OAUTH, { fetch: impl });
    expect(await tokens.accessToken()).toBe("tok-1");
    expect(await tokens.accessToken(true)).toBe("tok-2");
    expect(calls).toHaveLength(2);
    // The fresh token is cached again.
    expect(await tokens.accessToken()).toBe("tok-2");
    expect(calls).toHaveLength(2);
  });

  it("shares one grant request between concurrent sends", async () => {
    const { impl, calls } = stubFetch([tokenResponse("tok-1")]);
    const tokens = new MailOAuthTokens(OAUTH, { fetch: impl });
    const [a, b] = await Promise.all([tokens.accessToken(), tokens.accessToken()]);
    expect(a).toBe("tok-1");
    expect(b).toBe("tok-1");
    expect(calls).toHaveLength(1);
  });

  it("defaults the lifetime when the provider sends no expires_in", async () => {
    let now = 0;
    const { impl, calls } = stubFetch([{ body: { access_token: "tok-1" } }, tokenResponse("tok-2")]);
    const tokens = new MailOAuthTokens(OAUTH, { fetch: impl, now: () => now });
    await tokens.accessToken();
    now = 3600_000 - 60_000;
    expect(await tokens.accessToken()).toBe("tok-2");
    expect(calls).toHaveLength(2);
  });
});

describe("token failures", () => {
  it("names the cause without the secrets, and caches nothing", async () => {
    const { impl, calls } = stubFetch([
      { ok: false, status: 401, body: { error: "invalid_client", error_description: "AADSTS700016: application not found" } },
      tokenResponse("tok-1"),
    ]);
    const tokens = new MailOAuthTokens(OAUTH, { fetch: impl });
    const failure = await tokens.accessToken().catch((err: Error) => err.message);
    expect(failure).toMatch(/^Could not get a mail sign-in token: invalid_client/);
    expect(failure).toContain("AADSTS700016");
    expect(failure).not.toContain("client-secret-value");
    // The failure is not cached: the next send tries again and can succeed.
    expect(await tokens.accessToken()).toBe("tok-1");
    expect(calls).toHaveLength(2);
  });

  it("reports a network failure and an answer without a token the same way", async () => {
    const network = new MailOAuthTokens(OAUTH, { fetch: stubFetch([new Error("fetch failed")]).impl });
    await expect(network.accessToken()).rejects.toThrow(/^Could not get a mail sign-in token: fetch failed/);
    const noToken = new MailOAuthTokens(OAUTH, { fetch: stubFetch([{ ok: false, status: 500, body: {} }]).impl });
    await expect(noToken.accessToken()).rejects.toThrow(/^Could not get a mail sign-in token: HTTP 500/);
  });
});

describe("the XOAUTH2 transport", () => {
  const mail: OutgoingMail = { to: "someone@example.com", subject: "s", text: "t", html: "<p>t</p>" };

  function oauthSettings(): Parameters<typeof smtpTransport>[0] {
    return {
      smtp: { host: "smtp.example.com", port: 587, user: "post@example.com", password: null, secure: false, auth: "oauth2", oauth: OAUTH },
      from: "Powerscape <post@example.com>",
    };
  }

  it("signs in with the cached token and the mailbox as the user", async () => {
    const { impl } = stubFetch([tokenResponse("tok-1")]);
    const attempts: { user: string; accessToken: string }[] = [];
    const send: OAuthSmtpSend = async (_m, auth) => void attempts.push(auth);
    const transport = smtpTransport(oauthSettings(), { tokens: new MailOAuthTokens(OAUTH, { fetch: impl }), send });
    await transport.send(mail);
    await transport.send(mail);
    expect(attempts).toEqual([
      { user: "post@example.com", accessToken: "tok-1" },
      { user: "post@example.com", accessToken: "tok-1" },
    ]);
  });

  it("renews at once and retries once when the server rejects the token", async () => {
    const { impl, calls } = stubFetch([tokenResponse("tok-1"), tokenResponse("tok-2")]);
    const attempts: string[] = [];
    const send: OAuthSmtpSend = async (_m, auth) => {
      attempts.push(auth.accessToken);
      if (attempts.length === 1) throw Object.assign(new Error("535 5.7.3 Authentication unsuccessful"), { code: "EAUTH" });
    };
    const transport = smtpTransport(oauthSettings(), { tokens: new MailOAuthTokens(OAUTH, { fetch: impl }), send });
    await transport.send(mail);
    expect(attempts).toEqual(["tok-1", "tok-2"]);
    expect(calls).toHaveLength(2);
  });

  it("does not retry a failure that is not about the sign-in", async () => {
    const { impl, calls } = stubFetch([tokenResponse("tok-1")]);
    let attempts = 0;
    const send: OAuthSmtpSend = async () => {
      attempts++;
      throw new Error("mailbox unavailable");
    };
    const transport = smtpTransport(oauthSettings(), { tokens: new MailOAuthTokens(OAUTH, { fetch: impl }), send });
    await expect(transport.send(mail)).rejects.toThrow("mailbox unavailable");
    expect(attempts).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it("fails the send when no token can be fetched, without touching SMTP", async () => {
    const { impl } = stubFetch([{ ok: false, status: 400, body: { error: "invalid_grant" } }]);
    let attempts = 0;
    const send: OAuthSmtpSend = async () => void attempts++;
    const transport = smtpTransport(oauthSettings(), { tokens: new MailOAuthTokens(OAUTH, { fetch: impl }), send });
    await expect(transport.send(mail)).rejects.toThrow(/^Could not get a mail sign-in token: invalid_grant/);
    expect(attempts).toBe(0);
  });
});

/** An app whose mail signs in with OAuth: a stub token endpoint, and (optionally) a stub SMTP attempt. */
async function setupOAuthApp(deps: { fetch: TokenFetch; send?: OAuthSmtpSend }): Promise<TestContext> {
  const db = await freshDatabase();
  const config = {
    ...loadConfig({
      NODE_ENV: "test",
      SMTP_HOST: "smtp.office365.com",
      MAIL_FROM: "Powerscape <post@example.com>",
      SMTP_AUTH: "oauth2",
      SMTP_USER: "post@example.com",
      SMTP_OAUTH_CLIENT_ID: OAUTH.clientId,
      SMTP_OAUTH_CLIENT_SECRET: OAUTH.clientSecret,
      SMTP_OAUTH_TOKEN_URL: OAUTH.tokenUrl,
      SMTP_OAUTH_SCOPE: OAUTH.scope,
    }),
    bcryptCost: 4,
    publicUrl: "http://localhost:8080",
    storageDir: mkdtempSync(join(tmpdir(), "powerscape-images-")),
  };
  const tokens = new MailOAuthTokens(config.mail!.smtp.oauth!, { fetch: deps.fetch });
  const mail = createMailService(config, smtpTransport(config.mail!, { tokens, send: deps.send }));
  const app = await buildApp(config, db, false, { mail });
  // bootstrap() carries a recording transport into the context; this app's mail is the OAuth
  // service above, so that recorder stays empty and unused.
  return bootstrap({ app, mail: recordingTransport() }, db);
}

describe("OAuth mail through the app", () => {
  it("keeps the invitation when the token fails, and reports the cause without the secret", async () => {
    const { impl } = stubFetch([{ ok: false, status: 401, body: { error: "invalid_client" } }]);
    const ctx = await setupOAuthApp({ fetch: impl });
    try {
      const res = await as(ctx, ctx.admin, { method: "POST", url: "/api/invitations", payload: { email: "new@example.com", workspaces: await memberOf(ctx) } });
      expect(res.statusCode).toBe(201);
      const body = res.json() as { inviteUrl: string; emailSent: boolean; emailError?: string };
      expect(body.emailSent).toBe(false);
      expect(body.emailError).toMatch(/^Could not get a mail sign-in token: invalid_client/);
      expect(body.emailError).not.toContain("client-secret-value");
      // The invitation exists and works: the failed token rolled nothing back.
      const token = body.inviteUrl.split("/invite/")[1]!;
      expect((await ctx.app.inject({ method: "GET", url: `/api/auth/invitations/${token}` })).statusCode).toBe(200);
    } finally {
      await ctx.app.close();
    }
  });

  it("sends the invitation once the grant works, signing in as the mailbox", async () => {
    const { impl } = stubFetch([tokenResponse("tok-1")]);
    const attempts: { mail: OutgoingMail; user: string; accessToken: string }[] = [];
    const send: OAuthSmtpSend = async (m, auth) => void attempts.push({ mail: m, ...auth });
    const ctx = await setupOAuthApp({ fetch: impl, send });
    try {
      const res = await as(ctx, ctx.admin, { method: "POST", url: "/api/invitations", payload: { email: "new@example.com", workspaces: await memberOf(ctx) } });
      expect(res.statusCode).toBe(201);
      const body = res.json() as { inviteUrl: string; emailSent: boolean };
      expect(body.emailSent).toBe(true);
      expect(attempts).toHaveLength(1);
      expect(attempts[0]!.user).toBe("post@example.com");
      expect(attempts[0]!.accessToken).toBe("tok-1");
      expect(attempts[0]!.mail.to).toBe("new@example.com");
      expect(attempts[0]!.mail.text).toContain(body.inviteUrl);
    } finally {
      await ctx.app.close();
    }
  });
});

describe("POST /api/mail/test", () => {
  let ctx: TestContext;
  beforeEach(async () => {
    ctx = await setup();
  });
  afterEach(async () => {
    await ctx.app.close();
  });

  it("sends a short test email to the admin's own address", async () => {
    const res = await as(ctx, ctx.admin, { method: "POST", url: "/api/mail/test" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ sent: true, to: "admin@example.com" });
    expect(ctx.mail.sent).toHaveLength(1);
    expect(ctx.mail.sent[0]!.to).toBe("admin@example.com");
    expect(ctx.mail.sent[0]!.subject).toContain("test");
  });

  it("sends to a chosen address, and refuses an invalid one", async () => {
    const res = await as(ctx, ctx.admin, { method: "POST", url: "/api/mail/test", payload: { to: "Other@Example.org" } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ sent: true, to: "other@example.org" });
    expect(ctx.mail.sent.map((m) => m.to)).toEqual(["other@example.org"]);
    const bad = await as(ctx, ctx.admin, { method: "POST", url: "/api/mail/test", payload: { to: "not-an-address" } });
    expect(bad.statusCode).toBe(400);
    expect(ctx.mail.sent).toHaveLength(1);
  });

  it("reports a failed send instead of throwing", async () => {
    ctx.mail.failNext = true;
    const res = await as(ctx, ctx.admin, { method: "POST", url: "/api/mail/test" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { sent: boolean; error?: string };
    expect(body.sent).toBe(false);
    expect(body.error).toBeTruthy();
  });

  it("is admin-only", async () => {
    expect((await ctx.app.inject({ method: "POST", url: "/api/mail/test" })).statusCode).toBe(401);
    const member = await createUser(ctx, "member@example.com");
    expect((await as(ctx, member.cookie, { method: "POST", url: "/api/mail/test" })).statusCode).toBe(403);
  });

  it("is refused while mail is off", async () => {
    const db = await freshDatabase();
    const plain = await bootstrap(await testApp(db, { mail: null }), db);
    try {
      const res = await as(plain, plain.admin, { method: "POST", url: "/api/mail/test" });
      expect(res.statusCode).toBe(400);
      expect(plain.mail.sent).toHaveLength(0);
    } finally {
      await plain.app.close();
    }
  });
});