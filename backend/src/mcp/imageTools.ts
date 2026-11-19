import { z } from "zod";
import { HttpError } from "../errors.js";
import { readTaskImage } from "../services/imageService.js";
import type { TaskRow } from "../services/phaseService.js";
import { getTask } from "../services/taskService.js";
import { defineTool, ToolResult, type ContentBlock, type Tool } from "./registry.js";

/** Images one call returns; `offset` pages the rest. */
const DEFAULT_IMAGES = 5;
const MAX_IMAGES = 10;
/**
 * The largest image sent inline. Base64 grows it by a third, so this keeps each one under the 5 MB
 * that model APIs accept; bigger ones are listed with their URL instead.
 */
export const MAX_INLINE_IMAGE_BYTES = 3_750_000;

/** The storage key of every `/api/images/<key>` reference in a description, in order, without repeats. */
export function imageKeys(text: string): string[] {
  const keys = [...text.matchAll(/\/api\/images\/([A-Za-z0-9-]+\.[A-Za-z0-9]+)/g)].map((m) => m[1]!);
  return [...new Set(keys)];
}

interface ImageRef {
  taskId: number;
  key: string;
}

const getTaskImages = defineTool({
  name: "get_task_images",
  description:
    "The images in a task's description (and its sub-tasks' unless includeSubtasks is false), returned as image content you can look at, in the order they appear; get_task shows them only as /api/images/... links.",
  input: z
    .object({
      taskId: z.number().int().positive().describe("Task id (from list_tasks, get_task or search)"),
      includeSubtasks: z.boolean().default(true).describe("Also return images in the descriptions of its non-archived sub-tasks"),
      limit: z.number().int().min(1).max(MAX_IMAGES).default(DEFAULT_IMAGES).describe(`Images to return (at most ${MAX_IMAGES})`),
      offset: z.number().int().min(0).default(0).describe("Skip this many images (a result's nextOffset)"),
    })
    .strict(),
  readOnly: true,
  handler: async ({ db, user, config }, { taskId, includeSubtasks, limit, offset }) => {
    const task = await getTask(db, user, taskId);
    const subtasks = includeSubtasks
      ? await db<Pick<TaskRow, "id" | "description">[]>`
          SELECT id, description FROM tasks WHERE parent_id = ${task.id} AND archived_at IS NULL ORDER BY order_index, id`
      : [];
    const seen = new Set<string>();
    const refs: ImageRef[] = [];
    for (const t of [{ id: task.id, description: task.description }, ...subtasks]) {
      for (const key of imageKeys(t.description ?? "")) {
        if (seen.has(key)) continue;
        seen.add(key);
        refs.push({ taskId: t.id, key });
      }
    }

    const page = refs.slice(offset, offset + limit);
    const images: Record<string, unknown>[] = [];
    const content: ContentBlock[] = [];
    for (const [i, ref] of page.entries()) {
      const url = `/api/images/${ref.key}`;
      const index = offset + i + 1;
      try {
        const image = await readTaskImage(db, user, config.storageDir, ref.key);
        const entry = { index, taskId: ref.taskId, url, fileName: image.fileName, mimeType: image.mime, byteSize: image.bytes.length };
        if (image.bytes.length > MAX_INLINE_IMAGE_BYTES) {
          images.push({ ...entry, included: false, reason: "Too large to return inline" });
          continue;
        }
        images.push({ ...entry, included: true });
        content.push({ type: "text", text: `Image ${index}: ${image.fileName} (task ${ref.taskId})` });
        content.push({ type: "image", data: image.bytes.toString("base64"), mimeType: image.mime });
      } catch (err) {
        // A link to a missing image, or to one in a project the user can't see, is skipped, not fatal.
        if (!(err instanceof HttpError)) throw err;
        images.push({ index, taskId: ref.taskId, url, included: false, reason: err.message });
      }
    }

    const nextOffset = offset + page.length < refs.length ? offset + page.length : null;
    const structured = { taskId: task.id, total: refs.length, images, nextOffset };
    const included = images.filter((i) => i.included).length;
    const text =
      refs.length === 0
        ? "This task's description has no images."
        : `${included} of ${refs.length} image${refs.length === 1 ? "" : "s"} follow${nextOffset !== null ? ` (pass offset ${nextOffset} for more)` : ""}. ${JSON.stringify(structured)}`;
    return new ToolResult(structured, { text, content });
  },
});

export const imageTools: readonly Tool[] = [getTaskImages];
