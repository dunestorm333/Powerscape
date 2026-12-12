import type { FastifyInstance } from "fastify";
import type { Config } from "../config.js";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import type { MailService } from "../services/mailService.js";
import type { UserRow } from "../services/authService.js";
import { readBackground, removeBackground, uploadBackground } from "../services/backgroundService.js";
import { buildMe } from "../services/meService.js";

/** The Profile page's board background: upload, remove, and the image itself (its owner only). */
export function backgroundRoutes(app: FastifyInstance, { db, config, mail }: { db: DB; config: Config; mail: MailService }): void {
  const me = async (id: number) => {
    const [row] = await db<UserRow[]>`SELECT * FROM users WHERE id = ${id}`;
    return buildMe(db, row!, mail.enabled);
  };

  // Uploads send the raw file bytes (application/octet-stream), as task images do.
  app.put("/api/auth/me/background", async (req) => {
    const user = requireUser(req);
    const bytes = req.body;
    if (!Buffer.isBuffer(bytes)) throw badRequest("Send the image bytes as application/octet-stream");
    await uploadBackground(db, user, config.storageDir, bytes);
    return me(user.id);
  });

  app.delete("/api/auth/me/background", async (req) => {
    const user = requireUser(req);
    await removeBackground(db, user, config.storageDir);
    return me(user.id);
  });

  app.get<{ Params: { key: string } }>("/api/backgrounds/:key", async (req, reply) => {
    const { bytes, mime } = await readBackground(requireUser(req), config.storageDir, req.params.key);
    // A new upload gets a new key, so a browser may keep one for good.
    reply.header("Cache-Control", "private, max-age=31536000, immutable").header("X-Content-Type-Options", "nosniff").type(mime);
    return bytes;
  });
}
