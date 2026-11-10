import type { FastifyInstance, InjectOptions } from "fastify";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { Sql } from "../src/db/postgres.js";
import { bootstrapAdminInvitation } from "../src/services/authService.js";
import { freshDatabase } from "./db.js";

export const PASSWORD = "correct horse battery staple";

export interface TestContext {
  app: FastifyInstance;
  db: Sql;
  /** Session cookie for the bootstrap admin. */
  admin: string;
}

/** An app on an empty database (shared by the file's tests, emptied before each). */
export async function setup(): Promise<TestContext> {
  const db = await freshDatabase();
  const app = await testApp(db);
  const token = (await bootstrapAdminInvitation(db, "admin@example.com"))!;
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/local/register",
    payload: { token, displayName: "Ada Admin", password: PASSWORD },
  });
  return { app, db, admin: sessionCookie(res.headers["set-cookie"]) };
}

/** An app on `db`, configured for tests. */
export function testApp(db: Sql): Promise<FastifyInstance> {
  const config = {
    ...loadConfig({ NODE_ENV: "test" }),
    bcryptCost: 4,
    publicUrl: "http://localhost:8080",
    // Uploaded images go to a throwaway directory the test run leaves behind.
    storageDir: mkdtempSync(join(tmpdir(), "powerscape-images-")),
  };
  return buildApp(config, db);
}

export function sessionCookie(header: string | string[] | undefined): string {
  const value = [header ?? []].flat().find((c) => c.startsWith("ps_session="));
  if (!value) throw new Error("No session cookie set");
  return value.split(";")[0]!;
}

/** Inject as a signed-in user. */
export function as(ctx: TestContext, cookie: string, options: InjectOptions) {
  return ctx.app.inject({ ...options, headers: { ...options.headers, cookie } });
}

/** Invites a user as admin and registers them; returns their session cookie and id. */
export async function createUser(
  ctx: TestContext,
  email: string,
  systemRole: "admin" | "member" = "member",
): Promise<{ cookie: string; id: number }> {
  const invite = await as(ctx, ctx.admin, { method: "POST", url: "/api/invitations", payload: { email, systemRole } });
  const token = (invite.json() as { inviteUrl: string }).inviteUrl.split("/invite/")[1];
  const res = await ctx.app.inject({
    method: "POST",
    url: "/api/auth/local/register",
    payload: { token, displayName: email.split("@")[0], password: PASSWORD },
  });
  return { cookie: sessionCookie(res.headers["set-cookie"]), id: (res.json() as { id: number }).id };
}

/** Adds a phase (the app creates none with a project, so tests add the ones they need). */
export async function createPhase(
  ctx: TestContext,
  cookie: string,
  projectId: number,
  name: string,
  startDate: string,
  endDate: string,
): Promise<number> {
  const res = await as(ctx, cookie, {
    method: "POST",
    url: `/api/projects/${projectId}/phases`,
    payload: { name, startDate, endDate },
  });
  if (res.statusCode !== 201) throw new Error(`createPhase failed: ${res.body}`);
  return (res.json() as { id: number }).id;
}

export async function createProject(
  ctx: TestContext,
  cookie: string,
  name: string,
  startDate: string,
  predictedEndDate: string,
  extra: Record<string, unknown> = {},
): Promise<number> {
  const res = await as(ctx, cookie, {
    method: "POST",
    url: "/api/projects",
    payload: { name, startDate, predictedEndDate, ...extra },
  });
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
