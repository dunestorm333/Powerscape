import { z } from "zod";
import { workspaceRole } from "./schemas.js";
import type { UserDTO } from "./types.js";

const positiveId = z.number().int().positive();

/** A workspace as its members see it; `myRole` is null for the Global Admin of a workspace they aren't a member of. */
export interface WorkspaceDTO {
  id: number;
  name: string;
  myRole: z.infer<typeof workspaceRole> | null;
}

/** One row of a workspace's member list. */
export interface WorkspaceMemberDTO {
  userId: number;
  displayName: string;
  email: string;
  avatarUrl: string | null;
  accentColor: string;
  isActive: boolean;
  role: z.infer<typeof workspaceRole>;
  /** The Global Admin is a project admin everywhere, whatever their membership says. */
  isGlobalAdmin: boolean;
}

/** The Settings > Team list: every user with their workspace memberships (Global Admin only). */
export interface TeamUserDTO extends UserDTO {
  workspaces: { id: number; name: string; role: z.infer<typeof workspaceRole> }[];
}

/** How a workspace's name reads in lists: trimmed, unique regardless of case (enforced by the database). */
export const workspaceName = z.string().trim().min(1, "Give the workspace a name").max(100);

export const workspaceCreateSchema = z.object({ name: workspaceName }).strict();
export const workspaceUpdateSchema = z.object({ name: workspaceName }).strict();

export type WorkspaceCreateInput = z.input<typeof workspaceCreateSchema>;
export type WorkspaceUpdateInput = z.input<typeof workspaceUpdateSchema>;

/** Adds an existing user to a workspace; the role defaults to plain member. */
export const workspaceMemberAddSchema = z
  .object({
    userId: positiveId,
    role: workspaceRole.default("member"),
  })
  .strict();

/** Changes a member's role on a workspace. */
export const workspaceMemberUpdateSchema = z.object({ role: workspaceRole }).strict();

/** Remembers the signed-in user's current workspace. */
export const workspaceSwitchSchema = z.object({ workspaceId: positiveId }).strict();

export type WorkspaceMemberAddInput = z.input<typeof workspaceMemberAddSchema>;
export type WorkspaceMemberUpdateInput = z.input<typeof workspaceMemberUpdateSchema>;
export type WorkspaceSwitchInput = z.input<typeof workspaceSwitchSchema>;

/**
 * Hands the Global Admin role to another user: their id and the current Global Admin's own
 * password, verified before anything changes.
 */
export const adminTransferSchema = z
  .object({
    targetUserId: positiveId,
    password: z.string().min(1).max(200),
  })
  .strict();

export type AdminTransferInput = z.input<typeof adminTransferSchema>;
