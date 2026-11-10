/** The image types an upload may have, decided by the server from the file's bytes. */
export const IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

/** The largest image a single upload may have. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** An uploaded image, referenced in a description as `![file name](url)`. */
export interface ImageUploadDTO {
  id: number;
  /** The relative URL to put in the description markdown, e.g. /api/images/ab12cd.png. */
  url: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
}
