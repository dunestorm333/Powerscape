import type { FastifyInstance } from "fastify";
import { LOGO_VARIANTS, type LogoVariant } from "@powerscape/shared";
import type { Config } from "../config.js";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import { readLogo, removeLogo, updateBranding, uploadLogo } from "../services/brandingService.js";

export function brandingRoutes(app: FastifyInstance, { db, config }: { db: DB; config: Config }): void {
  /** Settings > Global: the custom name. Reads go through the public GET /api/config. */
  app.patch("/api/branding", async (req) => updateBranding(db, requireUser(req), req.body));

  // Uploads send the raw file bytes (application/octet-stream), as task images do.
  app.put<{ Params: { variant: string } }>("/api/branding/logos/:variant", async (req) => {
    const bytes = req.body;
    if (!Buffer.isBuffer(bytes)) throw badRequest("Send the image bytes as application/octet-stream");
    return uploadLogo(db, requireUser(req), config.storageDir, parseVariant(req.params.variant), bytes);
  });

  app.delete<{ Params: { variant: string } }>("/api/branding/logos/:variant", async (req) =>
    removeLogo(db, requireUser(req), config.storageDir, parseVariant(req.params.variant)),
  );

  // Public: the sign-in pages and the favicon show the logo before anyone signs in.
  app.get<{ Params: { key: string } }>("/api/branding/logos/:key", async (req, reply) => {
    const { bytes, mime } = await readLogo(db, config.storageDir, req.params.key);
    // A new upload gets a new key, so a browser may keep one for good. An SVG opened on its own
    // runs no script and loads nothing.
    reply
      .header("Cache-Control", "public, max-age=31536000, immutable")
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox")
      .type(mime);
    return bytes;
  });
}

function parseVariant(value: string): LogoVariant {
  if (!(LOGO_VARIANTS as readonly string[]).includes(value)) throw badRequest("Unknown logo");
  return value as LogoVariant;
}
