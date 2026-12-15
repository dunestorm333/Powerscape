import type {
  BackupStatusDTO,
  WorkspaceSettingsDTO,
  ActivityPageDTO,
  CommentReadResultDTO,
  MentionCandidateListDTO,
  ReferenceCandidateListDTO,
  TaskCommentPageDTO,
  TaskCommentResultDTO,
  ApiErrorDTO,
  AppConfigDTO,
  BrandingDTO,
  LogoVariant,
  ArchiveDTO,
  BacklogDTO,
  BacklogTaskCreateInput,
  DependencyCreateInput,
  DependencyResultDTO,
  InvitationCreateInput,
  InvitationCreateResultDTO,
  AdminTransferInput,
  TeamUserDTO,
  WorkspaceDTO,
  WorkspaceMemberDTO,
  WorkspaceRole,
  InvitationDTO,
  InvitationLookupDTO,
  LinkCandidateDTO,
  ImageUploadDTO,
  LoginInput,
  MailTestResultDTO,
  EmailChangePendingDTO,
  NotificationTemplateDTO,
  NotificationSettingsEdit,
  MemberAddInput,
  MeDTO,
  MemberDTO,
  MoveInput,
  MoveResultDTO,
  NotificationDTO,
  NotificationListDTO,
  PasswordChangeInput,
  PasswordResetConfirmInput,
  PasswordResetRequestInput,
  PasswordResetSendDTO,
  PhaseCreateInput,
  PhaseDependencyDTO,
  PhaseDateChange,
  PhaseScheduleInput,
  ProjectChangeDTO,
  ReminderChange,
  PhaseDTO,
  PhaseListDTO,
  PhaseUpdateInput,
  PinnedTaskDTO,
  SearchResultsDTO,
  SearchCompletion,
  TaskPriority,
  SearchKind,
  SearchScope,
  ProjectTagAddInput,
  ProjectTagCreateInput,
  ProjectTagDTO,
  ProjectTagSetInput,
  ProjectTagUpdateInput,
  TagCreateInput,
  TagDTO,
  TagUpdateInput,
  TeamOverviewDTO,
  DashboardDTO,
  DashboardScope,
  SubscriberDTO,
  SubscriberRole,
  TaskCreateInput,
  TaskSubscriberListDTO,
  TaskSubscriberSetInput,
  TaskDTO,
  TaskMoveToBacklogInput,
  TaskMoveToBoardInput,
  TaskMoveToTeamBoardInput,
  TeamBoardPhaseLinkInput,
  TeamBoardPhaseUnlinkInput,
  TeamBoardTaskMoveInput,
  TaskMoveToRoadmapInput,
  TaskLinkInput,
  TaskNestInput,
  TaskPromoteInput,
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
import { api, ApiError } from "./client";
import { CLIENT_ID, CLIENT_ID_HEADER } from "./clientId";

// ---- Personal API keys for the MCP server ----
import type { ApiKeyCreatedDTO, ApiKeyDTO, CreateApiKeyInput, ViewFiltersDTO } from "@powerscape/shared";
export type { ApiKeyCreatedDTO, ApiKeyDTO, CreateApiKeyInput };

/**
 * What every phase/task write returns (backend PhaseScheduleResult): the phases it touched as
 * they are now, any dependent phases shifted, whether a phase now ends after the project, and the
 * undo batch.
 */
export interface PhaseWriteResultDTO {
  phaseChanges: PhaseDateChange[];
  reminderChanges: ReminderChange[];
  phases: PhaseDTO[];
  exceedsProjectEnd: boolean;
  /** Set when a phase now starts before the project, which moved its start earlier to match. */
  projectStartChange?: { oldStart: string; newStart: string } | null;
  /** Projects the change also moved (the Schedule dialog can set the project's dates too). */
  projectChanges?: ProjectChangeDTO[];
  batchId: string;
}

export interface TaskWriteResultDTO extends PhaseWriteResultDTO {
  task: TaskDTO;
}

/** POST /api/tasks/:id/link-subtasks and /unlink-subtasks: the task acted on and its (former) partner. */
export interface LinkResultDTO extends TaskWriteResultDTO {
  /** The other tasks whose link changed: the target (and its group) when linking, those left behind when unlinking. */
  partners: TaskDTO[];
}

/** POST /api/phases/:id/move(/preview): the shift, the touched phases as they are (or would be). */
export type PhaseMoveWriteDTO = Omit<PhaseWriteResultDTO, "batchId"> & { batchId?: string };

/** POST /api/projects/:id/phases: the new phase, unscheduled (a roadmap phase has no dates yet). */
export type PhaseCreateWriteDTO = PhaseDTO & { batchId: string };

/** POST /api/phases/:id/dependencies: the link plus what it shifted. */
export interface PhaseDependencyWriteDTO extends PhaseWriteResultDTO {
  dependency: PhaseDependencyDTO;
}

export interface TaskSubscriberWriteDTO extends TaskSubscriberListDTO {
  batchId: string | null;
}

/**
 * POST /api/tasks/:id/images: uploads the file's raw bytes for a task's description. Not `api()`,
 * which JSON-encodes the body; the image goes over as application/octet-stream.
 */
export async function uploadTaskImage(taskId: number, file: File): Promise<ImageUploadDTO> {
  const res = await fetch(`/api/tasks/${taskId}/images?name=${encodeURIComponent(file.name)}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", [CLIENT_ID_HEADER]: CLIENT_ID },
    body: file,
    credentials: "same-origin",
  });
  const data = (await res.json().catch(() => null)) as ImageUploadDTO | ApiErrorDTO | null;
  if (!res.ok) {
    const err = data as ApiErrorDTO | null;
    throw new ApiError(res.status, err?.error ?? res.statusText);
  }
  return data as ImageUploadDTO;
}

/**
 * PUT /api/branding/logos/:variant: uploads a logo's raw bytes into one slot (Settings > Global).
 * Not `api()`, which JSON-encodes the body.
 */
export async function uploadLogo(variant: LogoVariant, file: File): Promise<BrandingDTO> {
  const res = await fetch(`/api/branding/logos/${variant}`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream", [CLIENT_ID_HEADER]: CLIENT_ID },
    body: file,
    credentials: "same-origin",
  });
  const data = (await res.json().catch(() => null)) as BrandingDTO | ApiErrorDTO | null;
  if (!res.ok) {
    const err = data as ApiErrorDTO | null;
    throw new ApiError(res.status, err?.error ?? res.statusText);
  }
  return data as BrandingDTO;
}

/**
 * PUT /api/auth/me/background: uploads the user's board background (the Profile page).
 * Not `api()`, which JSON-encodes the body.
 */
export async function uploadBackground(file: File): Promise<MeDTO> {
  const res = await fetch("/api/auth/me/background", {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream", [CLIENT_ID_HEADER]: CLIENT_ID },
    body: file,
    credentials: "same-origin",
  });
  const data = (await res.json().catch(() => null)) as MeDTO | ApiErrorDTO | null;
  if (!res.ok) {
    const err = data as ApiErrorDTO | null;
    throw new ApiError(res.status, err?.error ?? res.statusText);
  }
  return data as MeDTO;
}

/** A project's tag set after a change. */
export interface ProjectTagsResult {
  tagIds: number[];
  primaryTagId: number | null;
}

/** What happens to a deleted phase's tasks: they move to another phase of its project, or are archived. */
export interface PhaseDeleteChoice {
  moveTasksTo?: number;
  archiveTasks?: boolean;
}

export const endpoints = {
  // Instance configuration (public)
  appConfig: () => api<AppConfigDTO>("/api/config"),
  updateBranding: (appName: string | null) => api<BrandingDTO>("/api/branding", { method: "PATCH", body: { appName } }),
  removeLogo: (variant: LogoVariant) => api<BrandingDTO>(`/api/branding/logos/${variant}`, { method: "DELETE" }),

  // Workspace settings (Settings > General)
  workspaceSettings: () => api<WorkspaceSettingsDTO>("/api/workspace/settings"),
  updateWorkspaceSettings: (body: Partial<WorkspaceSettingsDTO>) =>
    api<WorkspaceSettingsDTO>("/api/workspace/settings", { method: "PATCH", body }),

  // Backups (Settings > Backups): admin-only
  backups: () => api<BackupStatusDTO>("/api/backups"),
  runBackup: () => api<BackupStatusDTO>("/api/backups/run", { method: "POST" }),

  // Auth
  me: () => api<MeDTO>("/api/auth/me"),
  updateMe: (body: ProfileUpdateInput) => api<MeDTO>("/api/auth/me", { method: "PATCH", body }),
  removeBackground: () => api<MeDTO>("/api/auth/me/background", { method: "DELETE" }),
  login: (body: LoginInput) => api<MeDTO>("/api/auth/local/login", { method: "POST", body }),
  logout: () => api<void>("/api/auth/logout", { method: "POST" }),
  lookupInvitation: (token: string) => api<InvitationLookupDTO>(`/api/auth/invitations/${encodeURIComponent(token)}`),
  register: (body: RegisterInput) => api<MeDTO>("/api/auth/local/register", { method: "POST", body }),
  /** "Forgot password?": the answer is the same whichever address was named. */
  requestPasswordReset: (body: PasswordResetRequestInput) => api<{ message: string }>("/api/auth/password-reset", { method: "POST", body }),
  /** Redeem a reset link's token with a new password. */
  resetPassword: (token: string, body: PasswordResetConfirmInput) =>
    api<void>(`/api/auth/password-reset/${encodeURIComponent(token)}`, { method: "POST", body }),
  /** Change one's own password from the Profile page; stays signed in on this device. */
  changePassword: (body: PasswordChangeInput) => api<void>("/api/auth/me/password", { method: "POST", body }),
  /** The signed-in user's active API keys. */
  apiKeys: () => api<ApiKeyDTO[]>("/api/auth/me/api-keys"),
  /** Creates a key; the full token is in the response and can't be fetched again. */
  createApiKey: (body: CreateApiKeyInput) => api<ApiKeyCreatedDTO>("/api/auth/me/api-keys", { method: "POST", body }),
  revokeApiKey: (id: number) => api<void>(`/api/auth/me/api-keys/${id}`, { method: "DELETE" }),

  // Workspaces
  workspaces: () => api<{ workspaces: WorkspaceDTO[] }>("/api/workspaces"),
  createWorkspace: (name: string) => api<WorkspaceDTO>("/api/workspaces", { method: "POST", body: { name } }),
  renameWorkspace: (id: number, name: string) => api<WorkspaceDTO>(`/api/workspaces/${id}`, { method: "PATCH", body: { name } }),
  deleteWorkspace: (id: number) => api<void>(`/api/workspaces/${id}`, { method: "DELETE" }),
  workspaceMembers: (id: number) => api<WorkspaceMemberDTO[]>(`/api/workspaces/${id}/members`),
  addWorkspaceMember: (id: number, userId: number, role: WorkspaceRole) =>
    api<unknown>(`/api/workspaces/${id}/members`, { method: "POST", body: { userId, role } }),
  updateWorkspaceMember: (id: number, userId: number, role: WorkspaceRole) =>
    api<unknown>(`/api/workspaces/${id}/members/${userId}`, { method: "PATCH", body: { role } }),
  removeWorkspaceMember: (id: number, userId: number) => api<void>(`/api/workspaces/${id}/members/${userId}`, { method: "DELETE" }),
  /** Makes `taskId` wait on `blockerId`. */
  addBlocker: (taskId: number, blockerId: number) => api<TaskDTO>(`/api/tasks/${taskId}/blockers`, { method: "POST", body: { blockerId } }),
  removeBlocker: (taskId: number, blockerId: number) => api<TaskDTO>(`/api/tasks/${taskId}/blockers/${blockerId}`, { method: "DELETE" }),
  /** Makes `taskId` wait on phase `phaseId` until every task in it is done. */
  addPhaseBlocker: (taskId: number, phaseId: number) => api<TaskDTO>(`/api/tasks/${taskId}/blockers`, { method: "POST", body: { phaseId } }),
  removePhaseBlocker: (taskId: number, phaseId: number) => api<TaskDTO>(`/api/tasks/${taskId}/phase-blockers/${phaseId}`, { method: "DELETE" }),
  /** The signed-in user's saved filters, by view. */
  viewFilters: () => api<ViewFiltersDTO>("/api/me/filters"),
  saveViewFilters: (key: string, filters: unknown) => api<{ filters: unknown }>(`/api/me/filters/${key}`, { method: "PUT", body: filters }),
  /** Remembers the signed-in user's current workspace on the server. */
  switchWorkspace: (workspaceId: number) =>
    api<{ currentWorkspaceId: number }>("/api/me/workspace", { method: "PUT", body: { workspaceId } }),

  // Team
  users: () => api<UserDTO[]>("/api/users"),
  /**
   * For a workspace admin's "Manage members…" add field: the active members of every workspace
   * they administer (the plain list holds only the current workspace's members).
   */
  allUsers: () => api<UserDTO[]>("/api/users?all=1"),
  /** Settings > Team (Global Admin): every user with their workspace memberships. */
  team: () => api<TeamUserDTO[]>("/api/team"),
  /** Hands the Global Admin role to another user; the current Global Admin's password confirms it. */
  transferGlobalAdmin: (body: AdminTransferInput) => api<UserDTO>("/api/admin/transfer", { method: "POST", body }),
  updateUser: (id: number, body: UserUpdateInput) => api<UserDTO>(`/api/users/${id}`, { method: "PATCH", body }),
  /** Admin: email the user a reset link, or hand back one to pass on when mail is off. */
  sendPasswordReset: (id: number) => api<PasswordResetSendDTO>(`/api/users/${id}/password-reset`, { method: "POST" }),
  /** Admin: revoke every active API key of a user. */
  revokeUserApiKeys: (id: number) => api<{ revoked: number }>(`/api/users/${id}/api-keys`, { method: "DELETE" }),
  deleteUser: (id: number) => api<void>(`/api/users/${id}`, { method: "DELETE" }),
  invitations: () => api<InvitationDTO[]>("/api/invitations"),
  /** A fresh invitation, or `{ appliedDirectly: true }` when the address already has an account. */
  createInvitation: (body: InvitationCreateInput) =>
    api<InvitationCreateResultDTO>("/api/invitations", { method: "POST", body }),
  /** Admin: new token for a pending invitation (the old link dies), emailed again. */
  resendInvitation: (id: number) => api<InvitationCreateResultDTO>(`/api/invitations/${id}/resend`, { method: "POST" }),
  revokeInvitation: (id: number) => api<void>(`/api/invitations/${id}`, { method: "DELETE" }),

  // Mail setup check: admin-only, refused while mail is off.
  // `to` defaults to the admin's own address.
  sendTestEmail: (body: { to?: string } = {}) => api<MailTestResultDTO>("/api/mail/test", { method: "POST", body }),

  // Email change (Profile page) and its confirmation link
  requestEmailChange: (body: { newEmail: string; currentPassword?: string }) =>
    api<EmailChangePendingDTO>("/api/auth/me/email", { method: "POST", body }),
  resendEmailChange: () => api<EmailChangePendingDTO>("/api/auth/me/email/resend", { method: "POST" }),
  cancelEmailChange: () => api<void>("/api/auth/me/email", { method: "DELETE" }),
  confirmEmailChange: (token: string) => api<MeDTO>("/api/auth/me/email/confirm", { method: "POST", body: { token } }),

  // Workspace notification template (system admins)
  notificationTemplate: () => api<NotificationTemplateDTO>("/api/notifications/template"),
  updateNotificationTemplate: (body: NotificationSettingsEdit) =>
    api<NotificationTemplateDTO>("/api/notifications/template", { method: "PATCH", body }),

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
  members: (projectId: number) => api<MemberDTO[]>(`/api/projects/${projectId}/members`),
  addMember: (projectId: number, body: MemberAddInput) =>
    api<MemberDTO[]>(`/api/projects/${projectId}/members`, { method: "POST", body }),
  /** `reassignTo` hands the removed member's tasks in the project to another member first. */
  removeMember: (projectId: number, userId: number, reassignTo?: number) =>
    api<MemberDTO[]>(`/api/projects/${projectId}/members/${userId}${reassignTo === undefined ? "" : `?reassignTo=${reassignTo}`}`, { method: "DELETE" }),

  // Phases and tasks
  phases: (projectId: number) => api<PhaseListDTO>(`/api/projects/${projectId}/phases`),
  createPhase: (projectId: number, body: PhaseCreateInput) =>
    api<PhaseCreateWriteDTO>(`/api/projects/${projectId}/phases`, { method: "POST", body }),
  updatePhase: (id: number, body: PhaseUpdateInput) =>
    api<PhaseDTO & { batchId: string }>(`/api/phases/${id}`, { method: "PATCH", body }),
  reorderPhases: (projectId: number, phaseIds: number[]) =>
    api<PhaseListDTO & { batchId: string }>(`/api/projects/${projectId}/phases/reorder`, {
      method: "POST",
      body: { phaseIds },
    }),
  /** Deletes a phase, moving its tasks to `moveTasksTo` or archiving them. */
  deletePhase: (id: number, choice: PhaseDeleteChoice = {}) =>
    api<PhaseWriteResultDTO>(
      `/api/phases/${id}${choice.archiveTasks ? "?archiveTasks=1" : choice.moveTasksTo === undefined ? "" : `?moveTasksTo=${choice.moveTasksTo}`}`,
      { method: "DELETE" },
    ),
  createTask: (projectId: number, body: TaskCreateInput) =>
    api<TaskWriteResultDTO>(`/api/projects/${projectId}/tasks`, { method: "POST", body }),
  duplicateTask: (id: number) => api<TaskWriteResultDTO>(`/api/tasks/${id}/duplicate`, { method: "POST" }),
  /**
   * Promotes a sub-task to a top-level task, placed after its parent or at `place` (a phase and an
   * index among its top-level tasks); the backend refuses a top-level task, and a mirrored one leaves
   * every linked task's list.
   */
  promoteTask: (id: number, place?: TaskPromoteInput) =>
    api<TaskWriteResultDTO>(`/api/tasks/${id}/promote`, { method: "POST", ...(place ? { body: place } : {}) }),
  /** Makes a task (or another task's sub-task) a sub-task of `parentId`; one undoable batch. */
  nestTask: (id: number, body: TaskNestInput) => api<TaskWriteResultDTO>(`/api/tasks/${id}/nest`, { method: "POST", body }),
  /** Candidates to link `id`'s sub-tasks to: other top-level, unlinked tasks of the same board, searchable by title. */
  linkCandidates: (id: number, q = "") =>
    api<LinkCandidateDTO[]>(`/api/tasks/${id}/link-candidates${q.trim() === "" ? "" : `?q=${encodeURIComponent(q.trim())}`}`),
  /** Links the task's sub-tasks to another task's (one undoable batch); `mode` resolves a SUBTASKS_CONFLICT (409). */
  linkSubtasks: (id: number, body: TaskLinkInput) => api<LinkResultDTO>(`/api/tasks/${id}/link-subtasks`, { method: "POST", body }),
  /** Unlinks the task from its partner; each keeps its own copy of the shared sub-tasks. */
  unlinkSubtasks: (id: number) => api<LinkResultDTO>(`/api/tasks/${id}/unlink-subtasks`, { method: "POST" }),
  updateTask: (id: number, body: TaskUpdateInput) => api<TaskWriteResultDTO>(`/api/tasks/${id}`, { method: "PATCH", body }),
  pinnedTasks: () => api<PinnedTaskDTO[]>("/api/tasks/pinned"),

  // ---- Tags, personal board, team overview, search ----
  tags: () => api<TagDTO[]>("/api/tags"),
  /** The signed-in user's personal task tags, used on the Personal Board. */
  personalTags: () => api<TagDTO[]>("/api/tags?scope=personal"),
  /** A single task, wherever it lives; carries `workspaceId` so a link can switch workspace first. */
  task: (id: number) => api<TaskDTO>(`/api/tasks/${id}`),
  createTag: (body: TagCreateInput) => api<TagDTO>("/api/tags", { method: "POST", body }),
  updateTag: (id: number, body: TagUpdateInput) => api<TagDTO>(`/api/tags/${id}`, { method: "PATCH", body }),
  deleteTag: (id: number) => api<void>(`/api/tags/${id}`, { method: "DELETE" }),
  projectTags: () => api<ProjectTagDTO[]>("/api/project-tags"),
  createProjectTag: (body: ProjectTagCreateInput) => api<ProjectTagDTO>("/api/project-tags", { method: "POST", body }),
  updateProjectTag: (id: number, body: ProjectTagUpdateInput) => api<ProjectTagDTO>(`/api/project-tags/${id}`, { method: "PATCH", body }),
  deleteProjectTag: (id: number) => api<void>(`/api/project-tags/${id}`, { method: "DELETE" }),
  setProjectTags: (projectId: number, body: ProjectTagSetInput) =>
    api<ProjectTagsResult>(`/api/projects/${projectId}/tags`, { method: "PUT", body }),
  addProjectTag: (projectId: number, body: ProjectTagAddInput) =>
    api<ProjectTagsResult>(`/api/projects/${projectId}/tags`, { method: "POST", body }),
  setTaskTags: (taskId: number, tagIds: number[]) => api<TaskDTO & { batchId: string | null }>(`/api/tasks/${taskId}/tags`, { method: "PUT", body: { tagIds } }),
  personalProject: () => api<ProjectDetailDTO>("/api/personal-project"),
  /** The current workspace's Team Board: a hidden project every member edits. */
  teamBoard: () => api<ProjectDetailDTO>("/api/team-board"),
  // ---- The backlog ----
  backlog: () => api<BacklogDTO>("/api/backlog"),
  createBacklogTask: (body: BacklogTaskCreateInput) =>
    api<TaskDTO & { batchId: string }>("/api/backlog/tasks", { method: "POST", body }),
  reorderBacklog: (taskIds: number[]) =>
    api<{ tasks: TaskDTO[]; batchId: string }>("/api/backlog/reorder", { method: "POST", body: { taskIds } }),
  moveTaskToBacklog: (taskId: number, body: TaskMoveToBacklogInput = {}) =>
    api<TaskDTO & { batchId: string }>(`/api/tasks/${taskId}/move-to-backlog`, { method: "POST", body }),
  moveTaskToBoard: (taskId: number, body: TaskMoveToBoardInput = {}) =>
    api<TaskDTO & { batchId: string | null }>(`/api/tasks/${taskId}/move-to-board`, { method: "POST", body }),
  moveTaskToTeamBoard: (taskId: number, body: TaskMoveToTeamBoardInput = {}) =>
    api<TaskDTO & { batchId: string }>(`/api/tasks/${taskId}/move-to-team-board`, { method: "POST", body }),
  /** Moves a task to another phase on the Team Board, possibly of another project. */
  moveTaskOnTeamBoard: (taskId: number, body: TeamBoardTaskMoveInput) =>
    api<TaskDTO & { batchId: string }>(`/api/tasks/${taskId}/team-board-move`, { method: "POST", body }),
  /** Links one of the Team Board's own phases to a project, as that project's last phase. */
  linkPhase: (phaseId: number, body: TeamBoardPhaseLinkInput) =>
    api<PhaseDTO & { batchId: string }>(`/api/phases/${phaseId}/link`, { method: "POST", body }),
  /** Takes a project's unscheduled phase back to the Team Board, with no project. */
  unlinkPhase: (phaseId: number, body: TeamBoardPhaseUnlinkInput = {}) =>
    api<PhaseDTO & { batchId: string }>(`/api/phases/${phaseId}/unlink`, { method: "POST", body }),
  moveTaskToRoadmap: (taskId: number, body: TaskMoveToRoadmapInput) =>
    api<TaskDTO & { batchId: string | null }>(`/api/tasks/${taskId}/move-to-roadmap`, { method: "POST", body }),
  teamOverview: () => api<TeamOverviewDTO>("/api/overview/team"),
  /** The Home dashboard for the current workspace, or `workspaceId` when given. */
  dashboard: (scope: DashboardScope, workspaceId?: number) => {
    const params = new URLSearchParams({ scope });
    if (workspaceId !== undefined) params.set("workspaceId", String(workspaceId));
    return api<DashboardDTO>(`/api/dashboard?${params}`);
  },
  search: (p: {
    q: string;
    scope: SearchScope;
    owners?: readonly number[];
    tags?: readonly number[];
    projects?: readonly number[];
    phases?: readonly number[];
    kinds?: readonly SearchKind[];
    completion?: SearchCompletion;
    priorities?: readonly TaskPriority[];
  }) => {
    const params = new URLSearchParams({ q: p.q, scope: p.scope });
    if (p.completion) params.set("completion", p.completion);
    for (const [key, ids] of [
      ["owners", p.owners],
      ["tags", p.tags],
      ["projects", p.projects],
      ["phases", p.phases],
      ["kinds", p.kinds],
      ["priorities", p.priorities],
    ] as const) {
      if (ids && ids.length > 0) params.set(key, ids.join(","));
    }
    return api<SearchResultsDTO>(`/api/search?${params}`);
  },
  deleteTask: (id: number) => api<PhaseWriteResultDTO>(`/api/tasks/${id}`, { method: "DELETE" }),

  // ---- The Archived page ----
  archive: () => api<ArchiveDTO>("/api/archive"),
  archiveTask: (id: number) => api<PhaseWriteResultDTO>(`/api/tasks/${id}/archive`, { method: "POST" }),
  restoreTask: (id: number) => api<PhaseWriteResultDTO>(`/api/tasks/${id}/restore`, { method: "POST" }),
  deleteArchivedTask: (id: number) => api<void>(`/api/tasks/${id}/permanent`, { method: "DELETE" }),
  /** Archives a whole phase with its tasks (the phase menu); restored from the Archived page. */
  archivePhase: (id: number) => api<PhaseWriteResultDTO>(`/api/phases/${id}/archive`, { method: "POST" }),
  restorePhase: (id: number) => api<PhaseWriteResultDTO>(`/api/phases/${id}/restore`, { method: "POST" }),
  deleteArchivedPhase: (id: number) => api<void>(`/api/phases/${id}/permanent`, { method: "DELETE" }),
  restoreProject: (id: number) => api<void>(`/api/projects/${id}/restore`, { method: "POST" }),
  deleteArchivedProject: (id: number) => api<void>(`/api/projects/${id}/permanent`, { method: "DELETE" }),

  // Shifting phases and phase dependencies
  previewPhaseSchedule: (projectId: number, body: PhaseScheduleInput) =>
    api<PhaseMoveWriteDTO>(`/api/projects/${projectId}/phases/schedule/preview`, { method: "POST", body }),
  schedulePhases: (projectId: number, body: PhaseScheduleInput) =>
    api<PhaseMoveWriteDTO & { batchId: string }>(`/api/projects/${projectId}/phases/schedule`, { method: "POST", body }),
  addPhaseDependency: (phaseId: number, predecessorId: number) =>
    api<PhaseDependencyWriteDTO>(`/api/phases/${phaseId}/dependencies`, { method: "POST", body: { predecessorId } }),
  removePhaseDependency: (phaseId: number, depId: number) =>
    api<{ phases: PhaseDTO[]; batchId: string }>(`/api/phases/${phaseId}/dependencies/${depId}`, { method: "DELETE" }),

  // Subscribers
  subscribers: (projectId: number) => api<SubscriberDTO[]>(`/api/projects/${projectId}/subscribers`),
  setSubscriber: (projectId: number, userId: number, role: SubscriberRole) =>
    api<{ subscriber: SubscriberDTO; batchId: string | null }>(`/api/projects/${projectId}/subscribers`, {
      method: "POST",
      body: { userId, role },
    }),
  removeSubscriber: (projectId: number, userId: number) =>
    api<{ batchId: string }>(`/api/projects/${projectId}/subscribers/${userId}`, { method: "DELETE" }),
  taskSubscribers: (taskId: number) => api<TaskSubscriberListDTO>(`/api/tasks/${taskId}/subscribers`),
  setTaskSubscriber: (taskId: number, body: TaskSubscriberSetInput) =>
    api<TaskSubscriberWriteDTO>(`/api/tasks/${taskId}/subscribers`, { method: "POST", body }),
  removeTaskSubscriber: (taskId: number, userId: number) =>
    api<TaskSubscriberWriteDTO>(`/api/tasks/${taskId}/subscribers/${userId}`, { method: "DELETE" }),

  // Activity logs: newest first, a page at a time; `before` is the last page's nextCursor.
  taskActivity: (taskId: number, params: { before?: string } = {}) => {
    const q = new URLSearchParams();
    if (params.before) q.set("before", params.before);
    const qs = q.toString();
    return api<ActivityPageDTO>(`/api/tasks/${taskId}/activity${qs ? `?${qs}` : ""}`);
  },
  projectActivity: (projectId: number, params: { before?: string; includeTasks?: boolean } = {}) => {
    const q = new URLSearchParams();
    if (params.includeTasks) q.set("includeTasks", "1");
    if (params.before) q.set("before", params.before);
    const qs = q.toString();
    return api<ActivityPageDTO>(`/api/projects/${projectId}/activity${qs ? `?${qs}` : ""}`);
  },

  // Task comments: a page is the latest comments, oldest first; `before` is the last page's nextBefore.
  taskComments: (taskId: number, params: { before?: number; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.before !== undefined) q.set("before", String(params.before));
    if (params.limit !== undefined) q.set("limit", String(params.limit));
    const qs = q.toString();
    return api<TaskCommentPageDTO>(`/api/tasks/${taskId}/comments${qs ? `?${qs}` : ""}`);
  },
  postComment: (taskId: number, body: string) =>
    api<TaskCommentResultDTO>(`/api/tasks/${taskId}/comments`, { method: "POST", body: { body } }),
  editComment: (id: number, body: string) => api<TaskCommentResultDTO>(`/api/comments/${id}`, { method: "PATCH", body: { body } }),
  deleteComment: (id: number) => api<TaskCommentResultDTO>(`/api/comments/${id}`, { method: "DELETE" }),
  mentionCandidates: (taskId: number) => api<MentionCandidateListDTO>(`/api/tasks/${taskId}/comments/mention-candidates`),
  // The `!` picker's tasks: the project's non-archived tasks and sub-tasks, not this one.
  referenceCandidates: (taskId: number) => api<ReferenceCandidateListDTO>(`/api/tasks/${taskId}/reference-candidates`),
  markCommentsRead: (taskId: number) => api<CommentReadResultDTO>(`/api/tasks/${taskId}/comments/read`, { method: "POST" }),

  // Notifications
  notifications: (params: { unread?: boolean; before?: number; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.unread) q.set("unread", "1");
    if (params.before !== undefined) q.set("before", String(params.before));
    if (params.limit !== undefined) q.set("limit", String(params.limit));
    const qs = q.toString();
    return api<NotificationListDTO>(`/api/notifications${qs ? `?${qs}` : ""}`);
  },
  markNotification: (id: number, read = true) =>
    api<NotificationDTO>(`/api/notifications/${id}`, { method: "PATCH", body: { read } }),
  markAllNotificationsRead: () => api<{ updated: number }>("/api/notifications/read-all", { method: "POST" }),

  undo: (batchId: string) => api<UndoResultDTO>(`/api/audit/batches/${batchId}/undo`, { method: "POST" }),
};
