import { commentReadTools, commentWriteTools } from "./commentTools.js";
import { imageTools } from "./imageTools.js";
import { readTools } from "./readTools.js";
import { ToolRegistry, type Tool } from "./registry.js";
import { taskWriteTools } from "./taskWriteTools.js";
import { writeTools } from "./writeTools.js";

/**
 * Every tool the MCP server offers: the read tools, then the write tools
 * (`readOnly: false`), which a read-only key never lists or runs.
 *
 * Never add tools for users, invitations, password resets, workspace settings, SSO, a project's
 * members, API keys, permanent deletes, Eliminate or undo (tests/mcpTools.test.ts checks).
 */
export const ALL_TOOLS: readonly Tool[] = [...readTools, ...commentReadTools, ...imageTools, ...writeTools, ...taskWriteTools, ...commentWriteTools];

export const defaultRegistry = new ToolRegistry(ALL_TOOLS);
