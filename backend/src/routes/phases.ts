import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import { createPhase, deletePhase, listPhases, reorderPhases, updatePhase } from "../services/phaseService.js";
import {
  addPhaseDependency,
  movePhase,
  previewPhaseShift,
  previewPhaseSchedulePlan,
  schedulePhases,
  removePhaseDependency,
} from "../services/phaseDependencyService.js";
import {
  createTask,
  deleteTask,
  duplicateTask,
  getTask,
  listProjectTasks,
  listPinnedTasks,
  listTasks,
  promoteTask,
  nestTask,
  updateTask,
} from "../services/taskService.js";
import { linkSubtasks, linkCandidates, unlinkSubtasks } from "../services/linkedSubtasksService.js";
import { addBlocker, removeBlocker, removePhaseBlocker } from "../services/taskBlockerService.js";

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

const taskFilterSchema = z.object({
  projectId: z.coerce.number().int().positive().optional(),
  ownerId: z.coerce.number().int().positive().optional(),
  due: z.enum(["due_today", "overdue"]).optional(),
});

export function phaseRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  // ---- Phases ----

  app.get<{ Params: { projectId: string } }>("/api/projects/:projectId/phases", async (req) =>
    listPhases(db, requireUser(req), parseId(req.params.projectId)),
  );

  app.post<{ Params: { projectId: string } }>("/api/projects/:projectId/phases", async (req, reply) => {
    const phase = await createPhase(db, requireUser(req), parseId(req.params.projectId), req.body);
    reply.code(201);
    return phase;
  });

  app.post<{ Params: { projectId: string } }>("/api/projects/:projectId/phases/reorder", async (req) =>
    reorderPhases(db, requireUser(req), parseId(req.params.projectId), req.body),
  );

  app.post<{ Params: { projectId: string } }>("/api/projects/:projectId/phases/schedule/preview", async (req) =>
    previewPhaseSchedulePlan(db, requireUser(req), parseId(req.params.projectId), req.body),
  );

  app.post<{ Params: { projectId: string } }>("/api/projects/:projectId/phases/schedule", async (req) =>
    schedulePhases(db, requireUser(req), parseId(req.params.projectId), req.body),
  );

  app.patch<{ Params: { id: string } }>("/api/phases/:id", async (req) =>
    updatePhase(db, requireUser(req), parseId(req.params.id), req.body),
  );

  /** Deletes a phase, moving its tasks to `moveTasksTo`, or archiving them with `archiveTasks=1`. */
  app.delete<{ Params: { id: string }; Querystring: { moveTasksTo?: string; archiveTasks?: string } }>("/api/phases/:id", async (req) =>
    deletePhase(
      db,
      requireUser(req),
      parseId(req.params.id),
      req.query.moveTasksTo === undefined ? null : parseId(req.query.moveTasksTo),
      { archiveTasks: req.query.archiveTasks === "1" || req.query.archiveTasks === "true" },
    ),
  );

  // ---- Shifting phases and phase dependencies ----

  app.post<{ Params: { id: string } }>("/api/phases/:id/move/preview", async (req) =>
    previewPhaseShift(db, requireUser(req), parseId(req.params.id), req.body),
  );

  app.post<{ Params: { id: string } }>("/api/phases/:id/move", async (req) =>
    movePhase(db, requireUser(req), parseId(req.params.id), req.body),
  );

  app.post<{ Params: { id: string } }>("/api/phases/:id/dependencies", async (req, reply) => {
    const result = await addPhaseDependency(db, requireUser(req), parseId(req.params.id), req.body);
    reply.code(201);
    return result;
  });

  app.delete<{ Params: { id: string; depId: string } }>("/api/phases/:id/dependencies/:depId", async (req) =>
    removePhaseDependency(db, requireUser(req), parseId(req.params.id), parseId(req.params.depId)),
  );

  // ---- Tasks ----

  app.get<{ Params: { projectId: string } }>("/api/projects/:projectId/tasks", async (req) =>
    listProjectTasks(db, requireUser(req), parseId(req.params.projectId)),
  );

  app.post<{ Params: { projectId: string } }>("/api/projects/:projectId/tasks", async (req, reply) => {
    const result = await createTask(db, requireUser(req), parseId(req.params.projectId), req.body);
    reply.code(201);
    return result;
  });

  app.get("/api/tasks/pinned", async (req) => listPinnedTasks(db, requireUser(req)));

  app.get("/api/tasks", async (req) => listTasks(db, requireUser(req), taskFilterSchema.parse(req.query)));

  app.get<{ Params: { id: string } }>("/api/tasks/:id", async (req) =>
    getTask(db, requireUser(req), parseId(req.params.id)),
  );

  app.patch<{ Params: { id: string } }>("/api/tasks/:id", async (req) =>
    updateTask(db, requireUser(req), parseId(req.params.id), req.body),
  );

  app.post<{ Params: { id: string } }>("/api/tasks/:id/duplicate", async (req, reply) => {
    const result = await duplicateTask(db, requireUser(req), parseId(req.params.id));
    reply.code(201);
    return result;
  });

  app.get<{ Params: { id: string }; Querystring: { q?: string } }>("/api/tasks/:id/link-candidates", async (req) =>
    linkCandidates(db, requireUser(req), parseId(req.params.id), req.query),
  );

  app.post<{ Params: { id: string } }>("/api/tasks/:id/blockers", async (req, reply) => {
    reply.code(201);
    return addBlocker(db, requireUser(req), parseId(req.params.id), req.body);
  });

  app.delete<{ Params: { id: string; blockerId: string } }>("/api/tasks/:id/blockers/:blockerId", async (req) =>
    removeBlocker(db, requireUser(req), parseId(req.params.id), parseId(req.params.blockerId)),
  );

  app.delete<{ Params: { id: string; phaseId: string } }>("/api/tasks/:id/phase-blockers/:phaseId", async (req) =>
    removePhaseBlocker(db, requireUser(req), parseId(req.params.id), parseId(req.params.phaseId)),
  );

  app.post<{ Params: { id: string } }>("/api/tasks/:id/link-subtasks", async (req) =>
    linkSubtasks(db, requireUser(req), parseId(req.params.id), req.body),
  );

  app.post<{ Params: { id: string } }>("/api/tasks/:id/unlink-subtasks", async (req) =>
    unlinkSubtasks(db, requireUser(req), parseId(req.params.id)),
  );

  app.post<{ Params: { id: string } }>("/api/tasks/:id/promote", async (req) =>
    promoteTask(db, requireUser(req), parseId(req.params.id), req.body),
  );

  app.post<{ Params: { id: string } }>("/api/tasks/:id/nest", async (req) =>
    nestTask(db, requireUser(req), parseId(req.params.id), req.body),
  );

  app.delete<{ Params: { id: string } }>("/api/tasks/:id", async (req) =>
    deleteTask(db, requireUser(req), parseId(req.params.id)),
  );
}
