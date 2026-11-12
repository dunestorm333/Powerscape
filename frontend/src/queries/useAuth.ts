import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  LoginInput,
  PasswordChangeInput,
  PasswordResetConfirmInput,
  PasswordResetRequestInput,
  ProfileUpdateInput,
  RegisterInput,
  UserDTO,
} from "@powerscape/shared";
import { ApiError } from "../api/client";
import { endpoints } from "../api/endpoints";

/** The signed-in user, or null when signed out. */
export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: async (): Promise<UserDTO | null> => {
    try {
      return await endpoints.me();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return null;
      throw err;
    }
  },
  staleTime: 5 * 60_000,
});

export function useMe(): UserDTO {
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

export function useUpdateProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProfileUpdateInput) => endpoints.updateMe(input),
    // Apply straight away; roll back if the server rejects it.
    onMutate: (input) => {
      const previous = qc.getQueryData(meQuery.queryKey);
      if (previous) {
        const { notificationSettings, ...rest } = input;
        const next: UserDTO = { ...previous, ...rest, notificationSettings: { ...previous.notificationSettings, ...notificationSettings } };
        qc.setQueryData(meQuery.queryKey, next);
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
