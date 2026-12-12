import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { MAX_BACKGROUND_BYTES } from "@powerscape/shared";
import { transaction, type DB } from "../db/postgres.js";
import { badRequest, notFound } from "../errors.js";
import type { UserRow } from "./authService.js";
import { sniffImageMime } from "./imageService.js";

/*
 * Custom board backgrounds: each user may upload one image, shown behind every board view they
 * open. The file lives under STORAGE_DIR/backgrounds (so backups take it with the attachments),
 * named by a fresh key on every upload, so its URL never changes what it shows. Only its owner can
 * fetch it.
 */

const BACKGROUND_DIR = "backgrounds";
const BACKGROUND_URL = "/api/backgrounds/";
const EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};
/** A storage key as this service makes them; anything else is never looked up on disk. */
const KEY_PATTERN = /^[0-9a-f-]{36}\.(png|jpg|gif|webp)$/;

/** The URL a stored background is served at, or null for none. */
export function backgroundUrl(key: string | null): string | null {
  return key ? BACKGROUND_URL + key : null;
}

/** Removes a replaced background's file; a file already gone is fine. */
async function removeFile(storageDir: string, key: string | null): Promise<void> {
  if (!key) return;
  await unlink(join(storageDir, BACKGROUND_DIR, key)).catch(() => undefined);
}

/**
 * Sets the user's background key and returns the one it replaced, locked so two writes can't both
 * keep a file. A new image switches the background on, so an upload always shows.
 */
async function swapKey(db: DB, userId: number, key: string | null): Promise<string | null> {
  return transaction(db, async (tx) => {
    const [row] = await tx<{ background_key: string | null }[]>`SELECT background_key FROM users WHERE id = ${userId} FOR UPDATE`;
    if (key === null) await tx`UPDATE users SET background_key = NULL WHERE id = ${userId}`;
    else await tx`UPDATE users SET background_key = ${key}, background_enabled = true WHERE id = ${userId}`;
    return row?.background_key ?? null;
  });
}

/** Stores the user's uploaded background, replacing the one they had. */
export async function uploadBackground(db: DB, user: UserRow, storageDir: string, bytes: Buffer): Promise<void> {
  if (!bytes || bytes.length === 0) throw badRequest("The file is empty");
  if (bytes.length > MAX_BACKGROUND_BYTES) throw badRequest("The background is larger than 5 MB");
  const mime = sniffImageMime(bytes);
  if (!mime) throw badRequest("Only PNG, JPEG, GIF and WebP images can be used as a background");
  const key = `${randomUUID()}.${EXTENSION[mime]}`;
  await mkdir(join(storageDir, BACKGROUND_DIR), { recursive: true });
  await writeFile(join(storageDir, BACKGROUND_DIR, key), bytes);
  let replaced: string | null;
  try {
    replaced = await swapKey(db, user.id, key);
  } catch (err) {
    await removeFile(storageDir, key);
    throw err;
  }
  await removeFile(storageDir, replaced);
}

/** Clears the user's background. */
export async function removeBackground(db: DB, user: UserRow, storageDir: string): Promise<void> {
  await removeFile(storageDir, await swapKey(db, user.id, null));
}

/** A background's bytes by its key, for its owner only. */
export async function readBackground(user: UserRow, storageDir: string, key: string): Promise<{ bytes: Buffer; mime: string }> {
  if (!KEY_PATTERN.test(key) || user.background_key !== key) throw notFound("Background not found");
  const ext = key.slice(key.lastIndexOf(".") + 1);
  const mime = Object.entries(EXTENSION).find(([, e]) => e === ext)![0];
  try {
    return { bytes: await readFile(join(storageDir, BACKGROUND_DIR, key)), mime };
  } catch {
    throw notFound("Background not found");
  }
}
