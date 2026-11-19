import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import type { DB } from "../db/postgres.js";
import type { ApiKeyRow } from "../services/apiKeyService.js";
import type { UserRow } from "../services/authService.js";

/**
 * The MCP server's tools. A tool is a name, a one-line description, a Zod input
 * schema (its JSON Schema is built from it for `tools/list`), whether it only reads, and a handler
 * that calls the same service functions as the REST routes, as the key's user. Access checks live
 * in those services, never here.
 *
 * Adding a tool: write it with `defineTool` in a module (`readTools.ts` for reads; write tools go
 * in their own module with `readOnly: false`) and add it to the list in `tools.ts`.
 */

/** What a tool handler runs with: the key's user, read from the database on this call. */
export interface ToolContext {
  db: DB;
  config: Config;
  /** The user the API key belongs to; every service call runs as them. */
  user: UserRow;
  /** The key the call came through (`key.read_only`, `key.id` for confirmation tokens). */
  key: ApiKeyRow;
  log: FastifyBaseLogger;
}

/** A content block a tool result may carry after its text: more text, or an image (base64). */
export type ContentBlock = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/**
 * A handler's result when the default (the value as `structuredContent`, and the same value as JSON
 * text) isn't enough: custom `text` for the model to read, `content` blocks that follow it (such as
 * images), or `isError` for a refusal that isn't an HttpError. A write tool's "approval required"
 * summary is an ordinary (non-error) result, so it returns its summary as a plain object, or a
 * `ToolResult` when it wants a readable `text`.
 */
export class ToolResult {
  constructor(
    readonly structured: Record<string, unknown>,
    readonly options: { text?: string; content?: ContentBlock[]; isError?: boolean } = {},
  ) {}
}

export interface ToolDefinition<S extends z.ZodType> {
  /** snake_case, unique. */
  name: string;
  /** One line: what the tool does, for the model choosing it. */
  description: string;
  /** Validates the call's `arguments`; also the source of the tool's JSON Schema. */
  input: S;
  /** Read tools are the only ones a read-only key lists or may call. */
  readOnly: boolean;
  /**
   * Runs the tool. Throw the app's `HttpError` (or let a service throw it) to refuse: the client
   * gets the same message the app shows, as an `isError` result. Return any JSON-serialisable
   * object (an array or primitive is wrapped as `{ result }`), or a `ToolResult`.
   */
  handler: (ctx: ToolContext, input: z.output<S>) => Promise<unknown>;
}

/** A tool with its input type erased, as the registry holds it. */
export interface Tool {
  name: string;
  description: string;
  input: z.ZodType;
  readOnly: boolean;
  handler: (ctx: ToolContext, input: unknown) => Promise<unknown>;
}

export function defineTool<S extends z.ZodType>(tool: ToolDefinition<S>): Tool {
  return tool as unknown as Tool;
}

const TOOL_NAME = /^[a-z][a-z0-9_]*$/;

/** The JSON Schema `tools/list` shows for a tool's input. */
export function inputJsonSchema(tool: Tool): Record<string, unknown> {
  const { $schema: _ignored, ...schema } = z.toJSONSchema(tool.input, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  return schema;
}

export class ToolRegistry {
  private readonly tools = new Map<string, Tool>();

  constructor(tools: readonly Tool[]) {
    for (const tool of tools) {
      if (!TOOL_NAME.test(tool.name)) throw new Error(`MCP tool name must be snake_case: ${tool.name}`);
      if (this.tools.has(tool.name)) throw new Error(`Duplicate MCP tool: ${tool.name}`);
      this.tools.set(tool.name, tool);
    }
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  /** The tools a key may see: every tool, or only the read tools for a read-only key. */
  list(readOnlyKey: boolean): Tool[] {
    return [...this.tools.values()].filter((t) => t.readOnly || !readOnlyKey);
  }
}
