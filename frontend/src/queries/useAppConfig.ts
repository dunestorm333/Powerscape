import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { appNameOf, type AppEnv, type BrandingDTO, type LogoVariant } from "@powerscape/shared";
import { endpoints, uploadLogo } from "../api/endpoints";

/** Where the last branding seen is kept, so the next load paints it before the config arrives (see index.html). */
export const BRANDING_STORAGE_KEY = "powerscape-branding";

/** The branding this browser saw last, or null. */
export function cachedBranding(): BrandingDTO | null {
  try {
    const raw = localStorage.getItem(BRANDING_STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<BrandingDTO>;
    return { appName: value.appName ?? null, logoUrl: value.logoUrl ?? null, logoLightUrl: value.logoLightUrl ?? null };
  } catch {
    return null;
  }
}

/** Remembers the branding for the next load; the defaults are forgotten rather than stored. */
export function rememberBranding(branding: BrandingDTO): void {
  try {
    if (!branding.appName && !branding.logoUrl && !branding.logoLightUrl) localStorage.removeItem(BRANDING_STORAGE_KEY);
    else localStorage.setItem(BRANDING_STORAGE_KEY, JSON.stringify(branding));
  } catch {
    // Storage blocked: the next load shows the defaults until the config arrives.
  }
}

/**
 * The instance's public configuration. The environment and mail can't change while the page is
 * open; the branding can, and a change to it refetches this (useLiveSync).
 */
export const appConfigQuery = queryOptions({
  queryKey: ["app-config"],
  queryFn: async () => {
    const config = await endpoints.appConfig();
    if (config.branding) rememberBranding(config.branding);
    return config;
  },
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

const DEFAULT_BRANDING: BrandingDTO = { appName: null, logoUrl: null, logoLightUrl: null };

/** The custom name and logos: the ones this browser saw last until the config arrives. */
export function useBranding(): BrandingDTO {
  return useQuery(appConfigQuery).data?.branding ?? cachedBranding() ?? DEFAULT_BRANDING;
}

/** The app's name: the custom one, or Powerscape. */
export function useAppName(): string {
  return appNameOf(useBranding());
}

/** Puts changed branding into the config, so every logo and name updates at once. */
function useSetBranding() {
  const qc = useQueryClient();
  return (branding: BrandingDTO) => {
    rememberBranding(branding);
    qc.setQueryData(appConfigQuery.queryKey, (config) => (config ? { ...config, branding } : config));
  };
}

/** Settings > Global: sets or clears the custom name. */
export function useUpdateAppName() {
  const set = useSetBranding();
  return useMutation({ mutationFn: (appName: string | null) => endpoints.updateBranding(appName), onSuccess: set });
}

/** Settings > Global: uploads a logo into a slot. */
export function useUploadLogo() {
  const set = useSetBranding();
  return useMutation({ mutationFn: ({ variant, file }: { variant: LogoVariant; file: File }) => uploadLogo(variant, file), onSuccess: set });
}

/** Settings > Global: empties a logo slot. */
export function useRemoveLogo() {
  const set = useSetBranding();
  return useMutation({ mutationFn: (variant: LogoVariant) => endpoints.removeLogo(variant), onSuccess: set });
}
