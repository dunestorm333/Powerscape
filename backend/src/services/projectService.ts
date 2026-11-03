import { randomUUID } from "node:crypto";
import {
  type DependencyDTO,
  type DependencyType,
  type MemberDTO,
  type ProjectCreateInput,
  type ProjectDTO,
  type ProjectListDTO,
  type ProjectListItemDTO,
  type ProjectRole,
  type ProjectStatus,
  progressOf,
  projectCreateSchema,
  projectUpdateSchema,
} from "@powerscape/shared";
import { nowISO, type DB } from "../db/sqlite.js";
import { badRequest, conflict, notFound } from "../errors.js";
import { rejectPersonalProject, requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { notifyProjectStatusChange } from "./notificationService.js";
import { createGeneralPhase } from "./phaseService.js";

export interface ProjectRow {
  id: number;
  owner_id: number;
  name: string;
  description: string;
  color_tag: string;
  status: ProjectStatus;
  start_date: string;
  predicted_end_date: string;
  actual_end_date: string | null;
  personal_owner_id: number | null;
  is_backlog: number;
  is_pinned: number;
  created_at: string;
  updated_at: string;
}

export interface DependencyRow {
  id: number;
  source_project_id: number;
  target_project_id: number;
  dependency_type: DependencyType;
  lag_days: number;
}

export function toProjectDTO(row: ProjectRow, myRole: ProjectRole): ProjectDTO {
  return {
    id: row.id,
    ownerId: row.owner_id,
    name: row.name,
    description: row.description,
    colorTag: row.color_tag,
    status: row.status,
    startDate: row.start_date,
    predictedEndDate: row.predicted_end_date,
    actualEndDate: row.actual_end_date,
    isPinned: row.is_pinned === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    myRole,
  };
}

export function toDependencyDTO(row: DependencyRow): DependencyDTO {
  return {
    id: row.id,
    sourceProjectId: row.source_project_id,
    targetProjectId: row.target_project_id,
    type: row.dependency_type,
    lagDays: row.lag_days,
  };
}

export function getProjectRow(db: DB, id: number): ProjectRow {
  const row = db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as ProjectRow | undefined;
  if (!row) throw notFound("Project not found");
  return row;
}

export function listProjects(db: DB, user: UserRow, includeArchived: boolean): ProjectListDTO {
  const isAdmin = user.system_role === "admin" ? 1 : 0;
  const rows = db
    .prepare(
      `SELECT p.*,
              CASE WHEN ? = 1 THEN 'admin' ELSE COALESCE(m.role, CASE WHEN s.id IS NOT NULL THEN 'viewer' END) END AS my_role
       FROM projects p
       LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = ?
       LEFT JOIN subscribers s ON s.project_id = p.id AND s.user_id = ?
       WHERE p.personal_owner_id IS NULL AND p.is_backlog = 0
         AND (? = 1 OR m.role IS NOT NULL OR s.id IS NOT NULL)
         AND (? = 1 OR p.status <> 'archived')
       ORDER BY p.start_date, p.id`,
    )
    .all(isAdmin, user.id, user.id, isAdmin, includeArchived ? 1 : 0) as (ProjectRow & { my_role: ProjectRole })[];

  const visible = new Set(rows.map((r) => r.id));
  const dependencies = (db.prepare("SELECT * FROM dependencies ORDER BY id").all() as DependencyRow[])
    .filter((d) => visible.has(d.source_project_id) && visible.has(d.target_project_id))
    .map(toDependencyDTO);

  // Task roll-up per project (done ÷ all tasks across its phases), so the roadmap can fill bars
  // without loading every project's phases.
  const counts = new Map(
    (
      db
        .prepare("SELECT project_id, COUNT(*) AS total, SUM(status = 'done') AS done FROM tasks GROUP BY project_id")
        .all() as { project_id: number; total: number; done: number }[]
    ).map((c) => [c.project_id, { ...c }]),
  );
  // Tags in use on each project's tasks, so the roadmap can filter its project list by tag.
  const tagsByProject = new Map<number, number[]>();
  for (const r of db
    .prepare("SELECT DISTINCT t.project_id, tt.tag_id FROM task_tags tt JOIN tasks t ON t.id = tt.task_id ORDER BY tt.tag_id")
    .all() as { project_id: number; tag_id: number }[]) {
    tagsByProject.set(r.project_id, [...(tagsByProject.get(r.project_id) ?? []), r.tag_id]);
  }
  const projects: ProjectListItemDTO[] = rows.map((r) => {
    const c = counts.get(r.id);
    return {
      ...toProjectDTO(r, r.my_role),
      progress: progressOf(c?.done ?? 0, c?.total ?? 0),
      tagIds: tagsByProject.get(r.id) ?? [],
    };
  });
  return { projects, dependencies };
}

export function listMembers(db: DB, projectId: number): MemberDTO[] {
  return (
    db
      .prepare(
        `SELECT m.user_id, m.role, (m.user_id = p.owner_id) AS is_owner, u.display_name, u.email
         FROM project_members m JOIN users u ON u.id = m.user_id JOIN projects p ON p.id = m.project_id
         WHERE m.project_id = ? ORDER BY u.display_name`,
      )
      .all(projectId) as { user_id: number; role: ProjectRole; is_owner: number; display_name: string; email: string }[]
  ).map((r) => ({ userId: r.user_id, role: r.role, isOwner: r.is_owner === 1, displayName: r.display_name, email: r.email }));
}

export function listProjectDependencies(db: DB, projectId: number): DependencyDTO[] {
  return (
    db
      .prepare("SELECT * FROM dependencies WHERE source_project_id = ? OR target_project_id = ? ORDER BY id")
      .all(projectId, projectId) as DependencyRow[]
  ).map(toDependencyDTO);
}

function requireActiveUser(db: DB, userId: number): void {
  const active = db.prepare("SELECT is_active FROM users WHERE id = ?").pluck().get(userId);
  if (active !== 1) throw badRequest("Owner must be an active user");
}

/** Adds a member or changes their role. */
function upsertMember(db: DB, projectId: number, userId: number, role: ProjectRole): void {
  db.prepare(
    `INSERT INTO project_members (project_id, user_id, role) VALUES (?, ?, ?)
     ON CONFLICT (project_id, user_id) DO UPDATE SET role = excluded.role`,
  ).run(projectId, userId, role);
}

export function createProject(db: DB, user: UserRow, input: ProjectCreateInput): ProjectDTO {
  const data = projectCreateSchema.parse(input);
  const ownerId = data.ownerId ?? user.id;
  requireActiveUser(db, ownerId);

  return db.transaction(() => {
    const result = db
      .prepare(
        `INSERT INTO projects (owner_id, name, description, color_tag, status, start_date, predicted_end_date, is_pinned)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        ownerId,
        data.name,
        data.description,
        data.colorTag,
        data.status,
        data.startDate,
        data.predictedEndDate,
        data.isPinned ? 1 : 0,
      );
    const id = Number(result.lastInsertRowid);
    // The owner is always a project admin; so is the creator, so they can keep managing it.
    upsertMember(db, id, ownerId, "admin");
    if (user.id !== ownerId) upsertMember(db, id, user.id, "admin");
    createGeneralPhase(db, id, data.startDate, data.predictedEndDate);
    const row = getProjectRow(db, id);
    writeAudit(db, user.id, randomUUID(), "project_created", "project", id, null, toProjectDTO(row, "admin"));
    return toProjectDTO(row, requireProjectRole(db, user, id, "viewer"));
  })();
}

export function updateProject(db: DB, user: UserRow, projectId: number, input: unknown): ProjectDTO {
  const data = projectUpdateSchema.parse(input);
  const role = requireProjectRole(db, user, projectId, "editor");
  rejectPersonalProject(db, projectId);
  if ((data.ownerId !== undefined || data.status === "archived") && role !== "admin") {
    requireProjectRole(db, user, projectId, "admin");
  }

  return db.transaction(() => {
    const before = getProjectRow(db, projectId);
    const sets: string[] = [];
    const values: unknown[] = [];
    const columns: Record<string, string> = {
      name: "name",
      description: "description",
      colorTag: "color_tag",
      status: "status",
      ownerId: "owner_id",
      isPinned: "is_pinned",
      actualEndDate: "actual_end_date",
    };
    for (const [key, column] of Object.entries(columns)) {
      const value = data[key as keyof typeof data];
      if (value === undefined) continue;
      sets.push(`${column} = ?`);
      values.push(typeof value === "boolean" ? (value ? 1 : 0) : value);
    }
    if (data.ownerId !== undefined) {
      requireActiveUser(db, data.ownerId);
      upsertMember(db, projectId, data.ownerId, "admin");
    }
    if (data.status === "completed" && data.actualEndDate === undefined && !before.actual_end_date) {
      sets.push("actual_end_date = ?");
      values.push(nowISO().slice(0, 10));
    }
    if (sets.length > 0) {
      sets.push("updated_at = ?");
      values.push(nowISO());
      db.prepare(`UPDATE projects SET ${sets.join(", ")} WHERE id = ?`).run(...values, projectId);
    }
    const after = getProjectRow(db, projectId);
    writeAudit(db, user.id, randomUUID(), "project_updated", "project", projectId, toProjectDTO(before, role), toProjectDTO(after, role));
    notifyProjectStatusChange(db, user.id, before, after);
    return toProjectDTO(after, requireProjectRole(db, user, projectId, "viewer"));
  })();
}

export function addMember(
  db: DB,
  user: UserRow,
  projectId: number,
  userId: number,
  role: ProjectRole,
): MemberDTO[] {
  requireProjectRole(db, user, projectId, "admin");
  const exists = db.prepare("SELECT 1 FROM users WHERE id = ? AND is_active = 1").pluck().get(userId);
  if (!exists) throw badRequest("User not found or inactive");
  const project = getProjectRow(db, projectId);
  if (project.owner_id === userId && role !== "admin") throw conflict("The owner is always a project admin");
  upsertMember(db, projectId, userId, role);
  return listMembers(db, projectId);
}

export function removeMember(db: DB, user: UserRow, projectId: number, userId: number): MemberDTO[] {
  requireProjectRole(db, user, projectId, "admin");
  const project = getProjectRow(db, projectId);
  if (project.owner_id === userId) throw conflict("Transfer ownership before removing the owner");
  db.prepare("DELETE FROM project_members WHERE project_id = ? AND user_id = ?").run(projectId, userId);
  return listMembers(db, projectId);
}
