import { type DB } from "../db/postgres.js";
import { currentClientId } from "./requestContext.js";

/**
 * Live updates. Every committed change announces *what kind* of entity changed, who made it,
 * who it is for and which browser tab it came from on this Postgres channel; `notificationStream`
 * listens to it and tells every open connection, so viewers refetch their queries instead of
 * waiting for a refresh. The announcement carries no data, only the hint of what to invalidate.
 * Only the tab that made the change is skipped (it already refetched): the actor's other tabs,
 * and every tab when the change came through MCP or a background job, hear it too.
 */

/** The Postgres channel that announces committed data changes. */
export const CHANGE_CHANNEL = "powerscape_changes";

/**
 * What changed. The audited entity types (`task`, `phase`, `project`, `dependency`,
 * `phase_dependency`, `subscriber`, `task_subscriber`, `project_member`, `task_tags`,
 * `attachment`) plus the un-audited writes announced at their service or route: `comment`,
 * `tag` and `project_tag` (a tag created, renamed, recoloured or deleted: every project list refreshes),
 * `team` (a user's role or status, or an invitation) and `workspace` (the settings).
 * `unknown` is the fallback for a kind this version doesn't know (an older or newer instance
 * sharing the database).
 */
export type ChangeKind =
  | "task"
  | "phase"
  | "project"
  | "dependency"
  | "phase_dependency"
  | "subscriber"
  | "task_subscriber"
  | "project_member"
  | "task_tags"
  | "attachment"
  | "comment"
  | "tag"
  | "project_tags"
  | "project_tag"
  | "team"
  | "workspace"
  | "unknown";

/**
 * Who a change is for: the members of one workspace (and the Global Admin), one user (their My
 * board or personal tags), or everyone (null: app-wide things such as the team or settings).
 */
export type ChangeAudience = { workspaceId: number } | { userId: number } | null;

/** The audience as it travels in the announcement: "w:<id>", "u:<id>", or null for everyone. */
export function encodeAudience(audience: ChangeAudience): string | null {
  if (audience === null) return null;
  return "workspaceId" in audience ? `w:${audience.workspaceId}` : `u:${audience.userId}`;
}

/**
 * Announces a change inside the current transaction: Postgres delivers it to listeners only when
 * that transaction commits, so a rolled-back (or dry-run preview) change never tells anyone.
 * Failures are not swallowed: they join any other database error.
 */
export async function announceChange(db: DB, kind: ChangeKind, actorUserId: number, audience: ChangeAudience = null): Promise<void> {
  await db`SELECT pg_notify(${CHANGE_CHANNEL}::text, ${changePayload(kind, actorUserId, audience)}::text)`;
}

/**
 * The announcement: `[kind, actorUserId, audience, originClientId]`. The origin is the tab the
 * current request came from, or null (an MCP call, a background job), so no connection is skipped.
 */
export function changePayload(kind: ChangeKind, actorUserId: number, audience: ChangeAudience): string {
  return JSON.stringify([kind, actorUserId, encodeAudience(audience), currentClientId()]);
}

/** The audience of a change to a project's contents: its workspace's members, or the board's owner. */
export async function projectAudience(db: DB, projectId: number): Promise<ChangeAudience> {
  const [p] = await db<{ workspace_id: number | null; personal_owner_id: number | null }[]>`
    SELECT workspace_id, personal_owner_id FROM projects WHERE id = ${projectId}`;
  if (!p) return null;
  if (p.workspace_id !== null) return { workspaceId: p.workspace_id };
  return p.personal_owner_id !== null ? { userId: p.personal_owner_id } : null;
}

/** projectAudience for several projects in one query. */
export async function projectAudiences(db: DB, projectIds: readonly number[]): Promise<Map<number, ChangeAudience>> {
  const ids = [...new Set(projectIds)];
  const out = new Map<number, ChangeAudience>(ids.map((id) => [id, null]));
  if (ids.length === 0) return out;
  for (const p of await db<{ id: number; workspace_id: number | null; personal_owner_id: number | null }[]>`
    SELECT id, workspace_id, personal_owner_id FROM projects WHERE id = ANY(${ids}::int[])`) {
    out.set(p.id, p.workspace_id !== null ? { workspaceId: p.workspace_id } : p.personal_owner_id !== null ? { userId: p.personal_owner_id } : null);
  }
  return out;
}
