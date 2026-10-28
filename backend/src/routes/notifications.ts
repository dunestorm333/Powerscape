import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { DB } from "../db/sqlite.js";
import { badRequest } from "../errors.js";
import { requireUser } from "../middleware/auth.js";
import { listNotifications, markAllNotificationsRead, markNotification } from "../services/notificationService.js";
import { listSlaPresets, updateSlaPresets } from "../services/slaPresetService.js";

function parseId(value: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest("Invalid id");
  return id;
}

const listQuerySchema = z.object({
  unread: z.enum(["1", "0", "true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.coerce.number().int().positive().optional(),
});

const markSchema = z.object({ read: z.boolean().default(true) }).strict();

/** Spec §6.1 NOTIFICATIONS (plus mark-all-read for the bell) and SLA PRESETS. */
export function notificationRoutes(app: FastifyInstance, { db }: { db: DB }): void {
  app.get("/api/notifications", async (req) => {
    const q = listQuerySchema.parse(req.query);
    return listNotifications(db, requireUser(req), {
      unreadOnly: q.unread === "1" || q.unread === "true",
      limit: q.limit,
      before: q.before,
    });
  });

  app.patch<{ Params: { id: string } }>("/api/notifications/:id", async (req) => {
    const user = requireUser(req);
    const { read } = markSchema.parse(req.body ?? {});
    return markNotification(db, user, parseId(req.params.id), read);
  });

  app.post("/api/notifications/read-all", async (req) => markAllNotificationsRead(db, requireUser(req)));

  app.get("/api/sla-presets", async (req) => {
    requireUser(req);
    return listSlaPresets(db);
  });

  app.put("/api/sla-presets", async (req) => updateSlaPresets(db, requireUser(req), req.body));
}
