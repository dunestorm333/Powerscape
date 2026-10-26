import type { z } from "zod";
import type { ISODate } from "./calendar.js";
import type { Conflict, DateChange, DependencyType, ProjectId } from "./scheduler.js";
import type { projectRole, projectStatus, systemRole, themePreference } from "./schemas.js";

export type SystemRole = z.infer<typeof systemRole>;
export type ThemePreference = z.infer<typeof themePreference>;
export type ProjectRole = z.infer<typeof projectRole>;
export type ProjectStatus = z.infer<typeof projectStatus>;

export interface UserDTO {
  id: number;
  email: string;
  displayName: string;
  systemRole: SystemRole;
  isActive: boolean;
  avatarUrl: string | null;
  themePreference: ThemePreference;
}

export interface ProjectDTO {
  id: ProjectId;
  ownerId: number;
  name: string;
  description: string;
  colorTag: string;
  status: ProjectStatus;
  startDate: ISODate;
  predictedEndDate: ISODate;
  actualEndDate: ISODate | null;
  isPinned: boolean;
  createdAt: string;
  updatedAt: string;
  /** The current user's effective role on this project. */
  myRole: ProjectRole;
}

export interface DependencyDTO {
  id: number;
  sourceProjectId: ProjectId;
  targetProjectId: ProjectId;
  type: DependencyType;
  lagDays: number;
}

export interface MemberDTO {
  userId: number;
  role: ProjectRole;
  displayName: string;
  email: string;
}

export interface ProjectListDTO {
  projects: ProjectDTO[];
  dependencies: DependencyDTO[];
}

export interface ProjectDetailDTO {
  project: ProjectDTO;
  dependencies: DependencyDTO[];
  members: MemberDTO[];
}

export interface ProjectChangeDTO extends DateChange {
  projectId: ProjectId;
}

export interface MoveResultDTO {
  /** The moved project first, then shifted dependents in schedule order. */
  changes: ProjectChangeDTO[];
  conflicts: Conflict[];
  /** Set when the move was applied; pass to the undo endpoint. */
  batchId?: string;
}

export interface DependencyResultDTO {
  dependency: DependencyDTO;
  changes: ProjectChangeDTO[];
  batchId: string;
}

export interface InvitationDTO {
  id: number;
  email: string;
  systemRole: SystemRole;
  invitedBy: number;
  expiresAt: string;
  createdAt: string;
}

export interface InvitationCreatedDTO {
  invitation: InvitationDTO;
  /** Shown once to the admin; the token is stored hashed. */
  inviteUrl: string;
}

export interface InvitationLookupDTO {
  email: string;
  systemRole: SystemRole;
}

export interface AuditEntryDTO {
  id: number;
  userId: number;
  batchId: string;
  action: string;
  entityType: string;
  entityId: number;
  oldValues: unknown;
  newValues: unknown;
  createdAt: string;
}

export interface UndoResultDTO {
  batchId: string;
  changes: ProjectChangeDTO[];
}

export interface ApiErrorDTO {
  error: string;
  details?: unknown;
}
