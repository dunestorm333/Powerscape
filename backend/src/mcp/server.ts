import { readFileSync } from "node:fs";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { Config } from "../config.js";
import type { DB } from "../db/postgres.js";
import { HttpError } from "../errors.js";
import { API_KEY_RATE_LIMIT, authenticateApiKey, bearerToken } from "../middleware/apiKeyAuth.js";
import { setViewer } from "../services/requestContext.js";
import {
  handleMessage,
  INVALID_REQUEST,
  PARSE_ERROR,
  rpcError,
  SUPPORTED_PROTOCOL_VERSIONS,
  type JsonRpcResponse,
  type ServerInfo,
} from "./protocol.js";
import type { ToolContext, ToolRegistry } from "./registry.js";
import { defaultRegistry } from "./tools.js";

/** The path of the MCP endpoint, on the app's own server and port. */
export const MCP_PATH = "/mcp";

/** The backend's version (backend/package.json, which ships in the Docker image beside dist/). */
const VERSION = (() => {
  try {
    return (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version;
  } catch {
    return "0.0.0";
  }
})();

const INSTRUCTIONS = [
  "Powerscape is a project roadmap and task tracker: projects have phases, phases hold tasks (with one level of sub-tasks).",
  "Every tool acts as the API key's user and sees only what that user can see in the app.",
  "Results carry ids and names; pass the ids (projectId, phaseId, taskId, tagId, userId) to other tools.",
  "Lists are paged: pass a result's nextOffset as offset (or nextCursor as before) for the next page.",
  "Nothing is ever deleted: tasks, phases (with their tasks) and projects are archived and can be restored.",
  "Changes to tasks or sub-tasks owned by another user are never applied on the first call: the tool changes nothing and returns approvalRequired with a summary grouped by owner and a confirmation token.",
  "Show that summary to the user and wait for their reply; only if they approve it, repeat the call with the same arguments plus confirmation.",
  "An approval the user gave before seeing the summary (\"no need to ask\") does not count. Tokens are single-use and expire after 10 minutes.",
  "Through MCP, only a project's owner, a project admin or a system admin can change project or phase start and end dates (moves, new phases, adding or removing phase dependencies); others can still call the preview tools.",
  "Moves that can auto-shift other projects or phases have a preview_* tool and an apply_* tool: preview first, tell the user what shifts (including other users' tasks), then apply.",
  "Save round trips: create_task takes sub-tasks and tags, create_tasks makes several tasks, update_task adds or removes tags (addTags, removeTags) with its other fields, update_tasks changes many tasks at once (the same change, or each its own), get_project's include returns phases and tasks, and get_task's includeComments returns comments.",
  "Tag names, on tasks and on projects (set_project_tags, create_project, update_project), are reused when they match an existing tag of that kind and otherwise create it, so there is no need to look tags up first. Owner, user filter and subscriber fields take \"me\" for the key's user.",
  "Task and sub-task descriptions are Markdown: use headings, bullet points, code blocks and formatting where they help, but not for a one-line item.",
  "When a task breaks down into separate steps or pieces of work, create them as sub-tasks (create_task's subtasks, or parentId) rather than as a - [ ] checklist in the description: sub-tasks have their own status, owner, description and comments, and show progress on the card. Keep checklists for small notes within one piece of work.",
  "A task can wait on other tasks or on a phase (set_task_blocker): get_task lists what it is blocked by and what it blocks, and it reads as blocked while any of those is open. Tasks move between boards with move_to_backlog, move_to_my_board, move_to_team_board and move_to_roadmap; a sub-task moved alone becomes a task of its own there. The Unscheduled board (get_team_board) also shows every project's unscheduled phases: move_on_team_board moves a task between its columns, across projects too, link_team_board_phase links one of its own columns to a project, and unlink_team_board_phase takes a project's column back off it.",
  "A task's detail is often in its sub-tasks: get_task returns each sub-task's description (lists flag hasDescription), so read them before summarising or working on a task.",
  "Images pasted into a task's description appear in get_task as /api/images/... links, which only the app can open; get_task_images returns them as images to look at.",
  "Comments: list_task_comments reads a task's comments — on a parent, the merged timeline of its own and its non-archived sub-tasks' comments, each entry naming the task it was written on — and add_task_comment posts one as the user (mentions by userId notify those people; ![task:<id>] tokens may reference tasks of the same project); a comment changes no task, so it needs no approval, and comments can't be edited or deleted here.",
].join(" ");

export const SERVER_INFO: ServerInfo = { name: "powerscape", version: VERSION, instructions: INSTRUCTIONS };

function sendUnauthorized(reply: FastifyReply, message: string, tokenSent: boolean) {
  return reply
    .code(401)
    .header("WWW-Authenticate", tokenSent ? 'Bearer realm="powerscape", error="invalid_token"' : 'Bearer realm="powerscape"')
    .send(rpcError(null, INVALID_REQUEST, message));
}

/**
 * The MCP endpoint: Streamable HTTP, stateless, JSON responses only. A client POSTs a
 * JSON-RPC message (or a batch) with `Authorization: Bearer psk_...` and gets the answer as JSON;
 * notifications get 202. There is no SSE stream, so GET and DELETE answer 405. The endpoint
 * authenticates by the key alone: the session cookie is ignored (see `registerAuth`) and no cookie
 * is ever set.
 */
export async function mcpRoutes(
  app: FastifyInstance,
  { config, db, registry = defaultRegistry }: { config: Config; db: DB; registry?: ToolRegistry },
): Promise<void> {
  await app.register(async (scope) => {
    // The body is parsed here rather than by Fastify, so malformed JSON gets a JSON-RPC parse
    // error, and only after the key is checked.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "string" }, (_req, body, done) => done(null, body));

    scope.post(MCP_PATH, API_KEY_RATE_LIMIT, async (req, reply) => {
      let auth: Awaited<ReturnType<typeof authenticateApiKey>>;
      try {
        auth = await authenticateApiKey(req, db);
      } catch (err) {
        if (err instanceof HttpError && err.statusCode === 401) return sendUnauthorized(reply, err.message, bearerToken(req) !== null);
        throw err;
      }
      // Per-user fields (unread comments) are built for the key's user.
      setViewer(auth.user.id);

      const version = req.headers["mcp-protocol-version"];
      if (typeof version === "string" && !(SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(version)) {
        return reply.code(400).send(rpcError(null, INVALID_REQUEST, `Unsupported MCP-Protocol-Version: ${version}`));
      }

      let body: unknown;
      try {
        body = JSON.parse(typeof req.body === "string" ? req.body : "");
      } catch {
        return reply.code(400).send(rpcError(null, PARSE_ERROR, "Parse error"));
      }

      const ctx: ToolContext = { db, config, user: auth.user, key: auth.key, log: req.log };
      let answer: JsonRpcResponse | JsonRpcResponse[] | null;
      if (Array.isArray(body)) {
        if (body.length === 0) return reply.code(400).send(rpcError(null, INVALID_REQUEST, "Empty batch"));
        const answers: JsonRpcResponse[] = [];
        for (const message of body) {
          const one = await handleMessage(registry, ctx, SERVER_INFO, message);
          if (one) answers.push(one);
        }
        answer = answers.length > 0 ? answers : null;
      } else {
        answer = await handleMessage(registry, ctx, SERVER_INFO, body);
      }
      if (answer === null) return reply.code(202).send();
      return reply.type("application/json").send(answer);
    });

    const notAllowed = async (_req: unknown, reply: FastifyReply) =>
      reply.code(405).header("Allow", "POST").send(rpcError(null, INVALID_REQUEST, "Method not allowed: this MCP server only accepts POST"));
    scope.get(MCP_PATH, notAllowed);
    scope.delete(MCP_PATH, notAllowed);

    // The server uses no OAuth: a client that looks for it after a 401 finds JSON, not the SPA.
    scope.get("/.well-known/*", async (_req, reply) => reply.code(404).send({ error: "Not found" }));
  });
}
