import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InvitationCreateInput, UserUpdateInput } from "@powerscape/shared";
import { endpoints } from "../api/endpoints";
import { projectKeys } from "./useProjects";
import { teamKey } from "./useWorkspaces";

export function useUsers() {
  return useQuery({ queryKey: ["users"], queryFn: endpoints.users, staleTime: 60_000 });
}

/** Each user's profile colour by id, for drawing member badges in it. */
export function useProfileColors(): ReadonlyMap<number, string> {
  const { data: users } = useUsers();
  return useMemo(() => new Map((users ?? []).map((u) => [u.id, u.accentColor])), [users]);
}

export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: UserUpdateInput & { id: number }) => endpoints.updateUser(id, input),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ["users"] }), qc.invalidateQueries({ queryKey: teamKey })]),
  });
}

/** Permanently deletes a deactivated account; projects they still owned pass to the caller. */
export function useDeleteUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => endpoints.deleteUser(id),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["users"] }),
        qc.invalidateQueries({ queryKey: teamKey }),
        qc.invalidateQueries({ queryKey: projectKeys.all }),
      ]),
  });
}

export function useInvitations(enabled: boolean) {
  return useQuery({ queryKey: ["invitations"], queryFn: endpoints.invitations, enabled });
}

export function useCreateInvitation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: InvitationCreateInput) => endpoints.createInvitation(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["invitations"] }),
  });
}

export function useRevokeInvitation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => endpoints.revokeInvitation(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["invitations"] }),
  });
}

/** Resend an invitation: the server issues a new token (killing the old link) and mails it again. */
export function useResendInvitation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => endpoints.resendInvitation(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["invitations"] }),
  });
}

/** Admin: hand a user a reset link — emailed, or returned to copy when mail is off. */
export function useSendPasswordReset() {
  return useMutation({ mutationFn: (id: number) => endpoints.sendPasswordReset(id) });
}

/** Admin: revoke all of a user's API keys; resolves to how many were revoked. */
export function useRevokeUserApiKeys() {
  return useMutation({ mutationFn: (id: number) => endpoints.revokeUserApiKeys(id) });
}
