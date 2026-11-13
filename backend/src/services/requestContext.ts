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
