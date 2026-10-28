import type {
  DependencyCreateInput,
  DependencyResultDTO,
  InvitationCreatedDTO,
  InvitationCreateInput,
  InvitationDTO,
  InvitationLookupDTO,
  LoginInput,
  MemberAddInput,
  MemberDTO,
  MoveInput,
  MoveResultDTO,
  PhaseCreateInput,
  PhaseDateChange,
  PhaseDTO,
  PhaseListDTO,
  PhaseUpdateInput,
  StakeholderDTO,
  TaskCreateInput,
  TaskDateChange,
  TaskDTO,
  TaskUpdateInput,
  ProfileUpdateInput,
  ProjectCreateInput,
  ProjectDetailDTO,
  ProjectDTO,
  ProjectListDTO,
  ProjectUpdateInput,
  RegisterInput,
  UndoResultDTO,
  UserDTO,
  UserUpdateInput,
} from "@powerscape/shared";
import { api } from "./client";

/**
 * What every phase/task write returns (backend PhaseScheduleResult): the phases it touched as
 * they are now, any dependent phases shifted, whether a phase now ends after the project, and the
 * undo batch.
 */
export interface PhaseWriteResultDTO {
  phaseChanges: PhaseDateChange[];
  taskChanges: TaskDateChange[];
  phases: PhaseDTO[];
  exceedsProjectEnd: boolean;
  batchId: string;
}

export interface TaskWriteResultDTO extends PhaseWriteResultDTO {
  task: TaskDTO;
}

export const endpoints = {
  // Auth
  me: () => api<UserDTO>("/api/auth/me"),
  updateMe: (body: ProfileUpdateInput) => api<UserDTO>("/api/auth/me", { method: "PATCH", body }),
  login: (body: LoginInput) => api<UserDTO>("/api/auth/local/login", { method: "POST", body }),
  logout: () => api<void>("/api/auth/logout", { method: "POST" }),
  lookupInvitation: (token: string) => api<InvitationLookupDTO>(`/api/auth/invitations/${encodeURIComponent(token)}`),
  register: (body: RegisterInput) => api<UserDTO>("/api/auth/local/register", { method: "POST", body }),

  // Team
  users: () => api<UserDTO[]>("/api/users"),
  updateUser: (id: number, body: UserUpdateInput) => api<UserDTO>(`/api/users/${id}`, { method: "PATCH", body }),
  invitations: () => api<InvitationDTO[]>("/api/invitations"),
  createInvitation: (body: InvitationCreateInput) =>
    api<InvitationCreatedDTO>("/api/invitations", { method: "POST", body }),
  revokeInvitation: (id: number) => api<void>(`/api/invitations/${id}`, { method: "DELETE" }),

  // Projects
  projects: () => api<ProjectListDTO>("/api/projects"),
  project: (id: number) => api<ProjectDetailDTO>(`/api/projects/${id}`),
  createProject: (body: ProjectCreateInput) => api<ProjectDTO>("/api/projects", { method: "POST", body }),
  updateProject: (id: number, body: ProjectUpdateInput) =>
    api<ProjectDTO>(`/api/projects/${id}`, { method: "PATCH", body }),
  archiveProject: (id: number) => api<ProjectDTO>(`/api/projects/${id}`, { method: "DELETE" }),
  previewMove: (id: number, body: MoveInput) =>
    api<MoveResultDTO>(`/api/projects/${id}/move/preview`, { method: "POST", body }),
  move: (id: number, body: MoveInput) => api<MoveResultDTO>(`/api/projects/${id}/move`, { method: "POST", body }),
  addDependency: (successorId: number, body: DependencyCreateInput) =>
    api<DependencyResultDTO>(`/api/projects/${successorId}/dependencies`, { method: "POST", body }),
  removeDependency: (projectId: number, depId: number) =>
    api<{ batchId: string }>(`/api/projects/${projectId}/dependencies/${depId}`, { method: "DELETE" }),
  addMember: (projectId: number, body: MemberAddInput) =>
    api<MemberDTO[]>(`/api/projects/${projectId}/members`, { method: "POST", body }),
  removeMember: (projectId: number, userId: number) =>
    api<MemberDTO[]>(`/api/projects/${projectId}/members/${userId}`, { method: "DELETE" }),

  // Phases and tasks (§6.1 TASK PHASES, TASKS)
  phases: (projectId: number) => api<PhaseListDTO>(`/api/projects/${projectId}/phases`),
  createPhase: (projectId: number, body: PhaseCreateInput) =>
    api<PhaseDTO & { batchId: string }>(`/api/projects/${projectId}/phases`, { method: "POST", body }),
  updatePhase: (id: number, body: PhaseUpdateInput) =>
    api<PhaseDTO & { batchId: string }>(`/api/phases/${id}`, { method: "PATCH", body }),
  reorderPhases: (projectId: number, phaseIds: number[]) =>
    api<PhaseListDTO & { batchId: string }>(`/api/projects/${projectId}/phases/reorder`, {
      method: "POST",
      body: { phaseIds },
    }),
  deletePhase: (id: number, moveTasksTo?: number) =>
    api<PhaseWriteResultDTO>(`/api/phases/${id}${moveTasksTo === undefined ? "" : `?moveTasksTo=${moveTasksTo}`}`, {
      method: "DELETE",
    }),
  createTask: (projectId: number, body: TaskCreateInput) =>
    api<TaskWriteResultDTO>(`/api/projects/${projectId}/tasks`, { method: "POST", body }),
  updateTask: (id: number, body: TaskUpdateInput) => api<TaskWriteResultDTO>(`/api/tasks/${id}`, { method: "PATCH", body }),
  deleteTask: (id: number) => api<PhaseWriteResultDTO>(`/api/tasks/${id}`, { method: "DELETE" }),
  stakeholders: (projectId: number) => api<StakeholderDTO[]>(`/api/projects/${projectId}/stakeholders`),

  undo: (batchId: string) => api<UndoResultDTO>(`/api/audit/batches/${batchId}/undo`, { method: "POST" }),
};
