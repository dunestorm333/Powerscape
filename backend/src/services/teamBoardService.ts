import type { MemberDTO, ProjectDetailDTO } from "@powerscape/shared";
import { transaction, type DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireProjectRole } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { PERSONAL_PHASE_START } from "./phaseService.js";
import { getProjectRow, loadProjectDTO } from "./projectService.js";
import { PERSONAL_END, PERSONAL_START } from "./personalBoardService.js";

/** A workspace's Team board project id, if it exists yet. */
export async function teamBoardProjectId(db: DB, workspaceId: number): Promise<number | null> {
  const [row] = await db<{ id: number }[]>`SELECT id FROM projects WHERE is_team_board AND workspace_id = ${workspaceId}`;
  return row?.id ?? null;
}

/**
 * A workspace's one Team board, created on first use with a General phase (owned by the user who
 * first opens it). It is a hidden project so its tasks keep every phase and project invariant, but
 * it never shows on the roadmap, and every member of the workspace may edit it.
 */
export async function ensureTeamBoard(db: DB, workspaceId: number, user: UserRow): Promise<number> {
  const existing = await teamBoardProjectId(db, workspaceId);
  if (existing !== null) return existing;
  return transaction(db, async (tx) => {
    // Two first uses at once: the unique index lets one insert win and the other read it.
    const [created] = await tx<{ id: number }[]>`
      INSERT INTO projects (owner_id, name, description, status, start_date, predicted_end_date, is_team_board, workspace_id)
      VALUES (${user.id}, 'Team board', '', 'active', ${PERSONAL_START}, ${PERSONAL_END}, true, ${workspaceId})
      ON CONFLICT (workspace_id) WHERE is_team_board DO NOTHING
      RETURNING id`;
    if (!created) {
      const id = await teamBoardProjectId(tx, workspaceId);
      if (id === null) throw badRequest("The Team board could not be created");
      return id;
    }
    await tx`
      INSERT INTO project_phases (project_id, name, order_index, start_date)
      VALUES (${created.id}, 'General', 0, ${PERSONAL_PHASE_START})`;
    return created.id;
  });
}

/** The workspace's members, as the people a Team board task can be handed to. */
async function workspaceMembers(db: DB, workspaceId: number): Promise<MemberDTO[]> {
  const rows = await db<{ user_id: number; display_name: string; email: string; system_role: MemberDTO["systemRole"]; role: string }[]>`
    SELECT u.id AS user_id, u.display_name, u.email, u.system_role, wm.role
    FROM workspace_members wm JOIN users u ON u.id = wm.user_id AND u.is_active
    WHERE wm.workspace_id = ${workspaceId} ORDER BY u.display_name, u.id`;
  return rows.map((r) => ({
    userId: r.user_id,
    role: r.role === "admin" ? "admin" : "editor",
    isOwner: false,
    displayName: r.display_name,
    email: r.email,
    systemRole: r.system_role,
    isWorkspaceAdmin: r.role === "admin",
  }));
}

/** GET /api/team-board: same shape as GET /api/projects/:id, with the workspace's members as its members. */
export async function getTeamBoard(db: DB, user: UserRow, workspaceId: number): Promise<ProjectDetailDTO> {
  const id = await ensureTeamBoard(db, workspaceId, user);
  return {
    project: await loadProjectDTO(db, await getProjectRow(db, id), await requireProjectRole(db, user, id, "viewer")),
    dependencies: [],
    members: await workspaceMembers(db, workspaceId),
  };
}
