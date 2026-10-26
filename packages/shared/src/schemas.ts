import { z } from "zod";
import { isValidDate } from "./calendar.js";

export const isoDate = z.string().refine(isValidDate, "Must be a date in YYYY-MM-DD format");

export const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Must be a valid email address");

export const systemRole = z.enum(["admin", "member"]);
export const themePreference = z.enum(["system", "light", "dark"]);
export const projectRole = z.enum(["viewer", "editor", "admin"]);
export const projectStatus = z.enum(["planning", "active", "on_hold", "completed", "archived"]);
export const dependencyType = z.enum(["FS", "SS", "FF"]);
export const colorTag = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Must be a hex colour like #6366f1");

export const PASSWORD_MIN_LENGTH = 12;
export const password = z.string().min(PASSWORD_MIN_LENGTH, `Must be at least ${PASSWORD_MIN_LENGTH} characters`).max(200);

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(200),
});

export const registerSchema = z.object({
  token: z.string().min(1),
  displayName: z.string().trim().min(1).max(100),
  password,
});

/** Changes the signed-in user makes to their own account. */
export const profileUpdateSchema = z
  .object({
    displayName: z.string().trim().min(1).max(100),
    themePreference,
  })
  .partial();

export const invitationCreateSchema = z.object({
  email,
  systemRole: systemRole.default("member"),
});

export const userUpdateSchema = z
  .object({
    systemRole: systemRole,
    isActive: z.boolean(),
  })
  .partial();

const dateRange = <T extends { startDate: string; predictedEndDate: string }>(v: T) =>
  v.predictedEndDate >= v.startDate;
const dateRangeMessage = { message: "End date must be on or after the start date", path: ["predictedEndDate"] };

export const projectCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(10_000).default(""),
    colorTag: colorTag.default("#6366f1"),
    status: projectStatus.exclude(["archived"]).default("planning"),
    startDate: isoDate,
    predictedEndDate: isoDate,
    ownerId: z.number().int().positive().optional(),
    isPinned: z.boolean().default(false),
  })
  .refine(dateRange, dateRangeMessage);

/** Dates are changed only through the move endpoint, so auto-shift always runs. */
export const projectUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(10_000),
    colorTag,
    status: projectStatus,
    ownerId: z.number().int().positive(),
    isPinned: z.boolean(),
    actualEndDate: isoDate.nullable(),
  })
  .partial();

export const moveSchema = z
  .object({
    startDate: isoDate,
    predictedEndDate: isoDate,
  })
  .refine(dateRange, dateRangeMessage);

export const dependencyCreateSchema = z.object({
  predecessorId: z.number().int().positive(),
  type: dependencyType.default("FS"),
  lagDays: z.number().int().min(-365).max(365).default(0),
});

export const memberAddSchema = z.object({
  userId: z.number().int().positive(),
  role: projectRole,
});

export type LoginInput = z.input<typeof loginSchema>;
export type RegisterInput = z.input<typeof registerSchema>;
export type InvitationCreateInput = z.input<typeof invitationCreateSchema>;
export type ProfileUpdateInput = z.input<typeof profileUpdateSchema>;
export type UserUpdateInput = z.input<typeof userUpdateSchema>;
export type ProjectCreateInput = z.input<typeof projectCreateSchema>;
export type ProjectUpdateInput = z.input<typeof projectUpdateSchema>;
export type MoveInput = z.input<typeof moveSchema>;
export type DependencyCreateInput = z.input<typeof dependencyCreateSchema>;
export type MemberAddInput = z.input<typeof memberAddSchema>;
