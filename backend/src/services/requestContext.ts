import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Per-call context that services read without it being threaded through their signatures
 * (Phase 6.16). While an MCP call runs inside `runWithApiKey`, every audit row it writes records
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
 * The signed-in user a request runs for (Phase 6.17), so DTOs that differ per user (a task's
 * `hasUnreadComments`) can be built deep inside services without threading the user through every
 * signature. `registerAuth` opens a scope for each request and sets the viewer once the session
 * resolves; the MCP endpoint sets the key's user. Outside a request (background jobs, direct
 * service calls in tests) there is no viewer and per-user fields take their neutral value.
 */
interface ViewerScope {
  userId: number | null;
}

const viewerContext = new AsyncLocalStorage<ViewerScope>();

/** Runs `fn` in a fresh request scope with no viewer yet (Fastify's onRequest calls `done` inside it). */
export function runInRequestScope<T>(fn: () => T): T {
  return viewerContext.run({ userId: null }, fn);
}

/** Records the signed-in user of the current request scope (no-op outside one). */
export function setViewer(userId: number): void {
  const scope = viewerContext.getStore();
  if (scope) scope.userId = userId;
}

/** Runs `fn` with `userId` as the viewer, whatever the surrounding scope says. */
export function runAsViewer<T>(userId: number, fn: () => T): T {
  return viewerContext.run({ userId }, fn);
}

/** The user the current request runs for, or null outside a signed-in request. */
export function currentViewerId(): number | null {
  return viewerContext.getStore()?.userId ?? null;
}
