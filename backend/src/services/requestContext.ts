import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Per-call context that services read without it being threaded through their signatures
 *. While an MCP call runs inside `runWithApiKey`, every audit row it writes records
 * the key it came through (`audit_log.api_key_id`), so the activity logs can say "via “Key”".
 * Work outside it (the app's own requests, undo from the app, background jobs) has no key.
 */
const apiKeyContext = new AsyncLocalStorage<number>();

/** Runs `fn` as a call made through API key `apiKeyId`; everything it awaits sees the key. */
export function runWithApiKey<T>(apiKeyId: number, fn: () => T): T {
  return apiKeyContext.run(apiKeyId, fn);
}

/** The API key the current call came through, or null for the app's own requests. */
export function currentApiKeyId(): number | null {
  return apiKeyContext.getStore() ?? null;
}

/**
 * The signed-in user a request runs for, so DTOs that differ per user (a task's
 * `hasUnreadComments`) can be built deep inside services without threading the user through every
 * signature. `registerAuth` opens a scope for each request and sets the viewer once the session
 * resolves; the MCP endpoint sets the key's user. Outside a request (background jobs, direct
 * service calls in tests) there is no viewer and per-user fields take their neutral value.
 */
interface ViewerScope {
  userId: number | null;
  /** The browser tab the request came from (`X-Powerscape-Client`), or null (MCP, jobs, tests). */
  clientId: string | null;
}

const viewerContext = new AsyncLocalStorage<ViewerScope>();

/** Runs `fn` in a fresh request scope with no viewer yet (Fastify's onRequest calls `done` inside it). */
export function runInRequestScope<T>(fn: () => T): T {
  return viewerContext.run({ userId: null, clientId: null }, fn);
}

/** Records the signed-in user of the current request scope (no-op outside one). */
export function setViewer(userId: number): void {
  const scope = viewerContext.getStore();
  if (scope) scope.userId = userId;
}

/** Runs `fn` with `userId` as the viewer, whatever the surrounding scope says. */
export function runAsViewer<T>(userId: number, fn: () => T): T {
  return viewerContext.run({ userId, clientId: null }, fn);
}

/** The user the current request runs for, or null outside a signed-in request. */
export function currentViewerId(): number | null {
  return viewerContext.getStore()?.userId ?? null;
}

/** The header a browser tab sends its id in, on every API request. */
export const CLIENT_ID_HEADER = "x-powerscape-client";

/** A tab id is a short token the client made up; anything else is ignored. */
const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** Parses a client id from a header or query value, or null when it is missing or malformed. */
export function parseClientId(value: unknown): string | null {
  return typeof value === "string" && CLIENT_ID.test(value) ? value : null;
}

/** Records the browser tab the current request came from (no-op outside a request scope). */
export function setClientId(clientId: string | null): void {
  const scope = viewerContext.getStore();
  if (scope) scope.clientId = clientId;
}

/**
 * The browser tab the current request came from, so a change can skip the one tab that made it
 * (it already refetched) and reach every other, including the same user's other tabs. Null for
 * MCP calls and background work, whose changes reach every viewer.
 */
export function currentClientId(): string | null {
  return viewerContext.getStore()?.clientId ?? null;
}
