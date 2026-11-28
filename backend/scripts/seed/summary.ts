/** Prints what the seed wrote, and how to sign in. */
import { redact, type Sql } from "../../src/db/postgres.js";
import { PASSWORD, people, peopleKeys } from "./data/people.js";

export async function printSummary(sql: Sql, url: string, adminSession: string): Promise<void> {
  const count = async (table: string) => (await sql<{ n: number }[]>`SELECT COUNT(*) AS n FROM ${sql(table)}`)[0]!.n;
  const [taskStats] = await sql<{ total: number; subtasks: number; top: number }[]>`
    SELECT COUNT(*) AS total,
           COUNT(*) FILTER (WHERE parent_id IS NOT NULL) AS subtasks,
           COUNT(*) FILTER (WHERE parent_id IS NULL) AS top
    FROM tasks`;
  const [projectStats] = await sql<{ real: number; personal: number; backlog: number }[]>`
    SELECT COUNT(*) FILTER (WHERE personal_owner_id IS NULL AND NOT is_backlog) AS real,
           COUNT(*) FILTER (WHERE personal_owner_id IS NOT NULL) AS personal,
           COUNT(*) FILTER (WHERE is_backlog) AS backlog
    FROM projects`;
  const [notificationStats] = await sql<{ total: number; unread: number }[]>`
    SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE read_at IS NULL) AS unread FROM notifications`;
  const [invitationStats] = await sql<{ pending: number; expired: number }[]>`
    SELECT COUNT(*) FILTER (WHERE accepted_at IS NULL AND expires_at > now()) AS pending,
           COUNT(*) FILTER (WHERE accepted_at IS NULL AND expires_at <= now()) AS expired
    FROM invitations`;
  const [sessionStats] = await sql<{ active: number; expired: number }[]>`
    SELECT COUNT(*) FILTER (WHERE expires_at > now()) AS active,
           COUNT(*) FILTER (WHERE expires_at <= now()) AS expired
    FROM sessions`;

  console.log(`Seeded ${redact(url)}`);
  console.log(
    `  ${peopleKeys.length} users, ${projectStats!.real} projects (+${projectStats!.personal} personal boards, ${projectStats!.backlog} shared backlog)`,
  );
  console.log(
    `  ${taskStats!.top} tasks and ${taskStats!.subtasks} sub-tasks across ${await count("project_phases")} phases, ${await count("phase_dependencies")} phase links`,
  );
  console.log(
    `  ${await count("tags")} tags on ${await count("task_tags")} task/tag pairs, ${await count("dependencies")} project links`,
  );
  console.log(
    `  ${await count("subscribers")} project subscribers, ${await count("task_subscribers")} task overrides, ${await count("audit_log")} audit entries`,
  );
  console.log(
    `  ${notificationStats!.total} notifications (${notificationStats!.unread} unread), ${await count("task_alerts_sent")} reminder alerts`,
  );
  console.log(
    `  ${invitationStats!.pending} pending invitations (${invitationStats!.expired} expired), ${sessionStats!.active} live sessions (${sessionStats!.expired} stale)`,
  );
  console.log(`  Sign in with any of: ${peopleKeys.map((key) => people[key].email).join(", ")}`);
  console.log(`  Password for all: ${PASSWORD}`);
  console.log(`  Admin session cookie (to skip sign-in): ps_session=${adminSession}`);
}
