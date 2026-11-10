import type { FastifyInstance } from "fastify";
import type { DB } from "../db/postgres.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import type { Config } from "../config.js";
import { readTaskImage, uploadTaskImage } from "../services/imageService.js";

export function imageRoutes(app: FastifyInstance, { db, config }: { db: DB; config: Config }): void {
  // Uploads send the raw file bytes (application/octet-stream); the type parser is registered in app.ts.
  app.post<{ Params: { id: string }; Querystring: { name?: string } }>("/api/tasks/:id/images", async (req, reply) => {
    const bytes = req.body;
    if (!Buffer.isBuffer(bytes)) throw badRequest("Send the image bytes as application/octet-stream");
    const result = await uploadTaskImage(db, requireUser(req), config.storageDir, parseId(req.params.id), bytes, req.query.name);
    reply.code(201);
    return result;
  });

  app.get<{ Params: { key: string } }>("/api/images/:key", async (req, reply) => {
    const { bytes, mime } = await readTaskImage(db, requireUser(req), config.storageDir, req.params.key);
    // Storage keys are never reused, so a browser may keep one for good.
    reply.header("Cache-Control", "private, max-age=31536000, immutable").type(mime);
    return bytes;
  });
}

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

