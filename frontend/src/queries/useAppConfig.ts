import { queryOptions, useQuery } from "@tanstack/react-query";
import type { AppEnv } from "@powerscape/shared";
import { endpoints } from "../api/endpoints";

/** The instance's public configuration. It can't change while the page is open, so cache it for good. */
export const appConfigQuery = queryOptions({
  queryKey: ["app-config"],
  queryFn: () => endpoints.appConfig(),
  staleTime: Infinity,
});

/** The environment the backend runs as; undefined until the first response (or if it failed). */
export function useAppEnv(): AppEnv | undefined {
  return useQuery(appConfigQuery).data?.env;
}

/**
 * Whether this instance can email anyone (SMTP_HOST and MAIL_FROM set). It decides whether
 * "Forgot password?" exists and whether invitation forms talk about sending or copying.
 */
export function useMailEnabled(): boolean {
  return useQuery(appConfigQuery).data?.mailEnabled ?? false;
}
