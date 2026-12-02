import { queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { AdminTransferInput, MeDTO, UserDTO, WorkspaceDTO, WorkspaceRole } from "@powerscape/shared";
import { useEffect, useRef } from "react";
import { endpoints } from "../api/endpoints";
import { useUiStore } from "../stores/uiStore";
import { meQuery, useMe } from "./useAuth";

export const workspaceKeys = {
  all: ["workspaces"] as const,
  list: () => [...workspaceKeys.all, "list"] as const,
  members: (id: number) => [...workspaceKeys.all, "members", id] as const,
};

/** Settings > Team's list of every user with their workspaces. */
export const teamKey = ["team"] as const;

/** Workspaces in the order the switcher lists them: by name, ignoring case. */
export function sortWorkspaces(list: readonly WorkspaceDTO[]): WorkspaceDTO[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id - b.id);
}

/** The workspaces the user can enter (every one for the Global Admin), alphabetically. */
export const workspacesQuery = queryOptions({
  queryKey: workspaceKeys.list(),
  queryFn: async () => sortWorkspaces((await endpoints.workspaces()).workspaces),
  staleTime: 60_000,
});

export function useWorkspaces() {
  return useQuery(workspacesQuery);
}

/** The workspace the user is in, or null while the list loads or when they belong to none. */
export function useCurrentWorkspace(): WorkspaceDTO | null {
  const me = useMe();
  const { data } = useWorkspaces();
  if (!data || data.length === 0) return null;
  return data.find((w) => w.id === me.currentWorkspaceId) ?? null;
}

/** True once the list has loaded and shows the user belongs to no workspace at all. */
export function useHasNoWorkspace(): boolean {
  const { data } = useWorkspaces();
  return data !== undefined && data.length === 0;
}

/** The Global Admin, or an admin of the current workspace: who manages its members and tags. */
export function useIsWorkspaceAdmin(): boolean {
  const me = useMe();
  const current = useCurrentWorkspace();
  return me.systemRole === "global_admin" || current?.myRole === "admin";
}

/** Whether the user may manage `workspace`'s members: the Global Admin, or one of its admins. */
export function canManageMembers(me: Pick<MeDTO, "systemRole">, workspace: Pick<WorkspaceDTO, "myRole">): boolean {
  return me.systemRole === "global_admin" || workspace.myRole === "admin";
}

/**
 * Queries that hold no one workspace's data and so survive a switch: the account, the workspace
 * list, app-wide settings, notifications and pins (from every workspace) and the personal tags.
 * Personal Board is refetched too, since its reminders follow the current workspace's time zone.
 */
const KEPT_ON_SWITCH = new Set(["me", "workspaces", "app-config", "notifications", "notification-template", "backups", "team"]);

function keptOnSwitch(queryKey: readonly unknown[]): boolean {
  const [head, second] = queryKey;
  if (typeof head === "string" && KEPT_ON_SWITCH.has(head)) return true;
  return (head === "tags" && second === "personal") || (head === "tasks" && second === "pinned");
}

/**
 * Drops every cached query that belongs to a workspace, so nothing from the old workspace shows
 * while the new one loads; the ones on screen refetch at once. With `keepOnScreen` the queries on
 * screen keep their data and refetch in the background instead, so a page that stays up through
 * the change (Settings, after deleting the current workspace) doesn't blank and reload.
 */
export async function resetWorkspaceQueries(qc: QueryClient, { keepOnScreen = false } = {}): Promise<void> {
  if (!keepOnScreen) return qc.resetQueries({ predicate: (q) => !keptOnSwitch(q.queryKey) });
  await Promise.all([
    qc.resetQueries({ predicate: (q) => !keptOnSwitch(q.queryKey) && q.getObserversCount() === 0 }),
    qc.invalidateQueries({ predicate: (q) => !keptOnSwitch(q.queryKey) && q.getObserversCount() > 0 }),
  ]);
}

/**
 * Switches the user's current workspace (remembered on the server). The caller decides where to
 * go: a switch from the switcher closes an open project, one that follows a link stays on it.
 */
export function useSwitchWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (workspaceId: number) => endpoints.switchWorkspace(workspaceId),
    onSuccess: async ({ currentWorkspaceId }) => {
      qc.setQueryData<MeDTO | null>(meQuery.queryKey, (me) => (me ? { ...me, currentWorkspaceId } : me));
      // A workspace joined since the list loaded (a notification's link) must show in the switcher.
      void qc.invalidateQueries({ queryKey: workspaceKeys.list() });
      // A switch from the switcher, a pin or a notification has hidden the page by now.
      await resetWorkspaceQueries(qc);
      // Here rather than in a caller's callbacks, which are lost if the caller unmounts meanwhile.
      useUiStore.getState().endWorkspaceSwitch(true);
    },
    onError: () => useUiStore.getState().endWorkspaceSwitch(false),
  });
}

/**
 * Follows a link into another of the user's workspaces: when `workspaceId` (of a project or task
 * the page just loaded) is one the user can enter but not the current one, switches to it once,
 * keeping the page. A workspace outside the user's list is left alone; the page shows not found.
 */
export function useFollowWorkspace(workspaceId: number | null | undefined): void {
  const me = useMe();
  const { data: workspaces } = useWorkspaces();
  const switcher = useSwitchWorkspace();
  const followed = useRef<number | null>(null);
  const { mutate } = switcher;
  useEffect(() => {
    if (workspaceId == null || workspaceId === me.currentWorkspaceId) return;
    if (!workspaces?.some((w) => w.id === workspaceId)) return;
    if (followed.current === workspaceId) return;
    followed.current = workspaceId;
    mutate(workspaceId);
  }, [workspaceId, me.currentWorkspaceId, workspaces, mutate]);
}

export function useCreateWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => endpoints.createWorkspace(name),
    onSuccess: (created) =>
      qc.setQueryData<WorkspaceDTO[]>(workspaceKeys.list(), (old) => sortWorkspaces([...(old ?? []).filter((w) => w.id !== created.id), created])),
    onSettled: () => qc.invalidateQueries({ queryKey: workspaceKeys.all }),
  });
}

export function useRenameWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: number; name: string }) => endpoints.renameWorkspace(id, name),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: workspaceKeys.all }), qc.invalidateQueries({ queryKey: teamKey })]),
  });
}

export function useDeleteWorkspace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => endpoints.deleteWorkspace(id),
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: workspaceKeys.all }),
        qc.invalidateQueries({ queryKey: teamKey }),
        // Deleting the current workspace moves the user to another one on the server.
        qc.invalidateQueries({ queryKey: meQuery.queryKey }),
      ]),
  });
}

export function useWorkspaceMembers(id: number | null) {
  return useQuery({
    queryKey: workspaceKeys.members(id ?? 0),
    queryFn: () => endpoints.workspaceMembers(id!),
    enabled: id !== null,
  });
}

/** Membership changes move people pickers, the team list and (for oneself) the workspace list. */
function invalidateMembership(qc: QueryClient, id: number) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: workspaceKeys.members(id) }),
    qc.invalidateQueries({ queryKey: workspaceKeys.list() }),
    qc.invalidateQueries({ queryKey: ["users"] }),
    qc.invalidateQueries({ queryKey: teamKey }),
  ]);
}

export function useAddWorkspaceMember(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, role }: { userId: number; role: WorkspaceRole }) => endpoints.addWorkspaceMember(id, userId, role),
    onSettled: () => invalidateMembership(qc, id),
  });
}

export function useUpdateWorkspaceMember(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, role }: { userId: number; role: WorkspaceRole }) => endpoints.updateWorkspaceMember(id, userId, role),
    onSettled: () => invalidateMembership(qc, id),
  });
}

export function useRemoveWorkspaceMember(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: number) => endpoints.removeWorkspaceMember(id, userId),
    onSettled: () => invalidateMembership(qc, id),
  });
}

/**
 * Everyone who could be added to a workspace: the Global Admin reads Settings > Team's full list,
 * a workspace admin the active members of the workspaces they administer.
 */
export function useUserDirectory(enabled: boolean) {
  const me = useMe();
  const isGlobalAdmin = me.systemRole === "global_admin";
  return useQuery({
    queryKey: [...teamKey, "directory", isGlobalAdmin] as const,
    queryFn: async (): Promise<UserDTO[]> => (isGlobalAdmin ? endpoints.team() : endpoints.allUsers()),
    enabled,
    staleTime: 30_000,
  });
}

/** Settings > Team: every user with their workspaces and roles (Global Admin only). */
export function useTeamList(enabled = true) {
  return useQuery({ queryKey: teamKey, queryFn: endpoints.team, enabled });
}

/**
 * Hands the Global Admin role to another user. On success the account is refetched: the old
 * Global Admin is a member now, and the Settings page closes for them.
 */
export function useTransferGlobalAdmin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AdminTransferInput) => endpoints.transferGlobalAdmin(input),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: meQuery.queryKey }),
        qc.invalidateQueries({ queryKey: teamKey }),
        qc.invalidateQueries({ queryKey: workspaceKeys.all }),
        qc.invalidateQueries({ queryKey: ["users"] }),
      ]),
  });
}
