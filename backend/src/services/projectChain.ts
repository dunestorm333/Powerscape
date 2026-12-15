import { autoShift, linkMet, pullChainEarlier, type ChainBlocksStartDetails, type DateChange, type ProjectId, type ScheduledProject } from "@powerscape/shared";
import { nowISO, type DB } from "../db/postgres.js";
import { conflict } from "../errors.js";
import { writeAudit } from "./auditService.js";
import { requireProjectRole } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { carryProjectContents } from "./projectCarry.js";
import { applyDateChanges, loadSchedule, toChangeList } from "./projectMove.js";
import { notifyProjectsDelayed } from "./notificationService.js";
import { toDependencyDTO, type DependencyRow, type ProjectRow } from "./projectService.js";
import { projectCalendar } from "./workspaceSettingsService.js";

/**
 * Starting (or completing) a project can't leave its chain out of order. It waits on every project
 * it depends on, so one still to be finished is in the way (archived ones are history). And a
 * project waiting on it that already starts before it ends (`after` has its new dates) is in the
 * way when it can't be pushed back: under way, completed, archived or pinned. Ones not yet started
 * are pushed back by rescheduleChainFrom instead. Refused unless `breakChains`, which removes the
 * links in the way in the same batch, so undo restores them.
 */
export async function requireChainClear(db: DB, user: UserRow, batchId: string, after: ProjectRow, breakChains: boolean): Promise<void> {
  type Link = DependencyRow & Pick<ProjectRow, "name" | "status" | "is_pinned" | "start_date" | "predicted_end_date" | "actual_start_date" | "actual_end_date">;
  const links = await db<Link[]>`
    SELECT d.*, p.name, p.status, p.is_pinned, p.start_date, p.predicted_end_date, p.actual_start_date, p.actual_end_date
    FROM dependencies d JOIN projects p ON p.id = CASE WHEN d.target_project_id = ${after.id} THEN d.source_project_id ELSE d.target_project_id END
    WHERE d.target_project_id = ${after.id} OR d.source_project_id = ${after.id}
    ORDER BY p.name`;
  if (links.length === 0) return;
  const cal = await projectCalendar(db, after.id);
  const finished = (r: Pick<ProjectRow, "status">) => r.status === "completed" || r.status === "archived";
  const self = { start: after.start_date, end: finished(after) ? (after.actual_end_date ?? after.predicted_end_date) : after.predicted_end_date };
  const blocking: { link: Link; direction: "waitsOn" | "waitedOnBy" }[] = [];
  for (const l of links) {
    if (l.target_project_id === after.id) {
      if (!finished(l)) blocking.push({ link: l, direction: "waitsOn" });
      continue;
    }
    if (l.status === "planning" && !l.is_pinned) continue;
    // Drawn from the day it really started, if that was earlier than planned.
    const start = l.actual_start_date && l.actual_start_date < l.start_date ? l.actual_start_date : l.start_date;
    const end = finished(l) ? (l.actual_end_date ?? l.predicted_end_date) : l.predicted_end_date;
    if (!linkMet({ type: l.dependency_type, lagDays: l.lag_days }, self, { start, end }, cal)) blocking.push({ link: l, direction: "waitedOnBy" });
  }
  if (blocking.length === 0) return;
  if (!breakChains) {
    const list = (b: typeof blocking) => {
      const names = b.map((x) => `"${x.link.name}"`);
      return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
    };
    const waitsOn = blocking.filter((b) => b.direction === "waitsOn");
    const waitedOnBy = blocking.filter((b) => b.direction === "waitedOnBy");
    const reasons = [
      ...(waitsOn.length ? [`it waits on ${list(waitsOn)}, which ${waitsOn.length === 1 ? "isn't" : "aren't"} completed`] : []),
      ...(waitedOnBy.length ? [`${list(waitedOnBy)} ${waitedOnBy.length === 1 ? "waits" : "wait"} on it but already ${waitedOnBy.length === 1 ? "starts" : "start"} before it ends`] : []),
    ];
    const details: ChainBlocksStartDetails = {
      links: blocking.map((b) => ({
        dependencyId: b.link.id,
        projectId: b.direction === "waitsOn" ? b.link.source_project_id : b.link.target_project_id,
        name: b.link.name,
        direction: b.direction,
      })),
    };
    throw conflict(`This project can't start: ${reasons.join(", and ")}. Break the chain to start it anyway.`, details, "CHAIN_BLOCKS_START");
  }
  for (const { link } of blocking) {
    // As removing the link by hand: it needs editing rights on the project at the other end too.
    await requireProjectRole(db, user, link.source_project_id === after.id ? link.target_project_id : link.source_project_id, "editor");
    await db`DELETE FROM dependencies WHERE id = ${link.id}`;
    const row: DependencyRow = {
      id: link.id,
      source_project_id: link.source_project_id,
      target_project_id: link.target_project_id,
      dependency_type: link.dependency_type,
      lag_days: link.lag_days,
    };
    await writeAudit(db, user.id, batchId, "dependency_removed", "dependency", link.id, toDependencyDTO(row), null);
  }
}

/**
 * Reschedules the chain after `projectId` was started, completed, reopened or had its completion
 * date changed: dependents now follow the day it really finished (its planned end when not).
 * Projects not yet started move up when it finished early, keeping any gap they were planned
 * with but never starting before today; dependents a late finish now overlaps are pushed later.
 * Pinned, completed and archived projects stay put and are left as they are.
 */
export async function rescheduleChainFrom(db: DB, userId: number, batchId: string, projectId: number, before: Pick<ProjectRow, "status" | "actual_end_date">): Promise<void> {
  const { projects, dependencies } = await loadSchedule(db);
  if (!dependencies.some((d) => d.sourceProjectId === projectId)) return;
  const cal = await projectCalendar(db, projectId);

  // The dates the chain was scheduled from before this change.
  const self = projects.get(projectId)!;
  const was = new Map(projects);
  was.set(projectId, { ...self, completedOn: before.status === "completed" ? before.actual_end_date : null });

  const pushed = autoShift(projectId, projects, dependencies, cal).changes;
  const shifted = new Map<ProjectId, ScheduledProject>(projects);
  for (const [id, c] of pushed) shifted.set(id, { ...shifted.get(id)!, startDate: c.newStart, endDate: c.newEnd });

  const notStarted = new Set(
    (await db<{ id: number }[]>`SELECT id FROM projects WHERE status = 'planning' AND personal_owner_id IS NULL`).map((r) => r.id),
  );
  const pulled = pullChainEarlier(projectId, was, shifted, dependencies, notStarted, nowISO().slice(0, 10), cal);

  const all = new Map<ProjectId, DateChange>(pushed);
  for (const [id, c] of pulled) {
    const first = pushed.get(id);
    all.set(id, first ? { ...c, oldStart: first.oldStart, oldEnd: first.oldEnd } : c);
  }
  const changes = toChangeList(all);
  if (changes.length === 0) return;
  await applyDateChanges(db, userId, batchId, changes);
  await carryProjectContents(db, userId, batchId, changes);
  const [cause] = await db<Pick<ProjectRow, "id" | "name">[]>`SELECT id, name FROM projects WHERE id = ${projectId}`;
  await notifyProjectsDelayed(db, userId, changes, cause!, null);
}
