import type { FastifyInstance } from "fastify";
import type { BackupStatusDTO } from "@powerscape/shared";
import { requireAdmin } from "../middleware/auth.js";
import type { BackupService } from "../services/backupService.js";

/** Settings > Backups: admins see the backups on the volume and start one. Nothing here restores, downloads or deletes. */
export function backupRoutes(app: FastifyInstance, { backups }: { backups: BackupService }): void {
  app.get("/api/backups", async (req): Promise<BackupStatusDTO> => {
    requireAdmin(req);
    return backups.status();
  });

  // Answers once the run has started (a dump can take minutes); the section polls for the result.
  app.post("/api/backups/run", async (req, reply): Promise<BackupStatusDTO> => {
    requireAdmin(req);
    const status = await backups.startManual();
    reply.code(202);
    return status;
  });
}
