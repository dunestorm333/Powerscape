import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InvitationCreateInput, UserUpdateInput } from "@powerscape/shared";
import { endpoints } from "../api/endpoints";

export function useUsers() {
  return useQuery({ queryKey: ["users"], queryFn: endpoints.users, staleTime: 60_000 });
}

export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: UserUpdateInput & { id: number }) => endpoints.updateUser(id, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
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

/** Admin: revoke all of a user's API keys (Phase 6.16); resolves to how many were revoked. */
export function useRevokeUserApiKeys() {
  return useMutation({ mutationFn: (id: number) => endpoints.revokeUserApiKeys(id) });
}
