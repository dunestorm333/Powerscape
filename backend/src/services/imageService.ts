import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { MAX_IMAGE_BYTES, type ImageUploadDTO } from "@powerscape/shared";
import type { DB } from "../db/postgres.js";
import { badRequest, notFound } from "../errors.js";
import { requireProjectRole } from "./accessService.js";
import { writeAudit } from "./auditService.js";
import type { UserRow } from "./authService.js";
import { getTaskRow } from "./phaseService.js";

interface AttachmentRow {
  id: number;
  project_id: number;
  task_id: number | null;
  file_name: string;
  mime_type: string;
  byte_size: number;
  storage_key: string;
}

/** Reads the image type from the file's own bytes, so a mislabelled upload is still handled right. */
export function sniffImageMime(bytes: Buffer): string | null {
  if (bytes.length < 12) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  const head = bytes.subarray(0, 12).toString("latin1");
  if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) return "image/gif";
  if (head.startsWith("RIFF") && head.slice(8) === "WEBP") return "image/webp";
  return null;
}

const EXTENSION: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

/** The file name to record, without any path a client may have sent and cut to a sane length. */
function safeFileName(name: string | undefined, mime: string): string {
  const base = (name ?? "").split(/[\\/]/).pop()!.trim().slice(0, 200);
  return base || `image.${EXTENSION[mime]}`;
}

/**
 * Saves an uploaded image for a task's description: stores the file on disk under `storageDir` and
 * records it. Returns the relative URL the description references it by.
 */
export async function uploadTaskImage(
  db: DB,
  user: UserRow,
  storageDir: string,
  taskId: number,
  bytes: Buffer,
  fileName: string | undefined,
): Promise<ImageUploadDTO> {
  if (!bytes || bytes.length === 0) throw badRequest("The file is empty");
  if (bytes.length > MAX_IMAGE_BYTES) throw badRequest("The image is larger than 10 MB");
  const mime = sniffImageMime(bytes);
  if (!mime) throw badRequest("Only PNG, JPEG, GIF and WebP images can be uploaded");
  const task = await getTaskRow(db, taskId);
  await requireProjectRole(db, user, task.project_id, "editor");

  const name = safeFileName(fileName, mime);
  const storageKey = `${randomUUID()}.${EXTENSION[mime]}`;
  await mkdir(storageDir, { recursive: true });
  await writeFile(join(storageDir, storageKey), bytes);
  const [row] = await db<AttachmentRow[]>`
    INSERT INTO attachments (project_id, task_id, file_name, mime_type, byte_size, storage_key, created_by)
    VALUES (${task.project_id}, ${task.id}, ${name}, ${mime}, ${bytes.length}, ${storageKey}, ${user.id})
    RETURNING id, project_id, task_id, file_name, mime_type, byte_size, storage_key`;
  // For the task's activity log; an upload is not undoable, so it is a batch of its own.
  await writeAudit(db, user.id, randomUUID(), "attachment_added", "attachment", row!.id, null, {
    project_id: row!.project_id,
    task_id: row!.task_id,
    file_name: row!.file_name,
  });
  return { id: row!.id, url: `/api/images/${row!.storage_key}`, fileName: row!.file_name, mimeType: row!.mime_type, byteSize: row!.byte_size };
}

/**
 * The bytes of an image by its storage key, for a signed-in member of its project (an image's URL
 * only renders for people who could see the description anyway).
 */
export async function readTaskImage(
  db: DB,
  user: UserRow,
  storageDir: string,
  key: string,
): Promise<{ bytes: Buffer; mime: string; fileName: string }> {
  const [row] = await db<AttachmentRow[]>`SELECT * FROM attachments WHERE storage_key = ${key}`;
  if (!row) throw notFound("Image not found");
  await requireProjectRole(db, user, row.project_id, "viewer");
  try {
    return { bytes: await readFile(join(storageDir, row.storage_key)), mime: row.mime_type, fileName: row.file_name };
  } catch {
    throw notFound("Image not found");
  }
}
