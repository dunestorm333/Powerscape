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
  undo: (batchId: string) => api<UndoResultDTO>(`/api/audit/batches/${batchId}/undo`, { method: "POST" }),
};
