/** Creates the sample people and puts them in the "Default" and "Marketing" workspaces. */
import type { Sql } from "../../../src/db/postgres.js";
import { hashPassword, type UserRow } from "../../../src/services/authService.js";
import { addMember as addWorkspaceMember, createWorkspace, ensureDefaultWorkspace } from "../../../src/services/workspaceService.js";
import type { SeedUser } from "../context.js";
import { PASSWORD, people, peopleKeys, type PersonKey } from "../data/people.js";

export async function seedUsers(sql: Sql): Promise<{ admin: UserRow; person: (key: PersonKey) => SeedUser }> {
  const users = new Map<PersonKey, SeedUser>();
  const hash = await hashPassword(PASSWORD, 10);
  for (const key of peopleKeys) {
    const p = people[key];
    const [row] = await sql<UserRow[]>`
      INSERT INTO users (email, display_name, password_hash, system_role)
      VALUES (${p.email}, ${p.name}, ${hash}, ${p.role})
      RETURNING *`;
    users.set(key, { id: row!.id, row: row! });
  }
  const admin = users.get("ada")!.row;
  const person = (key: PersonKey) => users.get(key)!;
  return { admin, person };
}

/** Everyone works in "Default"; a few people also belong to "Marketing", where Carol is the admin. */
export async function seedWorkspaces(
  sql: Sql,
  admin: UserRow,
  person: (key: PersonKey) => SeedUser,
): Promise<{ defaultWorkspace: number; marketing: number }> {
  const defaultWorkspace = await ensureDefaultWorkspace(sql);
  for (const key of peopleKeys) {
    const role = key === "ada" || people[key].defaultAdmin ? "admin" : "member";
    await sql`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (${defaultWorkspace}, ${person(key).id}, ${role})`;
  }
  const marketing = (await createWorkspace(sql, admin, "Marketing")).id;
  for (const [key, role] of [["carol", "admin"], ["grace", "member"], ["erin", "member"]] as const) {
    await addWorkspaceMember(sql, admin, marketing, person(key).id, role);
  }
  // Creating "Marketing" switched the admin to it; everyone starts in "Default".
  await sql`UPDATE users SET current_workspace_id = ${defaultWorkspace}`;
  return { defaultWorkspace, marketing };
}
