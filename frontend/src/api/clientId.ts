/*
 * This tab's id. Every API request carries it (`X-Powerscape-Client`) and so does the live
 * stream, so the server can leave a change out of only the tab that made it (that tab refetches
 * on its own) and tell every other one, including this user's other tabs, and every tab when the
 * change came from an MCP client.
 */

export const CLIENT_ID_HEADER = "X-Powerscape-Client";

function makeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export const CLIENT_ID = makeId();
