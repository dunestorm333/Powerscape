import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { UserRow } from "../src/services/authService.js";
import { handleMessage, READ_ONLY_KEY_MESSAGE, SUPPORTED_PROTOCOL_VERSIONS } from "../src/mcp/protocol.js";
import { defineTool, ToolRegistry, ToolResult, type ToolContext } from "../src/mcp/registry.js";
import { SERVER_INFO } from "../src/mcp/server.js";
import { readTools } from "../src/mcp/readTools.js";
import { ALL_TOOLS } from "../src/mcp/tools.js";
import type { ApiKeyRow } from "../src/services/apiKeyService.js";
import { conflict } from "../src/errors.js";
import { z } from "zod";
import { as, createApiKey, createUser, mcp, setup, type TestContext } from "./helpers.js";

let ctx: TestContext;
let token: string;

const rpc = (method: string, params?: unknown, id: number | string = 1) => ({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });

beforeEach(async () => {
  ctx = await setup();
  token = await createApiKey(ctx, ctx.admin);
});
afterEach(async () => {
  await ctx.app.close();
});

describe("the MCP endpoint", () => {
  it("initializes, pings and lists tools", async () => {
    const init = await mcp(ctx, token, rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }));
    expect(init.statusCode).toBe(200);
    expect(init.headers["content-type"]).toMatch(/application\/json/);
    expect(init.json()).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "powerscape", version: expect.any(String) },
        instructions: expect.any(String),
      },
    });
    // The client's version when supported, else the newest.
    const older = await mcp(ctx, token, rpc("initialize", { protocolVersion: "2025-03-26" }));
    expect(older.json().result.protocolVersion).toBe("2025-03-26");
    const unknown = await mcp(ctx, token, rpc("initialize", { protocolVersion: "1999-01-01" }));
    expect(unknown.json().result.protocolVersion).toBe(SUPPORTED_PROTOCOL_VERSIONS[0]);

    const initialized = await mcp(ctx, token, { jsonrpc: "2.0", method: "notifications/initialized" });
    expect(initialized.statusCode).toBe(202);
    expect(initialized.body).toBe("");

    const ping = await mcp(ctx, token, rpc("ping", undefined, "p"), { "mcp-protocol-version": "2025-06-18" });
    expect(ping.json()).toEqual({ jsonrpc: "2.0", id: "p", result: {} });

    const list = await mcp(ctx, token, rpc("tools/list"));
    const tools = list.json().result.tools as { name: string; description: string; inputSchema: { type: string }; annotations: { readOnlyHint: boolean } }[];
    expect(tools.map((t) => t.name).sort()).toEqual(ALL_TOOLS.map((t) => t.name).sort());
    for (const tool of tools) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(tool.description).not.toContain("\n");
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.inputSchema).not.toHaveProperty("$schema");
    }
    expect(tools.find((t) => t.name === "list_tasks")!.inputSchema).toMatchObject({
      properties: { projectId: { type: "integer" }, limit: { type: "integer", maximum: 200 } },
    });
  });

  it("answers JSON-RPC errors, batches and responses", async () => {
    const bad = await mcp(ctx, token, "{not json");
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ id: null, error: { code: -32700 } });

    expect((await mcp(ctx, token, { id: 1, method: "ping" })).json().error.code).toBe(-32600);
    expect((await mcp(ctx, token, rpc("resources/list"))).json()).toMatchObject({ id: 1, error: { code: -32601 } });
    expect((await mcp(ctx, token, rpc("tools/call", { name: "no_such_tool" }))).json()).toMatchObject({ error: { code: -32602 } });
    expect((await mcp(ctx, token, rpc("tools/call", {}))).json()).toMatchObject({ error: { code: -32602 } });
    expect((await mcp(ctx, token, rpc("tools/call", { name: "whoami", arguments: [] }))).json()).toMatchObject({ error: { code: -32602 } });
    expect((await mcp(ctx, token, [])).json()).toMatchObject({ error: { code: -32600 } });

    const batch = await mcp(ctx, token, [rpc("ping", undefined, 1), { jsonrpc: "2.0", method: "notifications/initialized" }, rpc("nope", undefined, 2)]);
    expect(batch.json()).toEqual([
      { jsonrpc: "2.0", id: 1, result: {} },
      { jsonrpc: "2.0", id: 2, error: { code: -32601, message: "Method not found: nope" } },
    ]);
    // Only notifications or responses: nothing to answer.
    expect((await mcp(ctx, token, [{ jsonrpc: "2.0", method: "notifications/cancelled" }])).statusCode).toBe(202);
    expect((await mcp(ctx, token, { jsonrpc: "2.0", id: 9, result: {} })).statusCode).toBe(202);

    const version = await mcp(ctx, token, rpc("ping"), { "mcp-protocol-version": "1999-01-01" });
    expect(version.statusCode).toBe(400);

    // The body is read as JSON whatever its content type says.
    const plain = await ctx.app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${token}`, "content-type": "text/plain" }, payload: JSON.stringify(rpc("ping")) });
    expect(plain.json()).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    const empty = await ctx.app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${token}` } });
    expect(empty.json()).toMatchObject({ error: { code: -32700 } });
  });

  it("returns tool results as text and structured content, and invalid arguments as tool errors", async () => {
    const res = (await mcp(ctx, token, rpc("tools/call", { name: "whoami" }))).json().result;
    expect(res.isError).toBeUndefined();
    expect(res.structuredContent).toMatchObject({ user: { displayName: "Ada Admin", systemRole: "global_admin" }, key: { name: "Claude desktop", readOnly: false } });
    expect(JSON.parse(res.content[0].text)).toEqual(res.structuredContent);

    const invalid = (await mcp(ctx, token, rpc("tools/call", { name: "get_task", arguments: { taskId: "x" } }))).json().result;
    expect(invalid.isError).toBe(true);
    expect(invalid.content[0].text).toMatch(/^taskId: /);
    const extra = (await mcp(ctx, token, rpc("tools/call", { name: "whoami", arguments: { surprise: 1 } }))).json().result;
    expect(extra.isError).toBe(true);
  });

  it("answers 405 to GET and DELETE: there is no SSE stream or session", async () => {
    for (const method of ["GET", "DELETE"] as const) {
      const res = await ctx.app.inject({ method, url: "/mcp", headers: { authorization: `Bearer ${token}` } });
      expect(res.statusCode).toBe(405);
      expect(res.headers.allow).toBe("POST");
    }
  });

  it("accepts a request with no Origin, refuses a foreign Origin", async () => {
    expect((await mcp(ctx, token, rpc("ping"))).statusCode).toBe(200);
    expect((await mcp(ctx, token, rpc("ping"), { origin: "http://localhost:8080" })).statusCode).toBe(200);
    expect((await mcp(ctx, token, rpc("ping"), { origin: "https://evil.example" })).statusCode).toBe(403);
  });
});

describe("key authentication", () => {
  const expect401 = async (res: Awaited<ReturnType<typeof mcp>>) => {
    expect(res.statusCode).toBe(401);
    expect(res.headers["www-authenticate"]).toMatch(/^Bearer/);
    expect(res.json()).toMatchObject({ jsonrpc: "2.0", id: null, error: { message: expect.any(String) } });
    expect(res.headers["set-cookie"]).toBeUndefined();
  };

  it("refuses a missing, unknown, revoked or expired key, and one whose user is deactivated", async () => {
    await expect401(await mcp(ctx, null, rpc("ping")));
    await expect401(await mcp(ctx, "psk_unknown", rpc("ping")));
    await expect401(await mcp(ctx, "not-a-key", rpc("ping")));

    const revoked = await createApiKey(ctx, ctx.admin, { name: "Revoked" });
    const [row] = await ctx.db<{ id: number }[]>`SELECT id FROM api_keys WHERE name = 'Revoked'`;
    expect((await as(ctx, ctx.admin, { method: "DELETE", url: `/api/auth/me/api-keys/${row!.id}` })).statusCode).toBe(204);
    await expect401(await mcp(ctx, revoked, rpc("ping")));

    const expired = await createApiKey(ctx, ctx.admin, { name: "Expired" });
    await ctx.db`UPDATE api_keys SET expires_at = now() - interval '1 minute' WHERE name = 'Expired'`;
    await expect401(await mcp(ctx, expired, rpc("ping")));

    const sam = await createUser(ctx, "sam@example.com");
    const samKey = await createApiKey(ctx, sam.cookie);
    expect((await mcp(ctx, samKey, rpc("ping"))).statusCode).toBe(200);
    expect((await as(ctx, ctx.admin, { method: "PATCH", url: `/api/users/${sam.id}`, payload: { isActive: false } })).statusCode).toBe(200);
    await expect401(await mcp(ctx, samKey, rpc("ping")));
  });

  it("ignores the session cookie: a signed-in browser alone gets 401, and no cookie is ever set", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/mcp",
      headers: { cookie: ctx.admin, "content-type": "application/json" },
      payload: JSON.stringify(rpc("tools/call", { name: "whoami" })),
    });
    await expect401(res);

    const withKey = await ctx.app.inject({
      method: "POST",
      url: "/mcp",
      headers: { cookie: ctx.admin, authorization: `Bearer ${token}`, "content-type": "application/json" },
      payload: JSON.stringify(rpc("tools/call", { name: "whoami" })),
    });
    expect(withKey.statusCode).toBe(200);
    expect(withKey.headers["set-cookie"]).toBeUndefined();
  });

  it("reads the user afresh on every call", async () => {
    const sam = await createUser(ctx, "sam@example.com");
    const samKey = await createApiKey(ctx, sam.cookie);
    const role = async () => (await mcp(ctx, samKey, rpc("tools/call", { name: "whoami" }))).json().result.structuredContent.user.systemRole;
    expect(await role()).toBe("member");
    // One Global Admin at a time: the role moves from the bootstrap admin to Sam.
    await ctx.db`UPDATE users SET system_role = 'member' WHERE system_role = 'global_admin'`;
    await ctx.db`UPDATE users SET system_role = 'global_admin' WHERE id = ${sam.id}`;
    expect(await role()).toBe("global_admin");
  });
});

describe("read-only keys", () => {
  // A stand-in write tool keeps this registry test independent of the real ones (tests/mcpWrite.test.ts).
  const fakeWrite = defineTool({
    name: "rename_thing",
    description: "A test write tool.",
    input: z.object({ name: z.string() }).strict(),
    readOnly: false,
    handler: async (_ctx, { name }) => ({ renamed: name }),
  });
  const refusing = defineTool({
    name: "refuse_thing",
    description: "A test tool that refuses.",
    input: z.object({}).strict(),
    readOnly: true,
    handler: async () => {
      throw conflict("These phases are already linked", undefined, "linked");
    },
  });
  const approval = defineTool({
    name: "approve_thing",
    description: "A test tool that asks for approval.",
    input: z.object({}).strict(),
    readOnly: false,
    handler: async () => new ToolResult({ approvalRequired: true, confirmation: "abc" }, { text: "Ask the user first" }),
  });
  const crashing = defineTool({
    name: "crash_thing",
    description: "A test tool that fails unexpectedly.",
    input: z.object({}).strict(),
    readOnly: true,
    handler: async () => {
      throw new Error("secret internals");
    },
  });
  const registry = new ToolRegistry([...readTools, fakeWrite, refusing, approval, crashing]);
  const logged: unknown[] = [];
  const context = async (readOnly: boolean): Promise<ToolContext> => {
    const [user] = await ctx.db<UserRow[]>`SELECT * FROM users WHERE email = 'admin@example.com'`;
    const key = { id: 1, user_id: user!.id, name: "k", read_only: readOnly } as ApiKeyRow;
    const log = { error: (...args: unknown[]) => logged.push(args) } as unknown as ToolContext["log"];
    return { db: ctx.db, config: {} as ToolContext["config"], user: user!, key, log };
  };
  const send = async (readOnly: boolean, method: string, params?: unknown) =>
    (await handleMessage(registry, await context(readOnly), SERVER_INFO, rpc(method, params))) as { result: any };

  it("lists only read tools to a read-only key and refuses a write tool", async () => {
    const names = (r: { result: { tools: { name: string }[] } }) => r.result.tools.map((t) => t.name);
    expect(names(await send(false, "tools/list"))).toContain("rename_thing");
    expect(names(await send(true, "tools/list"))).not.toContain("rename_thing");
    expect(names(await send(true, "tools/list"))).toContain("whoami");

    const refused = await send(true, "tools/call", { name: "rename_thing", arguments: { name: "x" } });
    expect(refused.result).toMatchObject({ isError: true, content: [{ type: "text", text: READ_ONLY_KEY_MESSAGE }] });
    const allowed = await send(false, "tools/call", { name: "rename_thing", arguments: { name: "x" } });
    expect(allowed.result).toMatchObject({ structuredContent: { renamed: "x" } });
    expect(allowed.result.isError).toBeUndefined();
  });

  it("returns the app's message for its errors, a generic one for anything else, and custom results as given", async () => {
    const refused = await send(false, "tools/call", { name: "refuse_thing" });
    expect(refused.result).toEqual({
      content: [{ type: "text", text: "These phases are already linked" }],
      structuredContent: { error: "These phases are already linked", status: 409, code: "linked" },
      isError: true,
    });
    const crashed = await send(false, "tools/call", { name: "crash_thing" });
    expect(crashed.result).toMatchObject({ isError: true, content: [{ text: "Something went wrong" }] });
    expect(JSON.stringify(crashed.result)).not.toContain("secret");
    expect(logged).toHaveLength(1);

    const asked = await send(false, "tools/call", { name: "approve_thing" });
    expect(asked.result).toEqual({
      content: [{ type: "text", text: "Ask the user first" }],
      structuredContent: { approvalRequired: true, confirmation: "abc" },
    });
  });

  it("rejects badly named or duplicate tools", () => {
    expect(() => new ToolRegistry([fakeWrite, fakeWrite])).toThrow(/Duplicate/);
    expect(() => new ToolRegistry([{ ...fakeWrite, name: "Bad-Name" }])).toThrow(/snake_case/);
  });
});
