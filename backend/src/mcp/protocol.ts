import { ZodError } from "zod";
import { HttpError } from "../errors.js";
import { runWithApiKey } from "../services/requestContext.js";
import { inputJsonSchema, ToolResult, type ContentBlock, type ToolContext, type ToolRegistry } from "./registry.js";

/**
 * JSON-RPC 2.0 for MCP, hand-rolled: the server is stateless and only answers
 * `initialize`, `ping`, `tools/list` and `tools/call`; notifications are accepted and ignored.
 */

/** Newest first; an `initialize` asking for another version gets the newest. */
export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;

type Id = string | number | null;

export type JsonRpcResponse =
  | { jsonrpc: "2.0"; id: Id; result: unknown }
  | { jsonrpc: "2.0"; id: Id; error: { code: number; message: string; data?: unknown } };

export function rpcError(id: Id, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

export interface ServerInfo {
  name: string;
  version: string;
  instructions: string;
}

export interface CallToolResult {
  content: ContentBlock[];
  structuredContent: Record<string, unknown>;
  isError?: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Postgres SQLSTATEs for input it can't take; the app answers these with "Invalid request". */
const INVALID_INPUT = new Set(["22P02", "22003", "22007", "22008"]);

function errorResult(message: string, extra: Record<string, unknown> = {}): CallToolResult {
  return { content: [{ type: "text", text: message }], structuredContent: { error: message, ...extra }, isError: true };
}

function zodMessage(err: ZodError): string {
  const issue = err.issues[0];
  if (!issue) return "Invalid request";
  return issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message;
}

/**
 * A refusal or failure as a tool result. The app's own errors keep their message (what the app
 * shows); anything unexpected is logged and reported generically, as the REST API does.
 */
function toErrorResult(err: unknown, ctx: ToolContext, toolName: string): CallToolResult {
  if (err instanceof HttpError) {
    return errorResult(err.message, {
      status: err.statusCode,
      ...(err.code ? { code: err.code } : {}),
      ...(err.details !== undefined ? { details: err.details } : {}),
    });
  }
  if (err instanceof ZodError) return errorResult(zodMessage(err), { status: 400 });
  if (INVALID_INPUT.has((err as { code?: string }).code ?? "")) return errorResult("Invalid request", { status: 400 });
  ctx.log.error({ err, tool: toolName }, "MCP tool failed");
  return errorResult("Something went wrong", { status: 500 });
}

function toSuccessResult(value: unknown): CallToolResult {
  if (value instanceof ToolResult) {
    return {
      content: [{ type: "text", text: value.options.text ?? JSON.stringify(value.structured) }, ...(value.options.content ?? [])],
      structuredContent: value.structured,
      ...(value.options.isError ? { isError: true } : {}),
    };
  }
  const structured = isObject(value) ? value : { result: value ?? null };
  return { content: [{ type: "text", text: JSON.stringify(structured) }], structuredContent: structured };
}

export const READ_ONLY_KEY_MESSAGE = "This API key is read only, so it can't make changes";

/**
 * Runs one `tools/call`. Returns a JSON-RPC error only for a malformed call or an unknown tool;
 * everything the tool itself refuses comes back as an `isError` result the model can read.
 */
export async function callTool(registry: ToolRegistry, ctx: ToolContext, params: unknown): Promise<CallToolResult | { rpcError: [number, string] }> {
  if (!isObject(params) || typeof params.name !== "string") return { rpcError: [INVALID_PARAMS, "params.name is required"] };
  const args = params.arguments ?? {};
  if (!isObject(args)) return { rpcError: [INVALID_PARAMS, "params.arguments must be an object"] };
  const tool = registry.get(params.name);
  if (!tool) return { rpcError: [INVALID_PARAMS, `Unknown tool: ${params.name}`] };
  if (!tool.readOnly && ctx.key.read_only) return errorResult(READ_ONLY_KEY_MESSAGE, { status: 403 });

  const parsed = tool.input.safeParse(args);
  if (!parsed.success) return errorResult(zodMessage(parsed.error), { status: 400 });
  try {
    // Every audit row the call writes records the key (activity logs show "via “Key”").
    return toSuccessResult(await runWithApiKey(ctx.key.id, () => tool.handler(ctx, parsed.data)));
  } catch (err) {
    return toErrorResult(err, ctx, tool.name);
  }
}

/**
 * Handles one JSON-RPC message. Returns null when there is nothing to answer: a notification, or
 * a response the client sent.
 */
export async function handleMessage(registry: ToolRegistry, ctx: ToolContext, info: ServerInfo, message: unknown): Promise<JsonRpcResponse | null> {
  if (!isObject(message) || message.jsonrpc !== "2.0") {
    const id = isObject(message) && (typeof message.id === "string" || typeof message.id === "number") ? message.id : null;
    return rpcError(id, INVALID_REQUEST, "Not a JSON-RPC 2.0 message");
  }
  if (message.method === undefined) {
    // A response (to a request this server never sends): nothing to answer.
    if ("result" in message || "error" in message) return null;
    return rpcError(null, INVALID_REQUEST, "Missing method");
  }
  if (typeof message.method !== "string") return rpcError(null, INVALID_REQUEST, "method must be a string");
  if (!("id" in message)) return null; // A notification (notifications/initialized and the like).
  const id = message.id;
  if (typeof id !== "string" && typeof id !== "number") return rpcError(null, INVALID_REQUEST, "id must be a string or a number");
  const params = message.params;
  if (params !== undefined && !isObject(params) && !Array.isArray(params)) return rpcError(id, INVALID_REQUEST, "params must be an object");

  switch (message.method) {
    case "initialize": {
      const requested = isObject(params) ? params.protocolVersion : undefined;
      const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly unknown[]).includes(requested)
        ? (requested as string)
        : SUPPORTED_PROTOCOL_VERSIONS[0];
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: info.name, version: info.version },
          instructions: info.instructions,
        },
      };
    }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: registry.list(ctx.key.read_only).map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: inputJsonSchema(tool),
            annotations: { readOnlyHint: tool.readOnly, destructiveHint: false, openWorldHint: false },
          })),
        },
      };
    case "tools/call": {
      const result = await callTool(registry, ctx, params);
      if ("rpcError" in result) return rpcError(id, result.rpcError[0], result.rpcError[1]);
      return { jsonrpc: "2.0", id, result };
    }
    default:
      return rpcError(id, METHOD_NOT_FOUND, `Method not found: ${message.method}`);
  }
}
