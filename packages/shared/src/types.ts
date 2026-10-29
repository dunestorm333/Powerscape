import type { z } from "zod";
import type { ISODate } from "./calendar.js";
import type { Quadrant, SlaStatus } from "./eisenhower.js";
import type { PhaseDateChange, Progress, TaskDateChange, TaskStatus } from "./phases.js";
import type { Conflict, DateChange, DependencyType, ProjectId } from "./scheduler.js";
import type {
  notificationType,
  projectRole,
  projectStatus,
  stakeholderRole,
  systemRole,
  themePreference,
} from "./schemas.js";

export type StakeholderRole = z.infer<typeof stakeholderRole>;
export type NotificationType = z.infer<typeof notificationType>;

export interface PhaseDTO {
  id: number;
  projectId: ProjectId;
  name: string;
  description: string;
  orderIndex: number;
  startDate: ISODate;
  /** Derived: the latest task due date, or null while the phase has no tasks. */
  endDate: ISODate | null;
  unblockedAt: string | null;
  progress: Progress;
  /** True while any predecessor phase is incomplete. */
  isBlocked: boolean;
  /** Names of the incomplete predecessor phases ("Waiting on: ..."). */
  waitingOn: string[];
  isBehind: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PhaseDependencyDTO {
  id: number;
  sourcePhaseId: number;
  targetPhaseId: number;
}

export interface TaskDTO {
  id: number;
  projectId: ProjectId;
  phaseId: number;
  orderIndex: number;
  ownerId: number;
  title: string;
  description: string;
  status: TaskStatus;
  startDate: ISODate;
  dueDate: ISODate;
  quadrant: Quadrant;
  quadrantSetAt: string;
  slaStartedAt: string | null;
  slaDueDate: ISODate | null;
  slaStatus: SlaStatus;
  slaMet: boolean | null;
  /** The earlier of the SLA due date and the task's own due date. */
  effectiveDeadline: ISODate;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface QuadrantSlaDTO {
  quadrant: Quadrant;
  targetWorkingDays: number;
  updatedBy: number | null;
  updatedAt: string;
}

export interface StakeholderDTO {
  id: number;
  projectId: ProjectId;
  userId: number;
  role: StakeholderRole;
  displayName: string;
  email: string;
}

export interface TaskStakeholderDTO {
  id: number;
  taskId: number;
  userId: number;
  role: StakeholderRole | null;
  isExcluded: boolean;
}

/** A task's resolved stakeholders: project stakeholders minus exclusions, plus overrides. */
export interface EffectiveStakeholderDTO {
  userId: number;
  role: StakeholderRole;
  displayName: string;
  inherited: boolean;
}

/** GET /api/tasks/:taskId/stakeholders: the resolved list and the task's own override rows. */
export interface TaskStakeholderListDTO {
  effective: EffectiveStakeholderDTO[];
  overrides: TaskStakeholderDTO[];
}

export interface NotificationDTO {
  id: number;
  userId: number;
  type: NotificationType;
  entityType: string;
  entityId: number;
  payload: unknown;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListDTO {
  notifications: NotificationDTO[];
  unreadCount: number;
  /** Pass as `before` to fetch the next (older) page; null on the last page. */
  nextBefore: number | null;
}

export interface PhaseListDTO {
  phases: PhaseDTO[];
  dependencies: PhaseDependencyDTO[];
  tasks: TaskDTO[];
  progress: Progress;
}

export interface PhaseMoveResultDTO {
  /** The moved phase first, then shifted dependents in schedule order. */
  phaseChanges: PhaseDateChange[];
  taskChanges: TaskDateChange[];
  /** True when the move pushes a phase past the project's end, so the UI offers to extend it. */
  exceedsProjectEnd: boolean;
  /** Set when the move was applied; pass to the undo endpoint. */
  batchId?: string;
}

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

/** A roadmap row: the project plus its task roll-up (done ÷ all tasks across its phases, §2.4). */
export interface ProjectListItemDTO extends ProjectDTO {
  progress: Progress;
}

export interface ProjectListDTO {
  projects: ProjectListItemDTO[];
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
