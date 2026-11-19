import { z } from "zod";

/** Moves a task onto the caller's personal board; the phase defaults to the first. */
export const taskMoveToBoardSchema = z.object({ phaseId: z.number().int().positive().optional() }).strict();
/** Moves a task from the caller's personal board into a phase of a project they can edit. */
export const taskMoveToRoadmapSchema = z
  .object({
    projectId: z.number().int().positive(),
    phaseId: z.number().int().positive(),
  })
  .strict();

/** Moves a task onto its workspace's Team board; the phase defaults to the first. */
export const taskMoveToTeamBoardSchema = z.object({ phaseId: z.number().int().positive().optional() }).strict();

export type TaskMoveToTeamBoardInput = z.input<typeof taskMoveToTeamBoardSchema>;
export type TaskMoveToBoardInput = z.input<typeof taskMoveToBoardSchema>;
export type TaskMoveToRoadmapInput = z.input<typeof taskMoveToRoadmapSchema>;
