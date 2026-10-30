import { z } from "zod";
import { isoDate } from "./schemas.js";

/** Moves a task onto the caller's personal board; the phase defaults to the first. */
export const taskMoveToBoardSchema = z.object({ phaseId: z.number().int().positive().optional() }).strict();
/** Moves a task from the caller's personal board into a phase of a project they can edit. */
export const taskMoveToRoadmapSchema = z
  .object({
    projectId: z.number().int().positive(),
    phaseId: z.number().int().positive(),
    startDate: isoDate,
    dueDate: isoDate,
  })
  .strict();

export type TaskMoveToBoardInput = z.input<typeof taskMoveToBoardSchema>;
export type TaskMoveToRoadmapInput = z.input<typeof taskMoveToRoadmapSchema>;
