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

/** Moves a task onto its workspace's Unscheduled board; the phase defaults to the first. */
export const taskMoveToTeamBoardSchema = z.object({ phaseId: z.number().int().positive().optional() }).strict();

/**
 * Moves a top-level task to another phase shown on the Unscheduled board: one of the board's own phases
 * or an unscheduled phase of a project in the same workspace, possibly in another project.
 */
export const teamBoardTaskMoveSchema = z
  .object({
    phaseId: z.number().int().positive(),
    orderIndex: z.number().int().min(0).optional(),
  })
  .strict();

/** Links one of the Unscheduled board's own phases to a roadmap project: it becomes that project's last phase. */
export const teamBoardPhaseLinkSchema = z
  .object({
    projectId: z.number().int().positive(),
    /** Where it goes: before this phase of the project. At the end when left out. */
    beforePhaseId: z.number().int().positive().optional(),
  })
  .strict();

/** Takes a project's unscheduled phase back to the Unscheduled board, as a phase with no project. */
export const teamBoardPhaseUnlinkSchema = z
  .object({
    /** Where it goes among the board's own phases: before this one. At the end when left out. */
    beforePhaseId: z.number().int().positive().optional(),
  })
  .strict();

export type TeamBoardPhaseUnlinkInput = z.input<typeof teamBoardPhaseUnlinkSchema>;
export type TeamBoardTaskMoveInput = z.input<typeof teamBoardTaskMoveSchema>;
export type TeamBoardPhaseLinkInput = z.input<typeof teamBoardPhaseLinkSchema>;
export type TaskMoveToTeamBoardInput = z.input<typeof taskMoveToTeamBoardSchema>;
export type TaskMoveToBoardInput = z.input<typeof taskMoveToBoardSchema>;
export type TaskMoveToRoadmapInput = z.input<typeof taskMoveToRoadmapSchema>;
