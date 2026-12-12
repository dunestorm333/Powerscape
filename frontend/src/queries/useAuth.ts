import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  LoginInput,
  PasswordChangeInput,
  PasswordResetConfirmInput,
  PasswordResetRequestInput,
  ProfileUpdateInput,
  MeDTO,
  RegisterInput,
} from "@powerscape/shared";
import { ApiError } from "../api/client";
import { endpoints, uploadBackground } from "../api/endpoints";

/** The signed-in user, or null when signed out. */
export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: async (): Promise<MeDTO | null> => {
    try {
      return await endpoints.me();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return null;
      throw err;
    }
  },
  staleTime: 5 * 60_000,
});

export function useMe(): MeDTO {
  const { data } = useQuery(meQuery);
  // Routes under the app layout only render once the user is loaded.
  return data!;
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) => endpoints.login(input),
    onSuccess: (user) => qc.setQueryData(meQuery.queryKey, user),
  });
}

export function useRegister() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: RegisterInput) => endpoints.register(input),
    onSuccess: (user) => qc.setQueryData(meQuery.queryKey, user),
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => endpoints.logout(),
    onSuccess: () => {
      qc.clear();
      qc.setQueryData(meQuery.queryKey, null);
    },
  });
}

/**
 * The account as the server will return it after `input`: an edit's value becomes an override
 * (and the effective value), `null` drops the override back to the template, and
 * `resetNotificationSettings` drops them all.
 */
export function applyProfileUpdate(me: MeDTO, input: ProfileUpdateInput): MeDTO {
  const { notificationSettings: edit, resetNotificationSettings, ...rest } = input;
  const next: MeDTO = { ...me, ...rest };
  if (resetNotificationSettings) {
    next.notificationOverrides = {};
    next.notificationSettings = { ...me.notificationTemplate };
  }
  if (edit) {
    const overrides: Record<string, unknown> = { ...next.notificationOverrides };
    const effective: Record<string, unknown> = { ...next.notificationSettings };
    for (const [key, value] of Object.entries(edit)) {
      if (value === undefined) continue;
      if (value === null) {
        delete overrides[key];
        effective[key] = (me.notificationTemplate as unknown as Record<string, unknown>)[key];
      } else {
        overrides[key] = value;
        effective[key] = value;
      }
    }
    next.notificationOverrides = overrides as MeDTO["notificationOverrides"];
    next.notificationSettings = effective as unknown as MeDTO["notificationSettings"];
  }
  return next;
}

export function useUpdateProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProfileUpdateInput) => endpoints.updateMe(input),
    // Apply straight away; roll back if the server rejects it.
    onMutate: (input) => {
      const previous = qc.getQueryData(meQuery.queryKey);
      if (previous) {
        qc.setQueryData(meQuery.queryKey, applyProfileUpdate(previous, input));
      }
      return { previous };
    },
    onError: (_err, _input, context) => {
      if (context?.previous) qc.setQueryData(meQuery.queryKey, context.previous);
    },
    onSuccess: (user) => qc.setQueryData(meQuery.queryKey, user),
  });
}

/** "Forgot password?": asks for a link to be emailed to an address. */
export function useRequestPasswordReset() {
  return useMutation({ mutationFn: (input: PasswordResetRequestInput) => endpoints.requestPasswordReset(input) });
}

/** Redeems a reset link. Afterwards every session of the user is gone, this browser included. */
export function useResetPassword() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ token, password }: { token: string } & PasswordResetConfirmInput) => endpoints.resetPassword(token, { password }),
    onSuccess: () => qc.setQueryData(meQuery.queryKey, null),
  });
}

/** The Profile page's change-password form. Keeps this session, kills the others. */
export function useChangePassword() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PasswordChangeInput) => endpoints.changePassword(input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["me"] }),
  });
}

/** Starts (or replaces) the pending email change; the account keeps its address until the link is used. */
export function useRequestEmailChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { newEmail: string; currentPassword?: string }) => endpoints.requestEmailChange(input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: meQuery.queryKey }),
  });
}

export function useResendEmailChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => endpoints.resendEmailChange(),
    onSuccess: () => void qc.invalidateQueries({ queryKey: meQuery.queryKey }),
  });
}

export function useCancelEmailChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => endpoints.cancelEmailChange(),
    onSuccess: () => void qc.invalidateQueries({ queryKey: meQuery.queryKey }),
  });
}

/** Redeems the emailed link: the address is swapped and the fresh account replaces the cached one. */
export function useConfirmEmailChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (token: string) => endpoints.confirmEmailChange(token),
    onSuccess: (me) => qc.setQueryData(meQuery.queryKey, me),
  });
}

/** Uploads the user's board background (the Profile page), replacing any they had. */
export function useUploadBackground() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => uploadBackground(file),
    onSuccess: (user) => qc.setQueryData(meQuery.queryKey, user),
  });
}

/** Removes the user's board background. */
export function useRemoveBackground() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => endpoints.removeBackground(),
    onSuccess: (user) => qc.setQueryData(meQuery.queryKey, user),
  });
}
