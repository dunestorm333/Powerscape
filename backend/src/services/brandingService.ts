import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { appNameOf, brandingUpdateSchema, MAX_LOGO_BYTES, type BrandingDTO, type LogoVariant } from "@powerscape/shared";
import { nowISO, transaction, type DB } from "../db/postgres.js";
import { badRequest, notFound } from "../errors.js";
import { requireSystemAdmin } from "./accessService.js";
import type { UserRow } from "./authService.js";
import { announceChange } from "./changeStream.js";
import { sniffImageMime } from "./imageService.js";
import type { MailBranding } from "./mailService.js";

/*
 * Custom branding: the app's name and logos, app-wide, kept on the single `workspace_settings`
 * row. Logo files live under STORAGE_DIR/branding (so backups take them with the attachments),
 * named by a fresh key on every upload, so a logo's URL never changes what it shows.
 */

const LOGO_DIR = "branding";
const LOGO_URL = "/api/branding/logos/";
const COLUMN: Record<LogoVariant, "logo_key" | "logo_light_key"> = { main: "logo_key", light: "logo_light_key" };
const EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};
/** A storage key as this service makes them; anything else is never looked up on disk. */
const KEY_PATTERN = /^[0-9a-f-]{36}\.(png|jpg|gif|webp|svg)$/;

interface BrandingRow {
  app_name: string | null;
  logo_key: string | null;
  logo_light_key: string | null;
}

async function brandingRow(db: DB): Promise<BrandingRow> {
  const [row] = await db<BrandingRow[]>`SELECT app_name, logo_key, logo_light_key FROM workspace_settings`;
  return row ?? { app_name: null, logo_key: null, logo_light_key: null };
}

function toDTO(row: BrandingRow): BrandingDTO {
  return {
    appName: row.app_name,
    logoUrl: row.logo_key ? LOGO_URL + row.logo_key : null,
    logoLightUrl: row.logo_light_key ? LOGO_URL + row.logo_light_key : null,
  };
}

/** The branding, public: the sign-in pages show it too. */
export async function getBranding(db: DB): Promise<BrandingDTO> {
  return toDTO(await brandingRow(db));
}

/**
 * The name and logo emails show. Mail sits on a light background, so the light-header version
 * comes first, then the main one. SVG is skipped: Gmail and Outlook don't display it, so an SVG
 * logo would arrive as a broken image. A logo file that can't be read is left out rather than
 * stopping the send.
 */
export async function getMailBranding(db: DB, storageDir: string): Promise<MailBranding> {
  const row = await brandingRow(db);
  for (const key of [row.logo_light_key, row.logo_key]) {
    if (!key || !KEY_PATTERN.test(key) || key.endsWith(".svg")) continue;
    try {
      return { appName: appNameOf(toDTO(row)), logo: { content: await readFile(join(storageDir, LOGO_DIR, key)), contentType: mimeOf(key) } };
    } catch {
      // Missing on disk: try the other version.
    }
  }
  return { appName: appNameOf(toDTO(row)), logo: null };
}

/** A stored logo's type, from the extension this service gave it. */
function mimeOf(key: string): string {
  const ext = key.slice(key.lastIndexOf(".") + 1);
  return Object.entries(EXTENSION).find(([, e]) => e === ext)![0];
}

/** Writes some branding columns, creating the settings row if the instance has none yet. */
async function saveBranding(db: DB, values: Partial<BrandingRow>): Promise<void> {
  const current = await brandingRow(db);
  const next = { ...current, ...values };
  await db`
    INSERT INTO workspace_settings (id, app_name, logo_key, logo_light_key, updated_at)
    VALUES (true, ${next.app_name}, ${next.logo_key}, ${next.logo_light_key}, ${nowISO()})
    ON CONFLICT (id) DO UPDATE SET app_name = EXCLUDED.app_name, logo_key = EXCLUDED.logo_key,
      logo_light_key = EXCLUDED.logo_light_key, updated_at = EXCLUDED.updated_at`;
}

/** Sets or clears the custom name (the Global Admin only). */
export async function updateBranding(db: DB, user: UserRow, input: unknown): Promise<BrandingDTO> {
  requireSystemAdmin(user);
  const data = brandingUpdateSchema.parse(input);
  return transaction(db, async (tx) => {
    await tx`SELECT 1 FROM workspace_settings FOR UPDATE`;
    await saveBranding(tx, { app_name: data.appName });
    await announceChange(tx, "workspace", user.id);
    return getBranding(tx);
  });
}

/**
 * True for an SVG document. SVG is text, so it is recognised by its root element, after an
 * optional BOM, XML declaration, comments and doctype.
 */
function isSvg(bytes: Buffer): boolean {
  const head = bytes.subarray(0, 4096).toString("utf8").replace(/^\uFEFF/, "");
  return /^\s*(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE\s+svg[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head);
}

/** Removes a replaced logo's file; a file already gone is fine. */
async function removeFile(storageDir: string, key: string | null): Promise<void> {
  if (!key) return;
  await unlink(join(storageDir, LOGO_DIR, key)).catch(() => undefined);
}

/** Stores an uploaded logo in one slot, replacing the one there (the Global Admin only). */
export async function uploadLogo(
  db: DB,
  user: UserRow,
  storageDir: string,
  variant: LogoVariant,
  bytes: Buffer,
): Promise<BrandingDTO> {
  requireSystemAdmin(user);
  if (!bytes || bytes.length === 0) throw badRequest("The file is empty");
  if (bytes.length > MAX_LOGO_BYTES) throw badRequest("The logo is larger than 1 MB");
  const mime = sniffImageMime(bytes) ?? (isSvg(bytes) ? "image/svg+xml" : null);
  if (!mime) throw badRequest("Only PNG, JPEG, GIF, WebP and SVG images can be used as a logo");
  const key = `${randomUUID()}.${EXTENSION[mime]}`;
  await mkdir(join(storageDir, LOGO_DIR), { recursive: true });
  await writeFile(join(storageDir, LOGO_DIR, key), bytes);
  let replaced: string | null = null;
  try {
    const result = await transaction(db, async (tx) => {
      await tx`SELECT 1 FROM workspace_settings FOR UPDATE`;
      replaced = (await brandingRow(tx))[COLUMN[variant]];
      await saveBranding(tx, { [COLUMN[variant]]: key });
      await announceChange(tx, "workspace", user.id);
      return getBranding(tx);
    });
    await removeFile(storageDir, replaced);
    return result;
  } catch (err) {
    await removeFile(storageDir, key);
    throw err;
  }
}

/** Empties a logo slot, back to the default (the Global Admin only). */
export async function removeLogo(db: DB, user: UserRow, storageDir: string, variant: LogoVariant): Promise<BrandingDTO> {
  requireSystemAdmin(user);
  let removed: string | null = null;
  const result = await transaction(db, async (tx) => {
    await tx`SELECT 1 FROM workspace_settings FOR UPDATE`;
    removed = (await brandingRow(tx))[COLUMN[variant]];
    await saveBranding(tx, { [COLUMN[variant]]: null });
    await announceChange(tx, "workspace", user.id);
    return getBranding(tx);
  });
  await removeFile(storageDir, removed);
  return result;
}

/** A logo's bytes by its key, for anyone (the sign-in pages show it). Only a current logo is served. */
export async function readLogo(db: DB, storageDir: string, key: string): Promise<{ bytes: Buffer; mime: string }> {
  if (!KEY_PATTERN.test(key)) throw notFound("Logo not found");
  const row = await brandingRow(db);
  if (row.logo_key !== key && row.logo_light_key !== key) throw notFound("Logo not found");
  const mime = mimeOf(key);
  try {
    return { bytes: await readFile(join(storageDir, LOGO_DIR, key)), mime };
  } catch {
    throw notFound("Logo not found");
  }
}
