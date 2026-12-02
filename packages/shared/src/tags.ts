import { z } from "zod";
import { colorTag } from "./schemas.js";

export interface TagDTO {
  id: number;
  name: string;
  /** Hex colour like #6366f1. */
  color: string;
}

export const tagName = z.string().trim().min(1, "Give the tag a name").max(40);
/** Which tag list a tag is created in: the current workspace's, or the user's personal one for Personal Board. */
export const tagScope = z.enum(["workspace", "personal"]);
export const tagCreateSchema = z
  .object({ name: tagName, color: colorTag, scope: tagScope.optional() })
  .strict();
export const tagUpdateSchema = z
  .object({ name: tagName.optional(), color: colorTag.optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
/** Replaces a task's whole tag set. */
export const tagSetSchema = z.object({ tagIds: z.array(z.number().int().positive()).max(20) }).strict();

export type TagCreateInput = z.input<typeof tagCreateSchema>;
export type TagUpdateInput = z.input<typeof tagUpdateSchema>;
export type TagSetInput = z.input<typeof tagSetSchema>;

// ---- Project tags (their own list, separate from task tags) ----

export interface ProjectTagDTO {
  id: number;
  name: string;
  /** Hex colour like #6366f1. */
  color: string;
}

export const projectTagCreateSchema = tagCreateSchema;
export const projectTagUpdateSchema = tagUpdateSchema;
/** Replaces a project's whole tag set; `primaryTagId` must be one of `tagIds` (omitted keeps the current one). */
export const projectTagSetSchema = z
  .object({
    tagIds: z.array(z.number().int().positive()).max(20),
    primaryTagId: z.number().int().positive().nullable().optional(),
  })
  .strict();
/** Adds one tag to a project (drag and drop). */
export const projectTagAddSchema = z.object({ tagId: z.number().int().positive() }).strict();

export type ProjectTagCreateInput = z.input<typeof projectTagCreateSchema>;
export type ProjectTagUpdateInput = z.input<typeof projectTagUpdateSchema>;
export type ProjectTagSetInput = z.input<typeof projectTagSetSchema>;
export type ProjectTagAddInput = z.input<typeof projectTagAddSchema>;
