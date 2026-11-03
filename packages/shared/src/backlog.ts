import { z } from "zod";

const positiveId = z.number().int().positive();

/** A task created straight into the shared backlog: its owner is optional and defaults to none. */
export const backlogTaskCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(300),
    description: z.string().max(10_000).default(""),
    ownerId: positiveId.nullable().optional(),
  })
  .strict();

/** Moving an existing task (with its sub-tasks) to the shared backlog. */
export const taskMoveToBacklogSchema = z.object({}).strict();

/** The workspace-wide order of the backlog's cards. */
export const backlogReorderSchema = z
  .object({ taskIds: z.array(positiveId).min(1) })
  .strict()
  .refine((v) => new Set(v.taskIds).size === v.taskIds.length, "A task can only be listed once");

export type BacklogTaskCreateInput = z.input<typeof backlogTaskCreateSchema>;
export type TaskMoveToBacklogInput = z.input<typeof taskMoveToBacklogSchema>;
export type BacklogReorderInput = z.input<typeof backlogReorderSchema>;

/** A backlog task may have no reminder: they are disabled there. */
export const BACKLOG_REMINDER_NOTE = "Backlog tasks have no reminder";
