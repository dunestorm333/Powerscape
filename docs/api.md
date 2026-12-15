# Powerscape REST API

The REST API is what the Powerscape web app itself uses. It is served by the app's own server
under `/api`, next to the built frontend, so its base URL is `PUBLIC_URL` (for example
`https://powerscape.example.com/api/...`). AI assistants and other MCP clients use the
[MCP server](../README.md#mcp-server) at `/mcp` instead; it is the supported way to script
Powerscape, and it runs the same services, permissions and undo as this API.

This document is written from the route definitions in `backend/src/routes` and the services
they call. Request bodies are validated with the Zod schemas in `packages/shared/src`
(`schemas.ts` and its neighbours), and response types are the `…DTO` interfaces in the same
package; both are named below, so the TypeScript types are the precise reference.

- [Conventions](#conventions): authentication, errors, ids, dates, paging, undo, live updates
- [Permissions](#permissions)
- Endpoints: [Health and config](#health-and-config) · [Authentication and your account](#authentication-and-your-account) ·
  [API keys](#personal-api-keys) · [Users, invitations and admin](#users-invitations-and-admin) ·
  [Workspaces](#workspaces) · [Projects](#projects) · [Phases](#phases) · [Tasks](#tasks) ·
  [Archive](#archive) · [Boards](#boards-my-board-backlog-unscheduled) · [Tags](#tags) ·
  [Comments](#comments) · [Subscribers](#subscribers) · [Notifications](#notifications) ·
  [Search, team and activity](#search-team-overview-and-activity) · [Images](#images) ·
  [Saved filters](#saved-view-filters) · [Mail and backups](#mail-and-backups)

## Conventions

### Authentication

The REST API authenticates with a **session cookie** only.

1. `POST /api/auth/local/login` with `{ "email", "password" }`. The answer sets the `ps_session`
   cookie (HttpOnly, SameSite=Lax, `Secure` when `PUBLIC_URL` is `https://`) and returns the
   `MeDTO`.
2. Send the cookie on every later request. A session lasts 30 days at most and ends after 7 days
   without use; `POST /api/auth/logout` ends it.

```bash
curl -c jar -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"…"}' https://powerscape.example.com/api/auth/local/login
curl -b jar https://powerscape.example.com/api/projects
```

- **API keys are refused here.** A request to `/api/...` carrying `Authorization: Bearer psk_…`
  gets `401 API keys can only be used on the MCP endpoint`. Keys work only on `POST /mcp`, where a
  session cookie is never read. Keys are created and revoked with the session-only endpoints under
  [Personal API keys](#personal-api-keys).
- **Cross-origin writes are refused.** A `POST`, `PUT`, `PATCH` or `DELETE` whose `Origin` header
  is neither `PUBLIC_URL`'s origin nor the request's own host gets `403 Cross-origin request
  blocked`. Requests without an `Origin` (curl, scripts) pass.
- **Rate limits** (per client IP, per app instance): sign-in and registration 10 a minute, with a
  per-account backoff after 5 failed sign-ins (`429`); password-reset requests and email changes
  10 a minute. The MCP endpoint allows 120 calls a minute per key.
- An optional `X-Powerscape-Client` header names the browser tab, so the tab's own changes are not
  echoed back to it on the live stream.

### Requests and responses

- Bodies are JSON (`Content-Type: application/json`), except image uploads, which send the raw
  bytes as `application/octet-stream`. Responses are JSON unless noted.
- Ids are positive integers in the path (`/api/tasks/42`). A malformed id is `400 Invalid id`.
- Dates are `YYYY-MM-DD`. Task reminders are `YYYY-MM-DDTHH:mm` in the workspace's time zone.
  Timestamps in responses are ISO 8601 in UTC.
- Many endpoints act on the **current workspace** (the one the user last switched to, see
  `PUT /api/me/workspace`); those accept `?workspaceId=<id>` to name another one the user belongs
  to.
- Lists that page say so below. Comments and notifications take `before` (an id from the previous
  page, given back as `nextBefore`) and `limit`; activity logs take `before` (the previous page's
  `nextCursor`).

### Errors

Every error has the `ApiErrorDTO` shape:

```json
{ "error": "End date must be on or after the start date", "details": [ … ], "code": "…" }
```

| Status | When |
| --- | --- |
| `400` | Invalid body or query (`details` holds the Zod issues), a value Postgres rejects, or a rule of the action (for example "Sub-tasks can't have sub-tasks") |
| `401` | Not signed in, wrong email or password, or an API key sent to the REST API |
| `403` | Signed in but not allowed (a role too low, someone else's comment, a cross-origin write) |
| `404` | It doesn't exist, **or the user can't see it**: projects in other workspaces and other people's My boards read as not found, so their existence doesn't leak |
| `409` | A conflict with the current state: a backup already running, deactivating a user who still owns projects, deleting something that isn't archived, an email in use. Some carry a `code` |
| `429` | Rate limited, or locked out after failed sign-ins |
| `502` | An email that had to be sent (an email-change confirmation) could not be |
| `500` | Anything unexpected (`"Something went wrong"`; the details are in the server log) |

### Undo

Changes made through the app are recorded in batches. Most write endpoints return a `batchId`;
`POST /api/audit/batches/:batchId/undo` undoes that batch (your own changes, or anyone's for a
project admin), returning `UndoResultDTO`. Comments, image uploads and permanent deletions are not
undoable.

### Live updates

`GET /api/notifications/stream` is a Server-Sent Events stream for the signed-in user (session
cookie; optional `?client=<tab id>`). It sends `event: notification` when a notification is
written for the user, and `event: changed` with `{ "kinds": [...] }` when data others can see has
changed, so the client refetches. A comment line every so often keeps proxies from closing it.

## Permissions

**System roles.** Each user is a `global_admin` (exactly one: Settings, every workspace and
project, the Global tab) or a `member`. The role passes only through `POST /api/admin/transfer`.

**Workspace roles.** Each membership is `admin` or `member`. Workspace admins manage that
workspace's members, settings and invitations, and are project admins on every project in it.

**Project roles.** On a project a user is `viewer`, `editor` or `admin` (the owner is stored as an
admin). Any member of a workspace can read its projects; project members have their stored role;
workspace admins and the Global Admin are admins. Below, "viewer", "editor" and "admin" mean at
least that role on the project the item belongs to. In addition:

- **Rescheduling** (moving or resizing a project or a phase, scheduling phases, adding a phase to a
  roadmap project, linking or unlinking an Unscheduled column, and undoing such moves) needs
  project admin, and so do adding and removing a phase dependency (and undoing either). Editors
  may call the `…/move/preview` endpoints, which change nothing.
- **My board** is its owner's alone. The **backlog** and the **Unscheduled board** belong to the
  workspace: every member can edit them, and its admins are admins there too.
- **Creating a project** is for workspace admins and the Global Admin.
- **Comments** need editor to post or edit; viewers read them.
- **Permanent deletion** of archived tasks, phases and projects is for workspace admins and the
  Global Admin; on My board, for its owner.

## Health and config

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/health` | | `{ "status": "ok" }` once the database answers (the container health check) | anyone |
| `GET /api/config` | | `AppConfigDTO`: `{ env, mailEnabled }` | anyone |

## Authentication and your account

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `POST /api/auth/local/login` | `loginSchema`: `{ email, password }` | `MeDTO`, sets the session cookie | anyone |
| `POST /api/auth/logout` | | `204`, clears the cookie | anyone |
| `GET /api/auth/invitations/:token` | | `InvitationLookupDTO`: the invited email and the workspaces and projects it grants; `404` when invalid or expired | anyone |
| `POST /api/auth/local/register` | `registerSchema`: `{ token, displayName, password }` (12–200 characters, not a common password) | `201` `MeDTO`, signed in; `409` if the email already has an account | anyone with an invitation |
| `GET /api/auth/me` | | `MeDTO`: the account, effective notification settings, overrides and template, pending email change | signed in |
| `PATCH /api/auth/me` | `profileUpdateSchema`: any of `displayName`, `themePreference` (`system`/`light`/`dark`), `accentColor`, `experimentalFeatures`, `notificationSettings` (values set, `null` clears an override), `resetNotificationSettings: true` | `MeDTO` | signed in |
| `POST /api/auth/me/password` | `passwordChangeSchema`: `{ currentPassword, newPassword }` | `204`; signs out your other sessions | signed in |
| `POST /api/auth/password-reset` | `{ email }` | always `{ message }`, whether or not the address has an account; `400` when mail is off | anyone |
| `POST /api/auth/password-reset/:token` | `{ password }` | `204`; ends every session of the user; `404` when the link is invalid or expired (links last an hour) | anyone with a link |
| `POST /api/auth/me/email` | `emailChangeRequestSchema`: `{ newEmail, currentPassword }` | `201` `EmailChangePendingDTO`; emails a link to the new address (valid 24 hours); `400` when mail is off, `502` when the mail can't be sent | signed in |
| `POST /api/auth/me/email/resend` | | `EmailChangePendingDTO`; the earlier link stops working | signed in |
| `DELETE /api/auth/me/email` | | `204`; cancels the pending change | signed in |
| `POST /api/auth/me/email/confirm` | `{ token }` | `MeDTO` with the new address; ends your other sessions. `400` `invalid_link`, `403` `wrong_user`, `409` `email_in_use` | the user the link was sent for |
| `PUT /api/me/workspace` | `workspaceSwitchSchema`: `{ workspaceId }` | `{ currentWorkspaceId }` | a member of that workspace |

## Personal API keys

Session cookie only: a key can never manage keys.

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/auth/me/api-keys` | | `ApiKeyDTO[]` (never the token) | signed in |
| `POST /api/auth/me/api-keys` | `createApiKeySchema`: `{ name, expiresInDays: 30 \| 90 \| 365 \| null (never), readOnly }` (defaults: 90 days, read-write) | `201` `ApiKeyCreatedDTO`: `{ key, token, mcpUrl }`. The `psk_…` token is shown only here. At most 20 active keys | signed in |
| `DELETE /api/auth/me/api-keys/:id` | | `204` | the key's owner |
| `DELETE /api/users/:id/api-keys` | | `{ revoked }`: revokes all of a user's keys | Global Admin |

## Users, invitations and admin

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/users` | `?workspaceId=`; `?all=1` for the add-member picker | `UserDTO[]`: the workspace's active members, the Global Admin and yourself; with `all=1`, every active user for the Global Admin, or the active members of the workspaces a workspace admin administers | signed in (`all=1`: Global Admin and workspace admins) |
| `GET /api/team` | | `TeamUserDTO[]`: every user with their workspaces and roles | Global Admin |
| `PATCH /api/users/:id` | `userUpdateSchema`: `{ isActive }` | `UserDTO`. Deactivating ends the user's sessions; `409` while they own active projects or for the Global Admin | Global Admin |
| `DELETE /api/users/:id` | | `204`. Only a deactivated user. Their My board goes, projects they still own pass to you, their tasks become unowned, their comments stay by a "Former member" | Global Admin |
| `POST /api/users/:id/password-reset` | | `PasswordResetSendDTO`: `{ emailSent, emailError?, resetUrl? }` (the link to pass on when mail is off or failed) | Global Admin |
| `POST /api/admin/transfer` | `adminTransferSchema`: `{ targetUserId, password }` (your password) | `UserDTO` of the new Global Admin | Global Admin |
| `GET /api/invitations` | | `InvitationDTO[]`: pending invitations (all of them for the Global Admin, your own for a workspace admin) | Global Admin, workspace admins |
| `POST /api/invitations` | `invitationCreateSchema`: `{ email, workspaces: [{ workspaceId, role }], projects?: [{ projectId, role }] }` | `201` `InvitationCreateResultDTO`: `{ invitation, inviteUrl, emailSent, emailError? }`; or `{ appliedDirectly: true }` when the address already has an account (the memberships are added at once). Invitations last 7 days; inviting again replaces a pending one | Global Admin; workspace admins for their workspaces |
| `POST /api/invitations/:id/resend` | | `InvitationCreateResultDTO` with a new link; the old link stops working | the inviter or the Global Admin |
| `DELETE /api/invitations/:id` | | `204` | the inviter or the Global Admin |

## Workspaces

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/workspaces` | | `{ workspaces: WorkspaceDTO[] }`: yours (every one for the Global Admin), with your role | signed in |
| `POST /api/workspaces` | `{ name }` | `201` `WorkspaceDTO` | Global Admin |
| `PATCH /api/workspaces/:id` | `{ name }` | `WorkspaceDTO` | Global Admin |
| `DELETE /api/workspaces/:id` | | `204` | Global Admin |
| `GET /api/workspaces/:id/members` | | `WorkspaceMemberDTO[]` | members of the workspace |
| `POST /api/workspaces/:id/members` | `{ userId, role }` (`member` by default) | `201` `WorkspaceMemberDTO`; a workspace admin may only add active members of a workspace they administer (`404` otherwise; invite anyone else) | workspace admins |
| `PATCH /api/workspaces/:id/members/:userId` | `{ role }` | `WorkspaceMemberDTO`; only the Global Admin demotes a workspace admin | workspace admins |
| `DELETE /api/workspaces/:id/members/:userId` | | `204`; only the Global Admin removes a workspace admin | workspace admins |
| `GET /api/workspace/settings` | | `WorkspaceSettingsDTO` of the current workspace: `workingWeekends`, `timeZone`, `teamBoardColor`, `emailNotifications` | members |
| `PATCH /api/workspace/settings` | `workspaceSettingsUpdateSchema`: any of those four | `WorkspaceSettingsDTO` | workspace admins; `emailNotifications` (the app-wide email switch) Global Admin only |

## Projects

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/projects` | `?workspaceId=`, `?includeArchived=1` | `ProjectListDTO`: `{ projects: ProjectListItemDTO[], dependencies: DependencyDTO[] }` (the roadmap) | members |
| `POST /api/projects` | `projectCreateSchema`: `{ name, description?, status? (planning, active, completed), startDate, predictedEndDate, ownerId?, isPinned? }`; `?workspaceId=` | `201` `ProjectDTO`; you become owner unless `ownerId` names another member | workspace admins |
| `GET /api/projects/:id` | | `ProjectDetailDTO`: the project, its members and dependencies | viewer |
| `PATCH /api/projects/:id` | `projectUpdateSchema`: any of `name`, `description`, `status`, `ownerId`, `isPinned`, `actualEndDate`. Dates change only through the move endpoints | `ProjectDTO` | editor; `ownerId` and archiving: admin |
| `DELETE /api/projects/:id` | | `ProjectDTO`: **archives** the project (status `archived`), nothing is deleted | admin |
| `POST /api/projects/:id/move/preview` | `moveSchema`: `{ startDate, predictedEndDate }` | `MoveResultDTO`: what auto-shift would move and any conflicts; changes nothing | viewer |
| `POST /api/projects/:id/move` | same | `MoveResultDTO` with a `batchId`: the project and the projects that depend on it, shifted in working days | admin (reschedule) |
| `POST /api/projects/:id/dependencies` | `dependencyCreateSchema`: `{ predecessorId, type: FS \| SS \| FF, lagDays (−365…365) }` | `201` `DependencyResultDTO`; `400` for a cycle | editor on both projects |
| `DELETE /api/projects/:id/dependencies/:depId` | | `{ batchId }` | editor on both projects |
| `GET /api/projects/:id/members` | | `MemberDTO[]` | viewer |
| `POST /api/projects/:id/members` | `memberAddSchema`: `{ userId, role: viewer \| editor \| admin, keepExisting? }` | `MemberDTO[]` | admin |
| `DELETE /api/projects/:id/members/:userId` | `?reassignTo=<userId>` hands their tasks in the project to another member first | `MemberDTO[]` | admin |
| `PUT /api/projects/:id/tags` | `projectTagSetSchema`: the whole set of project tag ids, and the primary one | `{ tagIds, primaryTagId }` | admin |
| `POST /api/projects/:id/tags` | `{ tagId }` | `{ tagIds, primaryTagId }` | admin |
| `GET /api/projects/:id/activity` | `?before=`, `?includeTasks=1`, `?since=`, `?until=` (a date or an ISO timestamp) | `ActivityPageDTO` | viewer |
| `GET /api/audit` | `?entityType=project&entityId=<id>` | `AuditEntryDTO[]` | viewer |
| `POST /api/audit/batches/:batchId/undo` | | `UndoResultDTO` | the batch's author, or a project admin |

Archived projects are restored and deleted under [Archive](#archive).

## Phases

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/projects/:projectId/phases` | | `PhaseListDTO`: phases in order with dates, progress, blocked state and phase dependencies | viewer |
| `POST /api/projects/:projectId/phases` | `phaseCreateSchema`: `{ name, description? }`. A new phase has no dates (it is unscheduled) | `201` `PhaseDTO` and `batchId` | admin on a roadmap project; editor on My board and the Unscheduled board |
| `PATCH /api/phases/:id` | `phaseUpdateSchema`: `{ name?, description? }` | `PhaseDTO` and `batchId` | editor |
| `POST /api/projects/:projectId/phases/reorder` | `{ phaseIds }` (the new order) | `PhaseListDTO` and `batchId` | editor |
| `POST /api/projects/:projectId/phases/schedule/preview` | `phaseScheduleSchema`: `{ phases: [{ id, startDate, endDate }], project?: { startDate, predictedEndDate }, unschedule?: [ids] }` | the plan (`PhaseMoveResult`), unchanged data | viewer |
| `POST /api/projects/:projectId/phases/schedule` | same | the plan, applied, with `batchId` (the Schedule dialog) | admin (reschedule) |
| `POST /api/phases/:id/move/preview` | `phaseMoveSchema`: `{ startDate?, endDate? }` (at least one) | what moves: the phase, phases pushed later, reminders that move with them | viewer |
| `POST /api/phases/:id/move` | same | the same, applied, with `batchId` | admin (reschedule) |
| `POST /api/phases/:id/dependencies` | `{ predecessorId }` (a phase of the same project) | `201`; phases are pushed later where the new link requires | admin (reschedule) |
| `DELETE /api/phases/:id/dependencies/:depId` | | the result with `batchId` | admin (reschedule) |
| `DELETE /api/phases/:id` | `?moveTasksTo=<phaseId>` moves its tasks to another phase, or `?archiveTasks=1` archives them | the result with `batchId` | editor |
| `POST /api/phases/:id/archive` | | `PhaseArchiveResult`: the phase and all its tasks archived together, with `batchId` | editor |
| `POST /api/phases/:id/restore` | | `PhaseArchiveResult`: back in its place with the tasks archived along with it | editor (not while its project is archived) |
| `DELETE /api/phases/:id/permanent` | | `204`: an archived phase and its archived tasks, for good | workspace admins (the owner on My board) |
| `POST /api/phases/:id/link` | `teamBoardPhaseLinkSchema`: `{ projectId, beforePhaseId? }` | `PhaseDTO` and `batchId`: an Unscheduled board column becomes the project's last (unscheduled) phase | editor on the board, admin on the project |
| `POST /api/phases/:id/unlink` | `{ beforePhaseId? }` | `PhaseDTO` and `batchId`: a project's unscheduled phase goes back to the Unscheduled board | admin on the project |

## Tasks

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/projects/:projectId/tasks` | | `TaskDTO[]` | viewer |
| `POST /api/projects/:projectId/tasks` | `taskCreateSchema`: `{ phaseId, parentId? (makes a sub-task), title, description? (Markdown), ownerId?, status?, priority? (low/medium/high, top-level only), reminderAt? }` | `201` `{ task: TaskDTO, batchId, phases, … }` | editor |
| `GET /api/tasks` | `?projectId=`, `?ownerId=`, `?due=due_today\|overdue` | `TaskDTO[]` you can see | signed in |
| `GET /api/tasks/pinned` | | `PinnedTaskDTO[]`: your Pinned list | signed in |
| `GET /api/tasks/:id` | | `TaskDTO` with sub-tasks, tags, blockers and comment summary | viewer |
| `PATCH /api/tasks/:id` | `taskUpdateSchema`: any of `title`, `description`, `ownerId` (`null` unassigns), `status` (`todo`, `in_progress`, `review`, `done`; sub-tasks only `todo`/`done`), `priority`, `isPinned`, `reminderAt`, `phaseId` (another phase of the project), `orderIndex` | `{ task, batchId, phases, … }`. A task can't be done while a sub-task is open, nor leave To do while its phase is blocked | editor |
| `DELETE /api/tasks/:id` | | `{ batchId, phases, … }`: **Eliminate**, a real delete (undoable through the batch) | editor |
| `POST /api/tasks/:id/duplicate` | | `201` `{ task, batchId, … }` | editor |
| `POST /api/tasks/:id/nest` | `taskNestSchema`: `{ parentId, orderIndex? }` | `{ task, batchId, … }`: the task becomes a sub-task | editor |
| `POST /api/tasks/:id/promote` | `taskPromoteSchema`: `{ phaseId?, orderIndex? }` | `{ task, batchId, … }`: a sub-task becomes a task (one shared with linked tasks leaves every linked list) | editor |
| `GET /api/tasks/:id/link-candidates` | `?q=` | `LinkCandidateDTO[]` | editor |
| `POST /api/tasks/:id/link-subtasks` | `taskLinkSchema`: `{ targetId, mode?: merge \| overwrite }` | `LinkResultDTO` `{ task, partners, batchId, … }`: the tasks now share one sub-task list. Links form groups around one root (any number of tasks); a task linked to a root can't link elsewhere, and two groups never merge | editor |
| `POST /api/tasks/:id/unlink-subtasks` | | `LinkResultDTO`: the task leaves its group with its own copy; unlinking the root dissolves the group | editor |
| `POST /api/tasks/:id/blockers` | `taskBlockerAddSchema`: `{ blockerId }` (wait on a task) or `{ phaseId }` (wait on a phase) | `201` `TaskDTO`; links never loop | editor on the task, viewer on the blocker |
| `DELETE /api/tasks/:id/blockers/:blockerId` | | `TaskDTO` | editor on either task |
| `DELETE /api/tasks/:id/phase-blockers/:phaseId` | | `TaskDTO` | editor on the task or the phase's project |
| `PUT /api/tasks/:id/tags` | `tagSetSchema`: `{ tagIds }` (the whole set, at most 20) | `TaskDTO` and `batchId` | editor |
| `POST /api/tasks/:id/archive` | | `TaskArchiveResult` with `batchId`: a task with its sub-tasks, or one sub-task | editor |
| `POST /api/tasks/:id/restore` | | `TaskArchiveResult` | editor |
| `DELETE /api/tasks/:id/permanent` | | `204`: an archived task, for good | workspace admins (the owner on My board) |
| `GET /api/tasks/:id/activity` | `?before=`, `?since=`, `?until=` | `ActivityPageDTO` | viewer |

Moving tasks between boards is under [Boards](#boards-my-board-backlog-unscheduled); comments,
subscribers and images have their own sections.

## Archive

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/archive` | `?workspaceId=` | `ArchiveDTO`: `{ projects: ArchivedProjectDTO[], phases: ArchivedPhaseDTO[], tasks: ArchivedTaskDTO[] }` you can see, plus your own My board's | members |
| `POST /api/projects/:id/restore` | | `204` | admin |
| `DELETE /api/projects/:id/permanent` | | `204`: an archived project and everything in it, for good | workspace admins |

Tasks and phases are archived, restored and deleted with `POST /api/tasks/:id/archive`,
`POST /api/phases/:id/archive` and their `restore` and `permanent` neighbours (see
[Tasks](#tasks) and [Phases](#phases)). A task archived together with its phase comes back only
with the phase.

## Boards: My board, Backlog, Unscheduled

Each person's **My board** and each workspace's **backlog** and **Unscheduled board** are hidden
projects, so the project, phase and task endpoints above also work on them by id.

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/personal-project` | | `ProjectDetailDTO` of your My board (made on first use) | signed in |
| `POST /api/tasks/:id/move-to-board` | `{ phaseId? }` (a column of your board; the first by default) | `TaskDTO` and `batchId`. You become the owner; its tags become your personal tags of the same name | editor on the task |
| `POST /api/tasks/:id/move-to-roadmap` | `{ projectId, phaseId }` | `TaskDTO` and `batchId` | editor on both |
| `GET /api/backlog` | `?workspaceId=` | `BacklogDTO` | members |
| `POST /api/backlog/tasks` | `backlogTaskCreateSchema`: `{ title, description?, ownerId? }`; `?workspaceId=` | `201` `TaskDTO` and `batchId` | members |
| `POST /api/backlog/reorder` | `{ taskIds }` (the new order) | `{ tasks, batchId }` | members |
| `POST /api/tasks/:id/move-to-backlog` | `{}`; `?workspaceId=` for a My board task | `TaskDTO` and `batchId`; its reminder is removed | editor on the task |
| `GET /api/team-board` | `?workspaceId=` | `ProjectDetailDTO` of the Unscheduled board: its own columns, then every project's unscheduled phases | members |
| `POST /api/tasks/:id/move-to-team-board` | `{ phaseId? }`; `?workspaceId=` | `TaskDTO` and `batchId` | editor on the task |
| `POST /api/tasks/:id/team-board-move` | `teamBoardTaskMoveSchema`: `{ phaseId, orderIndex? }` (any column of the board, across projects) | `TaskDTO` and `batchId` | editor on both projects |

A sub-task moved on its own becomes a task of its own on the other board.

## Tags

Task tags belong to a workspace, or to one user for their My board (`scope: "personal"`). Project
tags are a separate list per workspace; a project takes its colour from its primary tag.

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/tags` | `?workspaceId=`, `?scope=personal` | `TagDTO[]` | members |
| `POST /api/tags` | `tagCreateSchema`: `{ name (≤ 40), color (#rrggbb), scope? }`; `?workspaceId=` | `201` `TagDTO` | members |
| `PATCH /api/tags/:id` | `{ name?, color? }` | `TagDTO` | its creator or a workspace admin (a personal tag: its owner) |
| `DELETE /api/tags/:id` | | `204`; removed from every task | as above |
| `GET /api/tags/:id/tasks` | | `SearchTaskHit[]`: the tasks with that tag you can see | members |
| `GET /api/project-tags` | `?workspaceId=` | `ProjectTagDTO[]` | members |
| `POST /api/project-tags` | `{ name, color }`; `?workspaceId=` | `201` `ProjectTagDTO` | members |
| `PATCH /api/project-tags/:id` | `{ name?, color? }` | `ProjectTagDTO` | its creator or a workspace admin |
| `DELETE /api/project-tags/:id` | | `204` | as above |

Tagging a task is `PUT /api/tasks/:id/tags`; tagging a project is `PUT`/`POST /api/projects/:id/tags`.

## Comments

A parent task's thread is the merged timeline of its own comments and its non-archived sub-tasks'.
Bodies are Markdown text up to `COMMENT_MAX_LENGTH` characters; a mention is stored as the token
`@[user:<id>]` and a task reference as `![task:<id>]` (see `packages/shared/src/comments.ts`).

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/tasks/:id/comments` | `?before=<comment id>`, `?limit=` (1–100, default 30) | `TaskCommentPageDTO`: the latest page, oldest first within it, with `nextBefore` | viewer |
| `POST /api/tasks/:id/comments` | `commentWriteSchema`: `{ body }` | `201` `TaskCommentResultDTO`; mentioned people are notified (they must be able to see the task) | editor |
| `PATCH /api/comments/:id` | `{ body }` | `TaskCommentResultDTO` | the author, while an editor |
| `DELETE /api/comments/:id` | | `TaskCommentResultDTO` | the author or a project admin |
| `POST /api/tasks/:id/comments/read` | | `CommentReadResultDTO`: marks the thread read for you | viewer |
| `GET /api/tasks/:id/comments/mention-candidates` | | `MentionCandidateListDTO`: people who can see the task | viewer |
| `GET /api/tasks/:id/reference-candidates` | | `ReferenceCandidateListDTO`: tasks of the same project to reference | viewer |

## Subscribers

Project subscribers (reviewer, approver, notify or cc) hear about the project's tasks; a task can
add people or exclude inherited subscribers.

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/projects/:id/subscribers` | | `SubscriberDTO[]` | viewer |
| `POST /api/projects/:id/subscribers` | `subscriberSetSchema`: `{ userId, role: reviewer \| approver \| notify \| cc }` | `{ subscriber, batchId }` (`201` when it changed something) | admin |
| `DELETE /api/projects/:id/subscribers/:userId` | | `{ batchId }` | admin |
| `GET /api/tasks/:taskId/subscribers` | | `TaskSubscriberListDTO`: overrides and the effective list | viewer |
| `POST /api/tasks/:taskId/subscribers` | `taskSubscriberSetSchema`: `{ userId, isExcluded: false, role }` or `{ userId, isExcluded: true }` | `TaskSubscriberListDTO` and `batchId` | editor |
| `DELETE /api/tasks/:taskId/subscribers/:userId` | | `TaskSubscriberListDTO` and `batchId` | editor |

## Notifications

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/notifications` | `?unread=1`, `?limit=` (1–100, default 50), `?before=<id>` | `NotificationListDTO` | signed in |
| `PATCH /api/notifications/:id` | `{ read }` (default `true`) | the notification | its recipient |
| `POST /api/notifications/read-all` | | the result | signed in |
| `GET /api/notifications/stream` | `?client=` | Server-Sent Events (see [Live updates](#live-updates)) | signed in |
| `GET /api/notifications/template` | | `NotificationTemplateDTO`: the defaults every user starts from | Global Admin |
| `PATCH /api/notifications/template` | a partial `NotificationSettings` | `NotificationTemplateDTO` | Global Admin |

A user's own notification settings are read and changed through `GET`/`PATCH /api/auth/me`.

## Search, team overview and activity

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/search` | `q`; `scope` = `all` (default), `roadmap`, `board`, `backlog` or `team-board`; `kinds` (comma list of `tasks`, `members`, `tags`, `projects`, `phases`); comma-separated id lists `owners`, `tags`, `projects`, `phases`; `completion` = `open` or `complete`; `priorities` (comma list of `low`, `medium`, `high`); `workspaceId` | `SearchResultsDTO`: `{ tasks, tags, projects, phases, members, taskById }`. A `q` of `#<id>` (for example `#116`) also returns that task as `taskById`, from any of your workspaces whatever the scope and filters | signed in |
| `GET /api/overview/team` | `?workspaceId=` | `TeamOverviewDTO`: each person's open, done and overdue counts and open tasks per project | members |
| `GET /api/dashboard` | `scope` = `mine` (default) or `workspace` (anything else is 400); `?workspaceId=` | `DashboardDTO`: the Home dashboard's tiles, Needs you list, portfolio health, upcoming starts and ends, What moved feed, and Team load (null unless you administer the workspace). `mine` covers your own top-level tasks and the projects you own or are a member of; `workspace` covers what the team overview sees. Personal Board work is never included | members |

Activity logs are listed under [Projects](#projects) and [Tasks](#tasks).

## Images

Images pasted into descriptions are stored in `STORAGE_DIR` (the `app-images` volume) and
referenced from the Markdown by their URL.

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `POST /api/tasks/:id/images` | the raw bytes as `application/octet-stream`; `?name=` the file name. PNG, JPEG, GIF or WebP (read from the bytes), up to 10 MB | `201` `ImageUploadDTO`: `{ id, url: "/api/images/<key>", fileName, mimeType, byteSize }` | editor |
| `GET /api/images/:key` | | the image bytes, with its content type, cached as immutable | viewer of its project |

## Saved view filters

Each board remembers its filters per user, by view key: `project:<id>`, `backlog:<workspaceId>`,
`team:<workspaceId>`, `roadmap:<workspaceId>` or `board`.

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `GET /api/me/filters` | | `ViewFiltersDTO`: every view's saved filters | signed in |
| `PUT /api/me/filters/:key` | Kanban views: `kanbanFiltersSchema` (`tagIds`, `completion: all \| open \| done`, `memberIds`, `priorities`, `projectIds?`, `hideChains?`); the roadmap: `roadmapFiltersSchema` (`tagIds`, `memberIds`, `hideChains?`) | `{ filters }` | signed in |

## Mail and backups

| Method and path | Body / query | Returns | Who |
| --- | --- | --- | --- |
| `POST /api/mail/test` | `{ to? }` (your own address by default) | `MailTestResultDTO`: `{ sent, to, error? }`; `400` when mail is not configured | Global Admin |
| `GET /api/backups` | | `BackupStatusDTO`: schedule, time zone, how many are kept, the folder and whether it is writable, the next run, whether one is running, the last result and the backups on the volume | Global Admin |
| `POST /api/backups/run` | | `202` `BackupStatusDTO` once the run has started; poll `GET /api/backups` for the result. `409` while one is running or when the folder can't be written | Global Admin |

The API neither downloads, deletes nor restores backups; see the README's
[Backups](../README.md#backups) section.
