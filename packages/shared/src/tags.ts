import { z } from "zod";
import { colorTag } from "./schemas.js";

export interface TagDTO {
  id: number;
  name: string;
  /** Hex colour like #6366f1. */
  color: string;
}

export const tagName = z.string().trim().min(1, "Give the tag a name").max(40);
export const tagCreateSchema = z.object({ name: tagName, color: colorTag }).strict();
export const tagUpdateSchema = z
  .object({ name: tagName.optional(), color: colorTag.optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
/** Replaces a task's whole tag set. */
export const tagSetSchema = z.object({ tagIds: z.array(z.number().int().positive()).max(20) }).strict();

export type TagCreateInput = z.input<typeof tagCreateSchema>;
export type TagUpdateInput = z.input<typeof tagUpdateSchema>;
export type TagSetInput = z.input<typeof tagSetSchema>;
