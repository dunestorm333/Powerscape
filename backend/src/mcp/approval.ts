import { createHash, randomBytes } from "node:crypto";
import { nowISO, type DB } from "../db/postgres.js";
import type { AuditRow } from "../services/auditService.js";
import { hashToken } from "../services/authService.js";
import type { TaskRow } from "../services/phaseService.js";
import { loadNames, type Ref } from "./shape.js";

/**
 * Other users' tasks need a separate approval (Phase 6.16). A write call that would change a task
 * or sub-task owned by another user is never applied on its first call: it changes nothing and
 * returns a summary of the affected tasks grouped by owner, plus a confirmation token. Only a
 * second, identical call carrying the token applies it.
 *
 * A token is random, stored hashed, single-use, belongs to the key that got it, expires after
 * `CONFIRMATION_TTL_MS`, and is bound to a hash of the tool, its arguments (without the token) and
 * the affected tasks with their owners at issue time. Reused, expired, another key's, another
 * call's, or one whose tasks changed hands since: refused, and a fresh summary and token returned.
 */

export const CONFIRMATION_TTL_MS = 10 * 60_000;
const TOKEN_PREFIX = "psc_";
/** Titles listed per owner in a summary; the count covers the rest. */
const TITLES_PER_OWNER = 5;

/** One task the call would change that another user owns. */
export interface AffectedTask {
  id: number;
  ownerId: number;
  title: string;
}

/** Task columns that only record bookkeeping: a sibling shuffled up or down a list is not "changed". */
const BOOKKEEPING = new Set(["order_index", "updated_at"]);

function changedFields(before: Record<string, unknown>, after: Record<string, unknown> | null): boolean {
  if (after === null) return true; // deleted
  return Object.keys({ ...before, ...after }).some((k) => !BOOKKEEPING.has(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]));
}

/**
 * The tasks owned by someone other than `userId` that a call changes: the ones it names directly
 * (`declared`, with their owners before the call), and every task row the call actually changed,
 * read from the audit rows it wrote. New tasks (created by the call) and pure reorders of
 * neighbouring tasks don't count; unowned (backlog) tasks never do.
 */
export function othersTasks(
  userId: number,
  declared: readonly Pick<TaskRow, "id" | "owner_id" | "title">[],
  rows: readonly AuditRow[],
): AffectedTask[] {
  const affected = new Map<number, AffectedTask>();
  const add = (id: number, ownerId: number | null, title: string) => {
    if (ownerId === null || ownerId === userId || affected.has(id)) return;
    affected.set(id, { id, ownerId, title });
  };
  for (const t of declared) add(t.id, t.owner_id, t.title);
  for (const row of rows) {
    if (row.entity_type !== "task" || row.old_values === null) continue;
    const before = row.old_values as TaskRow;
    if (!changedFields(row.old_values as Record<string, unknown>, row.new_values as Record<string, unknown> | null)) continue;
    add(row.entity_id, before.owner_id, before.title);
  }
  return [...affected.values()].sort((a, b) => a.id - b.id);
}

/** Keys sorted at every level, so equal arguments always hash the same. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonical(v)]),
    );
  }
  return value;
}

/** What a token is bound to: the exact call and the tasks it affects with their current owners. */
export function callHash(tool: string, input: Record<string, unknown>, affected: readonly AffectedTask[]): string {
  const { confirmation: _confirmation, ...args } = input;
  const tasks = affected.map((t) => [t.id, t.ownerId]);
  return createHash("sha256").update(JSON.stringify({ tool, args: canonical(args), tasks })).digest("hex");
}

interface ConfirmationRow {
  id: number;
  api_key_id: number;
  tool: string;
  call_hash: string;
  expires_at: string;
  used_at: string | null;
}

/**
 * Checks `token` for this call inside the call's transaction and uses it up when it fits, so the
 * change and the token's use commit (or roll back) together. Returns null when it was accepted, or
 * why it was refused.
 */
export async function useConfirmation(db: DB, keyId: number, token: string, hash: string): Promise<string | null> {
  const [row] = await db<ConfirmationRow[]>`SELECT * FROM mcp_confirmations WHERE token_hash = ${hashToken(token)} FOR UPDATE`;
  if (!row || row.api_key_id !== keyId) return "That confirmation token isn't one this API key was given.";
  if (row.used_at !== null) return "That confirmation token has already been used.";
  if (row.expires_at <= nowISO()) return "That confirmation token has expired.";
  if (row.call_hash !== hash) {
    return "That confirmation token was for a different change, or the affected tasks or their owners have changed since.";
  }
  await db`UPDATE mcp_confirmations SET used_at = ${nowISO()} WHERE id = ${row.id}`;
  return null;
}

/** Issues a fresh token for `hash` (outside the refused call's transaction, so it persists). */
export async function issueConfirmation(db: DB, keyId: number, tool: string, hash: string): Promise<{ token: string; expiresAt: string }> {
  const token = TOKEN_PREFIX + randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS).toISOString();
  // Expired tokens are useless; clear them out as new ones are issued.
  await db`DELETE FROM mcp_confirmations WHERE expires_at < ${new Date(Date.now() - CONFIRMATION_TTL_MS).toISOString()}`;
  await db`
    INSERT INTO mcp_confirmations (api_key_id, token_hash, tool, call_hash, expires_at)
    VALUES (${keyId}, ${hashToken(token)}, ${tool}, ${hash}, ${expiresAt})`;
  return { token, expiresAt };
}

export interface OwnerGroup {
  owner: Ref;
  count: number;
  /** The first few titles; `count` covers them all. */
  titles: string[];
}

/** The affected tasks grouped by owner (largest group first), so a bulk change reads as one summary per owner. */
export async function groupByOwner(db: DB, affected: readonly AffectedTask[]): Promise<OwnerGroup[]> {
  const names = await loadNames(db, { users: affected.map((t) => t.ownerId) });
  const groups = new Map<number, AffectedTask[]>();
  for (const t of affected) groups.set(t.ownerId, [...(groups.get(t.ownerId) ?? []), t]);
  return [...groups]
    .map(([ownerId, tasks]) => ({
      owner: names.user(ownerId)!,
      count: tasks.length,
      titles: tasks.slice(0, TITLES_PER_OWNER).map((t) => t.title),
    }))
    .sort((a, b) => b.count - a.count || a.owner.name.localeCompare(b.owner.name));
}

/** "3 tasks owned by Sam (“A”, “B”, “C”) and 1 task owned by Alex (“D”)". */
export function describeGroups(groups: readonly OwnerGroup[]): string {
  const parts = groups.map((g) => {
    const more = g.count > g.titles.length ? `, and ${g.count - g.titles.length} more` : "";
    return `${g.count} ${g.count === 1 ? "task" : "tasks"} owned by ${g.owner.name} (${g.titles.map((t) => `“${t}”`).join(", ")}${more})`;
  });
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
