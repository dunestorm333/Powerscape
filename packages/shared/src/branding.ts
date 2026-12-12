import { z } from "zod";

/** The app's name when no custom one is set. */
export const DEFAULT_APP_NAME = "Powerscape";

/** The longest custom app name. */
export const APP_NAME_MAX_LENGTH = 40;

/** The largest logo a single upload may have. */
export const MAX_LOGO_BYTES = 1024 * 1024;

/** The two logo slots: the main one, and an optional one for light headers. */
export const LOGO_VARIANTS = ["main", "light"] as const;
export type LogoVariant = (typeof LOGO_VARIANTS)[number];

/**
 * The instance's branding, set by the Global Admin. Null fields mean the default: the
 * Powerscape name, and the Powerscape icon.
 */
export interface BrandingDTO {
  appName: string | null;
  /** Shown on dark headers, and on light ones when there is no light version; also the favicon. */
  logoUrl: string | null;
  /** Shown on light headers (light theme, or a light project colour). */
  logoLightUrl: string | null;
}

/** PATCH /api/branding: the custom name, or null (or blank) for the default. */
export const brandingUpdateSchema = z
  .object({
    appName: z
      .string()
      .trim()
      .max(APP_NAME_MAX_LENGTH, `The name can be at most ${APP_NAME_MAX_LENGTH} characters`)
      .nullable()
      .transform((v) => (v ? v : null)),
  })
  .strict();

/** The name to show: the custom one, or Powerscape. */
export function appNameOf(branding: Pick<BrandingDTO, "appName"> | null | undefined): string {
  return branding?.appName || DEFAULT_APP_NAME;
}
