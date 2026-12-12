/** The largest board background a single upload may have. */
export const MAX_BACKGROUND_BYTES = 5 * 1024 * 1024;

/** The image types a board background may be (no SVG: it is a photo-like layer). */
export const BACKGROUND_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
