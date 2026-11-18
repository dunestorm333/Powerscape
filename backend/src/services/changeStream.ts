import { type DB } from "../db/postgres.js";

/**
 * Live updates. Every committed change announces *what kind* of entity changed and
 * who made the change on this Postgres channel; `notificationStream` listens to it and tells
 * every open connection, so other viewers refetch their queries instead of waiting for a refresh.
 * The payload is `[kind, actorUserId]`: the announcement carries no data, only the hint of what
 * to invalidate, and the actor's own connections are skipped (their tab already refetched).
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
 * Announces a change inside the current transaction: Postgres delivers it to listeners only when
 * that transaction commits, so a rolled-back (or dry-run preview) change never tells anyone.
 * Failures are not swallowed: they join any other database error.
 */
export async function announceChange(db: DB, kind: ChangeKind, actorUserId: number): Promise<void> {
  await db`SELECT pg_notify(${CHANGE_CHANNEL}::text, ${JSON.stringify([kind, actorUserId])}::text)`;
}
