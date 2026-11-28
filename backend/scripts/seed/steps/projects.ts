/** Builds the six sample projects in "Default": phases, tasks, sub-tasks, linked tasks and tags. */
import type { TaskStatus } from "@powerscape/shared";
import { linkSubtasks } from "../../../src/services/linkedSubtasksService.js";
import { addPhaseDependency, schedulePhases } from "../../../src/services/phaseDependencyService.js";
import { createPhase } from "../../../src/services/phaseService.js";
import { addMember, createProject, updateProject } from "../../../src/services/projectService.js";
import { setProjectSubscriber } from "../../../src/services/subscriberService.js";
import { setProjectTags } from "../../../src/services/projectTagService.js";
import { createTask, updateTask } from "../../../src/services/taskService.js";
import type { SeedContext } from "../context.js";
import { projects, type PhaseSpec, type ProjectSpec } from "../data/projects.js";
import { chance, pick, random } from "../random.js";
import type { SeededTags } from "./tags.js";

/** A task's dates inside its phase, generated deterministically unless the spec gives them. */
export function datesFor(phase: PhaseSpec, index: number): { start: number; due: number } {
  const task = phase.tasks[index]!;
  const count = Math.max(1, phase.tasks.length);
  const span = Math.max(1, phase.end - phase.start);
  const start =
    task.start ??
    Math.min(
      phase.end,
      Math.max(phase.start, phase.start + Math.round((span * index) / count) + Math.floor(random() * 3) - 1),
    );
  const due = task.due ?? Math.min(phase.end, start + 2 + Math.floor(random() * 5));
  return { start, due: Math.max(start, due) };
}

/** Past work is mostly done, current work is moving, future work is still To do. */
export function statusFor(projectStatus: ProjectSpec["status"], start: number, due: number): TaskStatus {
  if (projectStatus === "completed" || projectStatus === "archived") return "done";
  if (projectStatus === "planning") return "todo";
  if (due < 0) {
    return chance(0.8) ? "done" : chance(0.5) ? "review" : "in_progress";
  }
  if (start <= 0) {
    return pick(["todo", "in_progress", "in_progress", "review"] as const);
  }
  return "todo";
}

/** Sub-tasks of a done task are done; open tasks get a deterministic mix. */
export function subtaskDone(parentStatus: TaskStatus, explicit: boolean | undefined): boolean {
  if (explicit !== undefined) return explicit;
  if (parentStatus === "done") return true;
  if (parentStatus === "todo") return false;
  return parentStatus === "review" ? chance(0.6) : chance(0.3);
}

export interface BuiltProject {
  id: number;
  phaseIds: number[];
  taskIds: Map<string, number>;
}

async function transition({ sql, admin, day }: SeedContext, spec: ProjectSpec, projectId: number): Promise<void> {
  if (spec.status === "planning") return;
  await updateProject(sql, admin, projectId, { status: "active" });
  if (spec.status === "active") return;
  await updateProject(sql, admin, projectId, {
    status: "completed",
    actualEndDate: day(spec.actualEnd ?? spec.end),
  });
  if (spec.status === "archived") await updateProject(sql, admin, projectId, { status: "archived" });
}

async function build(ctx: SeedContext, { projectTagIds, tagTask }: SeededTags, spec: ProjectSpec): Promise<BuiltProject> {
  const { sql, admin, person, day } = ctx;
  const owner = person(spec.owner);
  const created = await createProject(sql, admin, {
    name: spec.name,
    description: spec.description,
    status: "planning",
    startDate: day(spec.start),
    predictedEndDate: day(spec.end),
    ownerId: owner.id,
  });
  await setProjectTags(sql, admin, created.id, { tagIds: spec.tags.map((name) => projectTagIds.get(name)!) });
  for (const m of spec.members) await addMember(sql, admin, created.id, person(m.person).id, m.role);
  for (const s of spec.subscribers) {
    await setProjectSubscriber(sql, admin, created.id, { userId: person(s.person).id, role: s.role });
  }

  const phaseIds: number[] = [];
  const taskIds = new Map<string, number>();
  for (const phase of spec.phases) {
    const startDate = day(phase.start);
    const endDate = day(phase.end);
    // Projects start without phases (as in the app), so each one is created explicitly. A new
    // phase is unscheduled, so it is then given its dates, as the Schedule dialog would.
    const phaseId = (
      await createPhase(sql, admin, created.id, {
        name: phase.name,
        description: phase.description ?? "",
      })
    ).id;
    await schedulePhases(sql, admin, created.id, { phases: [{ id: phaseId, startDate, endDate }] });
    phaseIds.push(phaseId);

    for (const [index, task] of phase.tasks.entries()) {
      const { start, due } = datesFor(phase, index);
      const status = task.status ?? statusFor(spec.status, start, due);
      const ownerId = person(task.owner).id;
      const result = await createTask(sql, admin, created.id, {
        phaseId,
        title: task.title,
        description: task.description ?? "",
        ownerId,
        status,
        reminderAt: status === "done" ? null : `${day(due)}T09:00`,
      });
      const id = result.task.id;
      taskIds.set(task.title, id);
      if (task.pinned) await updateTask(sql, admin, id, { isPinned: true });

      for (const sub of task.subtasks ?? []) {
        await createTask(sql, admin, created.id, {
          phaseId,
          parentId: id,
          title: sub.title,
          ownerId,
          status: subtaskDone(status, sub.done) ? "done" : "todo",
        });
      }
      await tagTask(admin, id, phase.tags, task.tags ?? []);

      if (task.linkAs) {
        // A second, separate task on the same board that shares this task's sub-task list.
        const second = await createTask(sql, admin, created.id, {
          phaseId,
          title: task.linkAs,
          ownerId: person(task.linkOwner ?? task.owner).id,
          reminderAt: status === "done" ? null : `${day(due)}T09:00`,
        });
        const secondId = second.task.id;
        await tagTask(admin, secondId, phase.tags, task.linkTags ?? []);
        await linkSubtasks(sql, admin, id, { targetId: secondId });
        // The second task has its own status per sub-task: close them if this task is finished
        // (the service refuses to complete a parent before them).
        if (status === "done") {
          const copies = await sql<{ id: number }[]>`
            SELECT id FROM tasks WHERE parent_id = ${secondId} AND status <> 'done' ORDER BY order_index, id`;
          for (const sub of copies) await updateTask(sql, admin, sub.id, { status: "done" });
          await updateTask(sql, admin, secondId, { status: "done" });
        }
      }
    }
  }

  // Chain phases finish -> start, after the tasks so nothing has to move.
  for (let i = 1; i < phaseIds.length; i++) {
    await addPhaseDependency(sql, admin, phaseIds[i]!, { predecessorId: phaseIds[i - 1]! });
  }
  await transition(ctx, spec, created.id);
  return { id: created.id, phaseIds, taskIds };
}

/** Builds every project in order (the order fixes the random choices), keyed by its spec key. */
export async function seedProjects(ctx: SeedContext, tags: SeededTags): Promise<Map<string, BuiltProject>> {
  const built = new Map<string, BuiltProject>();
  for (const spec of projects) built.set(spec.key, await build(ctx, tags, spec));
  return built;
}
