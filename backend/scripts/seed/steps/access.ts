/** Pending and expired invitations, and live and stale sign-in sessions. */
import { createInvitation, createSession, setInvitationGrants } from "../../../src/services/authService.js";
import type { SeedContext } from "../context.js";
import { peopleKeys } from "../data/people.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Returns the admin's first session id, which the summary prints as a cookie. */
export async function seedAccess({ sql, admin, person, defaultWorkspace, marketing }: SeedContext): Promise<string> {
  const invitations = [
    { email: "ivy@example.com", workspaces: [{ workspaceId: defaultWorkspace, role: "member" as const }] },
    {
      email: "jules@example.com",
      workspaces: [
        { workspaceId: defaultWorkspace, role: "admin" as const },
        { workspaceId: marketing, role: "member" as const },
      ],
    },
    { email: "kai@example.com", workspaces: [{ workspaceId: marketing, role: "member" as const }] },
  ];
  const invitationRows = [];
  for (const invite of invitations) {
    const { row } = await createInvitation(sql, invite.email, "member", admin.id);
    await setInvitationGrants(sql, row.id, { workspaces: invite.workspaces, projects: [] });
    invitationRows.push(row);
  }
  // One already expired, as an older invite would be.
  await sql`UPDATE invitations SET expires_at = ${new Date(Date.now() - 2 * DAY_MS).toISOString()} WHERE id = ${invitationRows[2]!.id}`;

  // One live session per person (plus a second device for the admin), and one stale session.
  const adminSession = await createSession(sql, admin.id);
  for (const key of peopleKeys) {
    if (key !== "ada") await createSession(sql, person(key).id);
  }
  await createSession(sql, admin.id);
  const bob = person("bob");
  const expiredAt = new Date(Date.now() - 3 * DAY_MS);
  await sql`
    INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at)
    VALUES (${"e".repeat(64)}, ${bob.id},
            ${new Date(expiredAt.getTime() - 7 * DAY_MS).toISOString()},
            ${expiredAt.toISOString()}, ${expiredAt.toISOString()})`;
  return adminSession;
}
