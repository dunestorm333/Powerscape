import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  activityText,
  MAX_API_KEYS,
  type ActivityPageDTO,
  type ApiKeyCreatedDTO,
  type ApiKeyDTO,
  type PhaseListDTO,
  type TaskDTO,
} from "@powerscape/shared";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { API_KEY_RATE_LIMIT, authenticateApiKey } from "../src/middleware/apiKeyAuth.js";
import { hashToken, type UserRow } from "../src/services/authService.js";
import { resolveApiKey } from "../src/services/apiKeyService.js";
import { currentApiKeyId, runWithApiKey } from "../src/services/requestContext.js";
import { updateTask } from "../src/services/taskService.js";
import { as, column, createProject, createUser, setup, value, type TestContext } from "./helpers.js";

let ctx: TestContext;

const req = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown, cookie = ctx.admin) =>
  as(ctx, cookie, { method, url, ...(payload === undefined ? {} : { payload: payload as object }) });

async function createKey(body: object = { name: "Claude desktop" }, cookie = ctx.admin): Promise<ApiKeyCreatedDTO> {
  const res = await req("POST", "/api/auth/me/api-keys", body, cookie);
  if (res.statusCode !== 201) throw new Error(`${res.statusCode}: ${res.body}`);
  return res.json() as ApiKeyCreatedDTO;
}
const listKeys = async (cookie = ctx.admin) => (await req("GET", "/api/auth/me/api-keys", undefined, cookie)).json() as ApiKeyDTO[];
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const adminUser = async () => (await ctx.db<UserRow[]>`SELECT * FROM users WHERE email = 'admin@example.com'`)[0]!;

beforeEach(async () => {
  ctx = await setup();
});
afterEach(async () => {
  await ctx.app.close();
});

describe("managing keys", () => {
  it("creates a key, returning the full token once and storing only its hash", async () => {
    const created = await createKey({ name: "  Claude desktop  ", readOnly: true });
    expect(created.token).toMatch(/^psk_[A-Za-z0-9_-]{43}$/);
    expect(created.mcpUrl).toBe("http://localhost:8080/mcp");
    expect(created.key).toMatchObject({ name: "Claude desktop", readOnly: true, lastUsedAt: null });
    expect(created.token.startsWith(created.key.prefix)).toBe(true);
    expect(created.key.prefix.length).toBeLessThan(16);
    // Default expiry is 90 days.
    const days = (Date.parse(created.key.expiresAt!) - Date.parse(created.key.createdAt)) / 86_400_000;
    expect(Math.round(days)).toBe(90);

    const stored = await ctx.db`SELECT * FROM api_keys`;
    expect(stored).toHaveLength(1);
    expect(stored[0]!.token_hash).toBe(hashToken(created.token));
    expect(JSON.stringify(stored)).not.toContain(created.token);

    const list = await listKeys();
    expect(list).toEqual([created.key]);
    expect(JSON.stringify(list)).not.toContain(created.token);
  });

  it("validates the name and expiry; null never expires", async () => {
    expect((await req("POST", "/api/auth/me/api-keys", { name: "   " })).statusCode).toBe(400);
    expect((await req("POST", "/api/auth/me/api-keys", { name: "x".repeat(81) })).statusCode).toBe(400);
    expect((await req("POST", "/api/auth/me/api-keys", { name: "k", expiresInDays: 7 })).statusCode).toBe(400);
    const never = await createKey({ name: "Forever", expiresInDays: null });
    expect(never.key.expiresAt).toBeNull();
    const year = await createKey({ name: "Year", expiresInDays: 365 });
    expect(Math.round((Date.parse(year.key.expiresAt!) - Date.parse(year.key.createdAt)) / 86_400_000)).toBe(365);
  });

  it("lists only the user's active keys, newest first", async () => {
    const sam = await createUser(ctx, "sam@example.com");
    const a = await createKey({ name: "A" });
    const b = await createKey({ name: "B" });
    const c = await createKey({ name: "C" });
    await createKey({ name: "Sam's" }, sam.cookie);
    await ctx.db`UPDATE api_keys SET expires_at = now() - interval '1 minute' WHERE id = ${b.key.id}`;
    expect((await req("DELETE", `/api/auth/me/api-keys/${c.key.id}`)).statusCode).toBe(204);
    expect((await listKeys()).map((k) => k.id)).toEqual([a.key.id]);
    expect((await listKeys(sam.cookie)).map((k) => k.name)).toEqual(["Sam's"]);
    // The revoked row is kept for the audit trail.
    expect(await value(ctx.db`SELECT revoked_at IS NOT NULL AS v FROM api_keys WHERE id = ${c.key.id}`)).toBe(true);
  });

  it("revokes only the user's own keys", async () => {
    const sam = await createUser(ctx, "sam@example.com");
    const mine = await createKey();
    expect((await req("DELETE", `/api/auth/me/api-keys/${mine.key.id}`, undefined, sam.cookie)).statusCode).toBe(404);
    expect((await req("DELETE", "/api/auth/me/api-keys/999")).statusCode).toBe(404);
    expect((await req("DELETE", "/api/auth/me/api-keys/abc")).statusCode).toBe(404);
    expect(await listKeys()).toHaveLength(1);
    expect((await req("DELETE", `/api/auth/me/api-keys/${mine.key.id}`)).statusCode).toBe(204);
    expect((await req("DELETE", `/api/auth/me/api-keys/${mine.key.id}`)).statusCode).toBe(404);
  });

  it(`allows at most ${MAX_API_KEYS} active keys`, async () => {
    const keys: ApiKeyCreatedDTO[] = [];
    for (let i = 0; i < MAX_API_KEYS; i++) keys.push(await createKey({ name: `Key ${i}` }));
    const res = await req("POST", "/api/auth/me/api-keys", { name: "One too many" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/at most 20/);
    // Revoked and expired keys don't count.
    await req("DELETE", `/api/auth/me/api-keys/${keys[0]!.key.id}`);
    await createKey({ name: "Replacement" });
    await ctx.db`UPDATE api_keys SET expires_at = now() - interval '1 minute' WHERE id = ${keys[1]!.key.id}`;
    await createKey({ name: "Another" });
  });

  it("needs a signed-in session; a key alone can't manage keys", async () => {
    const { token, key } = await createKey();
    for (const [method, url] of [
      ["GET", "/api/auth/me/api-keys"],
      ["POST", "/api/auth/me/api-keys"],
      ["DELETE", `/api/auth/me/api-keys/${key.id}`],
    ] as const) {
      const res = await ctx.app.inject({ method, url, headers: bearer(token), ...(method === "POST" ? { payload: { name: "x" } } : {}) });
      expect(res.statusCode).toBe(401);
      expect(res.headers["set-cookie"]).toBeUndefined();
    }
    expect((await ctx.app.inject({ method: "GET", url: "/api/auth/me/api-keys" })).statusCode).toBe(401);
    expect(await listKeys()).toHaveLength(1);
  });
});

describe("keys never authenticate the REST API", () => {
  it("refuses a bearer key on any /api route", async () => {
    const { token } = await createKey();
    for (const url of ["/api/auth/me", "/api/projects", "/api/config", "/api/users"]) {
      const res = await ctx.app.inject({ method: "GET", url, headers: bearer(token) });
      expect(res.statusCode).toBe(401);
      expect(res.json().error).toMatch(/MCP endpoint/);
      expect(res.headers["set-cookie"]).toBeUndefined();
    }
    // A cookie doesn't make a request carrying a key acceptable either.
    const both = await ctx.app.inject({ method: "GET", url: "/api/auth/me", headers: { ...bearer(token), cookie: ctx.admin } });
    expect(both.statusCode).toBe(401);
    // The app's own requests are unaffected.
    expect((await req("GET", "/api/auth/me")).statusCode).toBe(200);
  });
});

describe("resolving keys", () => {
  it("resolves a live key to its user and touches last_used_at at most once a minute", async () => {
    const { token, key } = await createKey();
    const resolved = await resolveApiKey(ctx.db, token);
    expect(resolved?.user.email).toBe("admin@example.com");
    expect(resolved?.key.id).toBe(key.id);
    const first = await value<string>(ctx.db`SELECT last_used_at AS v FROM api_keys WHERE id = ${key.id}`);
    expect(first).not.toBeNull();
    await resolveApiKey(ctx.db, token);
    expect(await value(ctx.db`SELECT last_used_at AS v FROM api_keys WHERE id = ${key.id}`)).toBe(first);
    await ctx.db`UPDATE api_keys SET last_used_at = now() - interval '2 minutes' WHERE id = ${key.id}`;
    await resolveApiKey(ctx.db, token);
    expect(Date.parse(await value<string>(ctx.db`SELECT last_used_at AS v FROM api_keys WHERE id = ${key.id}`))).toBeGreaterThanOrEqual(
      Date.parse(first),
    );
    expect((await listKeys())[0]!.lastUsedAt).not.toBeNull();
  });

  it("returns null for unknown, revoked, expired and deactivated users' keys", async () => {
    expect(await resolveApiKey(ctx.db, "psk_nope")).toBeNull();
    expect(await resolveApiKey(ctx.db, "not-a-key")).toBeNull();

    const revoked = await createKey({ name: "Revoked" });
    await req("DELETE", `/api/auth/me/api-keys/${revoked.key.id}`);
    expect(await resolveApiKey(ctx.db, revoked.token)).toBeNull();

    const expired = await createKey({ name: "Expired", expiresInDays: 30 });
    await ctx.db`UPDATE api_keys SET expires_at = now() - interval '1 second' WHERE id = ${expired.key.id}`;
    expect(await resolveApiKey(ctx.db, expired.token)).toBeNull();

    const sam = await createUser(ctx, "sam@example.com");
    const samKey = await createKey({ name: "Sam's" }, sam.cookie);
    expect(await resolveApiKey(ctx.db, samKey.token)).not.toBeNull();
    expect((await req("PATCH", `/api/users/${sam.id}`, { isActive: false })).statusCode).toBe(200);
    expect(await resolveApiKey(ctx.db, samKey.token)).toBeNull();
  });

  it("authenticateApiKey throws 401 without a valid key", async () => {
    const app = Fastify();
    await app.register(rateLimit, { global: false });
    app.post("/mcp", API_KEY_RATE_LIMIT, async (r) => {
      const { user, key } = await authenticateApiKey(r, ctx.db);
      return { userId: user.id, keyId: key.id };
    });
    const { token, key } = await createKey();
    expect((await app.inject({ method: "POST", url: "/mcp" })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/mcp", headers: bearer("psk_unknown") })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/mcp", headers: { authorization: "Basic abc" } })).statusCode).toBe(401);
    const ok = await app.inject({ method: "POST", url: "/mcp", headers: bearer(token) });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ userId: (await adminUser()).id, keyId: key.id });
    expect(ok.headers["x-ratelimit-limit"]).toBe("120");
    await app.close();
  });
});

describe("admin revoke-all", () => {
  it("revokes all of a user's active keys; only for system admins", async () => {
    const sam = await createUser(ctx, "sam@example.com");
    const other = await createUser(ctx, "other@example.com");
    await createKey({ name: "One" }, sam.cookie);
    await createKey({ name: "Two" }, sam.cookie);
    await createKey({ name: "Mine" });

    expect((await req("DELETE", `/api/users/${sam.id}/api-keys`, undefined, other.cookie)).statusCode).toBe(403);
    expect((await req("DELETE", `/api/users/${sam.id}/api-keys`, undefined, sam.cookie)).statusCode).toBe(403);
    expect(await listKeys(sam.cookie)).toHaveLength(2);

    const res = await req("DELETE", `/api/users/${sam.id}/api-keys`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ revoked: 2 });
    expect(await listKeys(sam.cookie)).toEqual([]);
    expect(await listKeys()).toHaveLength(1);
    expect((await req("DELETE", `/api/users/${sam.id}/api-keys`)).json()).toEqual({ revoked: 0 });
    expect((await req("DELETE", "/api/users/9999/api-keys")).statusCode).toBe(404);
  });
});

describe("audit attribution", () => {
  it("records the key on rows written inside runWithApiKey, and the log names it after revocation", async () => {
    const pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
    const phaseId = ((await req("GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO).phases[0]!.id;
    const task = ((await req("POST", `/api/projects/${pid}/tasks`, { phaseId, title: "Build it" })).json() as { task: TaskDTO }).task;
    const { key } = await createKey();
    const user = await adminUser();

    expect(currentApiKeyId()).toBeNull();
    await runWithApiKey(key.id, async () => {
      expect(currentApiKeyId()).toBe(key.id);
      await updateTask(ctx.db, user, task.id, { status: "review" });
    });
    expect(currentApiKeyId()).toBeNull();
    // An app request afterwards carries no key.
    await req("PATCH", `/api/tasks/${task.id}`, { title: "Build it now" });

    const keyed = await column<number | null>(ctx.db`SELECT api_key_id AS v FROM audit_log WHERE entity_type = 'task' ORDER BY id`);
    expect(keyed).toEqual([null, key.id, null]);

    await req("DELETE", `/api/auth/me/api-keys/${key.id}`);
    const log = (await req("GET", `/api/tasks/${task.id}/activity`)).json() as ActivityPageDTO;
    expect(log.entries.map((e) => e.viaKey)).toEqual([null, "Claude desktop", null]);
    expect(activityText(log.entries[1]!, { perspective: "task" })).toBe("Ada Admin moved it to Review via “Claude desktop”");
  });

  it("an undo from the app carries no key", async () => {
    const pid = await createProject(ctx, ctx.admin, "Alpha", "2030-01-07", "2030-03-29");
    const phaseId = ((await req("GET", `/api/projects/${pid}/phases`)).json() as PhaseListDTO).phases[0]!.id;
    const task = ((await req("POST", `/api/projects/${pid}/tasks`, { phaseId, title: "Build it" })).json() as { task: TaskDTO }).task;
    const { key } = await createKey();
    const result = await runWithApiKey(key.id, async () => updateTask(ctx.db, await adminUser(), task.id, { status: "done" }));
    const undo = await req("POST", `/api/audit/batches/${result.batchId}/undo`, {});
    expect(undo.statusCode).toBeLessThan(300);
    const undoBatch = (undo.json() as { batchId: string }).batchId;
    const keys = await column<number | null>(ctx.db`SELECT api_key_id AS v FROM audit_log WHERE batch_id = ${undoBatch}`);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every((k) => k === null)).toBe(true);
  });
});
