import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { endpoints, type CreateApiKeyInput } from "../api/endpoints";

export const API_KEYS_KEY = ["apiKeys"] as const;

/** The signed-in user's active API keys (Profile > API keys, Phase 6.16). */
export function useApiKeys() {
  return useQuery({ queryKey: API_KEYS_KEY, queryFn: endpoints.apiKeys });
}

export function useCreateApiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateApiKeyInput) => endpoints.createApiKey(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: API_KEYS_KEY }),
  });
}

export function useRevokeApiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => endpoints.revokeApiKey(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: API_KEYS_KEY }),
  });
}
