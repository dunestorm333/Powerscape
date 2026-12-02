import type { FastifyInstance, InjectOptions } from "fastify";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { Sql } from "../src/db/postgres.js";
import { bootstrapAdminInvitation } from "../src/services/authService.js";
import { createMailService, recordingTransport, type RecordingMailTransport } from "../src/services/mailService.js";
import { freshDatabase } from "./db.js";

export const PASSWORD = "correct horse battery staple";

export interface TestContext {
  app: FastifyInstance;
  db: Sql;
  /** Session cookie for the bootstrap admin. */
  admin: string;
  /** The mail the app "sent": every message stays here instead of leaving the process. */
  mail: RecordingMailTransport;
}

/** The fake mail settings a test app runs with: enabled (so sends are attempted) and inert. */
export const TEST_MAIL_SETTINGS = {
  smtp: { host: "mail.test", port: 25, user: null, password: null, secure: false, auth: "password", oauth: null },
  from: "Powerscape <powerscape@mail.test>",
} as const;

export interface TestApp {
  app: FastifyInstance;
  /** The messages the app "sent"; empty forever on a mail-disabled app. */
  mail: RecordingMailTransport;
}

/** An app on `db`, configured for tests. Mail records instead of sending; pass `mail: null` for a
 *  mail-disabled instance, which is how deployments without an SMTP server run. */
export async function testApp(db: Sql, opts: { mail?: null } = {}): Promise<TestApp> {
  const transport = recordingTransport();
  const config = {
    ...loadConfig({ NODE_ENV: "test" }),
    bcryptCost: 4,
    publicUrl: "http://localhost:8080",
    // Uploaded images go to a throwaway directory the test run leaves behind.
    storageDir: mkdtempSync(join(tmpdir(), "powerscape-images-")),
    mail: opts.mail === null ? null : TEST_MAIL_SETTINGS,
  };
  // A mail-disabled config builds a disabled service whatever transport it is handed.
  const app = await buildApp(config, db, false, { mail: createMailService(config, transport) });
  return { app, mail: transport };
}

/** The first admin on an empty app: bootstraps the invitation and signs the admin up. */
export async function bootstrap(test: TestApp, db: Sql): Promise<TestContext> {
  const token = (await bootstrapAdminInvitation(db, "admin@example.com"))!;
  const res = await test.app.inject({
    method: "POST",
    url: "/api/auth/local/register",
    payload: { token, displayName: "Ada Admin", password: PASSWORD },
  });
  return { app: test.app, db, admin: sessionCookie(res.headers["set-cookie"]), mail: test.mail };
}

/** An app on an empty database (shared by the file's tests, emptied before each). */
export async function setup(): Promise<TestContext> {
  const db = await freshDatabase();
  return bootstrap(await testApp(db), db);
}

export function sessionCookie(header: string | string[] | undefined): string {
  const value = [header ?? []].flat().find((c) => c.startsWith("ps_session="));
  if (!value) throw new Error("No session cookie set");
  return value.split(";")[0]!;
}

/**
 * Wait until at least `count` mails have landed in the recording transport. The reset-request
 * endpoint sends after responding (so the answer's timing says nothing about the address), so
 * tests that read a just-asked-for mail must give the send a moment.
 */
export async function waitForMails(mail: RecordingMailTransport, count: number): Promise<void> {
  for (let i = 0; i < 200 && mail.sent.length < count; i++) await new Promise((r) => setTimeout(r, 5));
  if (mail.sent.length < count) throw new Error(`Only ${mail.sent.length} mails were sent, expected ${count}`);
}

/** Inject as a signed-in user. */
export function as(ctx: TestContext, cookie: string, options: InjectOptions) {
  return ctx.app.inject({ ...options, headers: { ...options.headers, cookie } });
}

/** The admin's current workspace (the first one, on a fresh test database). */
export async function defaultWorkspaceId(ctx: TestContext): Promise<number> {
  const res = await as(ctx, ctx.admin, { method: "GET", url: "/api/auth/me" });
  return (res.json() as { currentWorkspaceId: number }).currentWorkspaceId;
}

/** An invitation's workspace grants: the admin's current workspace, as a member. */
export async function memberOf(ctx: TestContext): Promise<{ workspaceId: number; role: "member" }[]> {
  return [{ workspaceId: await defaultWorkspaceId(ctx), role: "member" }];
}

/**
 * Invites a user into the admin's current workspace and registers them; returns their session
 * cookie and id. `workspace_admin` makes them an admin of that workspace.
 */
export async function createUser(
  ctx: TestContext,
  email: string,
  role: "workspace_admin" | "member" = "member",
  workspaceId?: number,
): Promise<{ cookie: string; id: number }> {
  const workspaces = [{ workspaceId: workspaceId ?? (await defaultWorkspaceId(ctx)), role: role === "workspace_admin" ? "admin" : "member" }];
  const invite = await as(ctx, ctx.admin, { method: "POST", url: "/api/invitations", payload: { email, workspaces } });
  if (invite.statusCode !== 201) throw new Error(`createUser invite failed: ${invite.body}`);
  const token = (invite.json() as { inviteUrl: string }).inviteUrl.split("/invite/")[1];
  const res = await ctx.app.inject({
    method: "POST",
    url: "/api/auth/local/register",
    payload: { token, displayName: email.split("@")[0], password: PASSWORD },
  });
  return { cookie: sessionCookie(res.headers["set-cookie"]), id: (res.json() as { id: number }).id };
}

/**
 * A user who is only in a workspace of their own, so they see nothing of the admin's current
 * workspace. The admin stays in their current workspace.
 */
export async function createOutsider(ctx: TestContext, email: string): Promise<{ cookie: string; id: number }> {
  const home = await defaultWorkspaceId(ctx);
  const created = await as(ctx, ctx.admin, { method: "POST", url: "/api/workspaces", payload: { name: `Elsewhere (${email})` } });
  if (created.statusCode !== 201) throw new Error(`createOutsider workspace failed: ${created.body}`);
  const elsewhere = (created.json() as { id: number }).id;
  const back = await as(ctx, ctx.admin, { method: "PUT", url: "/api/me/workspace", payload: { workspaceId: home } });
  if (back.statusCode >= 300) throw new Error(`createOutsider switch back failed: ${back.body}`);
  return createUser(ctx, email, "member", elsewhere);
}

/** Sets the time zone of the admin's current workspace (Settings > General). */
export async function setWorkspaceZone(ctx: TestContext, timeZone: string): Promise<void> {
  const res = await as(ctx, ctx.admin, { method: "PATCH", url: "/api/workspace/settings", payload: { timeZone } });
  if (res.statusCode !== 200) throw new Error(`setWorkspaceZone failed: ${res.body}`);
}

/**
 * Adds a phase and schedules it (the app creates none with a project, and a new phase is
 * unscheduled until it is given dates, so tests add and date the ones they need).
 */
export async function createPhase(
  ctx: TestContext,
  cookie: string,
  projectId: number,
  name: string,
  startDate: string,
  endDate: string,
): Promise<number> {
  const id = await addUnscheduledPhase(ctx, cookie, projectId, name);
  const scheduled = await as(ctx, cookie, { method: "POST", url: `/api/phases/${id}/move`, payload: { startDate, endDate } });
  if (scheduled.statusCode !== 200) throw new Error(`scheduling the phase failed: ${scheduled.body}`);
  return id;
}

/** Adds a phase as the app does: unscheduled, with no dates. */
export async function addUnscheduledPhase(ctx: TestContext, cookie: string, projectId: number, name: string): Promise<number> {
  const res = await as(ctx, cookie, { method: "POST", url: `/api/projects/${projectId}/phases`, payload: { name } });
  if (res.statusCode !== 201) throw new Error(`createPhase failed: ${res.body}`);
  return (res.json() as { id: number }).id;
}

/**
 * Runs `fn` with the cookie's user made an admin of their current workspace, then puts their
 * membership back as it was. Only workspace admins create projects; fixtures that set up a
 * project owned by a plain member use this, so the member's own role is untouched afterwards.
 */
export async function asWorkspaceAdmin<T>(ctx: TestContext, cookie: string, fn: () => Promise<T>): Promise<T> {
  const me = (await as(ctx, cookie, { method: "GET", url: "/api/auth/me" })).json() as { id: number; currentWorkspaceId: number | null };
  const workspaceId = me.currentWorkspaceId;
  if (workspaceId === null) return fn();
  const [before] = await ctx.db<{ role: string }[]>`
    SELECT role FROM workspace_members WHERE workspace_id = ${workspaceId} AND user_id = ${me.id}`;
  if (before?.role === "admin") return fn();
  await ctx.db`
    INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${workspaceId}, ${me.id}, 'admin')
    ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = 'admin'`;
  try {
    return await fn();
  } finally {
    if (before) await ctx.db`UPDATE workspace_members SET role = ${before.role} WHERE workspace_id = ${workspaceId} AND user_id = ${me.id}`;
    else await ctx.db`DELETE FROM workspace_members WHERE workspace_id = ${workspaceId} AND user_id = ${me.id}`;
  }
}

export async function createProject(
  ctx: TestContext,
  cookie: string,
  name: string,
  startDate: string,
  predictedEndDate: string,
  extra: Record<string, unknown> = {},
): Promise<number> {
  const res = await asWorkspaceAdmin(ctx, cookie, () =>
    as(ctx, cookie, {
      method: "POST",
      url: "/api/projects",
      payload: { name, startDate, predictedEndDate, ...extra },
    }),
  );
  if (res.statusCode !== 201) throw new Error(`createProject failed: ${res.body}`);
  const id = (res.json() as { id: number }).id;
  // Most tests need a column to work in; the app itself leaves new projects phase-less.
  await createPhase(ctx, cookie, id, "General", startDate, predictedEndDate);
  return id;
}

/** The first column of the first row (or undefined), for short assertions. */
export async function value<T = unknown>(query: PromiseLike<readonly Record<string, unknown>[]>): Promise<T> {
  const [row] = await query;
  return (row ? Object.values(row)[0] : undefined) as T;
}

/** The first column of every row. */
export async function column<T = unknown>(query: PromiseLike<readonly Record<string, unknown>[]>): Promise<T[]> {
  return (await query).map((row) => Object.values(row)[0] as T);
}

// ---- MCP ----

/** Creates a personal API key for the user signed in with `cookie`; returns the token. */
export async function createApiKey(ctx: TestContext, cookie: string, body: Record<string, unknown> = {}): Promise<string> {
  const res = await as(ctx, cookie, { method: "POST", url: "/api/auth/me/api-keys", payload: { name: "Claude desktop", ...body } });
  if (res.statusCode !== 201) throw new Error(`createApiKey failed: ${res.body}`);
  return (res.json() as { token: string }).token;
}

/** POSTs a JSON-RPC message (or batch) to the MCP endpoint with `token` as the bearer key. */
export function mcp(ctx: TestContext, token: string | null, body: unknown, headers: Record<string, string> = {}) {
  return ctx.app.inject({
    method: "POST",
    url: "/mcp",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    payload: typeof body === "string" ? body : JSON.stringify(body),
  });
}

export interface McpToolResult<T = any> {
  content: { type: string; text: string }[];
  structuredContent: T;
  isError?: boolean;
}

/** Calls an MCP tool and returns its result (an `isError` result included). */
export async function callTool<T = any>(ctx: TestContext, token: string, name: string, args: Record<string, unknown> = {}): Promise<McpToolResult<T>> {
  const res = await mcp(ctx, token, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const body = res.json() as { result?: McpToolResult<T>; error?: unknown };
  if (res.statusCode !== 200 || !body.result) throw new Error(`tools/call ${name} failed: ${res.statusCode} ${res.body}`);
  return body.result;
}

/** Calls an MCP tool that must succeed; returns its structured result. */
export async function toolOk<T = any>(ctx: TestContext, token: string, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = await callTool<T>(ctx, token, name, args);
  if (result.isError) throw new Error(`${name} refused: ${result.content[0]?.text}`);
  return result.structuredContent;
}
