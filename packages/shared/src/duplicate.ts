import { z } from "zod";
export const TASK_TITLE_MAX = 300;
export const COPY_SUFFIX = " (copy)";

/** Title of a duplicated task: "<title> (copy)", truncating the original to stay within the limit. */
export function copyTitle(title: string): string {
  return `${title.slice(0, TASK_TITLE_MAX - COPY_SUFFIX.length).trimEnd()}${COPY_SUFFIX}`;
}

/** Linked duplicate: the new card goes into `phaseId` of the same project (default: the original's phase). */
export const taskLinkedDuplicateSchema = z.object({ phaseId: z.number().int().positive().optional() }).strict();
export type TaskLinkedDuplicateInput = z.input<typeof taskLinkedDuplicateSchema>;
