import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/sqlite.js";
import { bootstrapAdminInvitation, purgeExpiredSessions } from "./services/authService.js";
import { scheduleBackups } from "./services/backupService.js";
import { recomputeAllPhaseDates } from "./services/phaseSchedule.js";
import { attachSlaJob } from "./services/slaJob.js";

const config = loadConfig();
const db = openDatabase(config.databasePath);
const app = await buildApp(config, db, {
  level: process.env.LOG_LEVEL ?? "info",
});

const rederived = recomputeAllPhaseDates(db);
if (rederived > 0) app.log.info(`Re-derived the dates of ${rederived} phases from their tasks`);

purgeExpiredSessions(db);
const purgeTimer = setInterval(() => purgeExpiredSessions(db), 60 * 60_000);
purgeTimer.unref();

const bootstrapToken = bootstrapAdminInvitation(db, config.initialAdminEmail);
if (bootstrapToken) {
  app.log.warn(
    `No users yet. Create the first admin account for ${config.initialAdminEmail} at: ${config.publicUrl}/invite/${bootstrapToken}`,
  );
} else if ((db.prepare("SELECT COUNT(*) FROM users").pluck().get() as number) === 0) {
  app.log.warn("No users yet. Set INITIAL_ADMIN_EMAIL and restart to get a sign-up link for the first admin.");
}

const stopBackups = config.backupDir ? scheduleBackups(db, config.backupDir, config.backupKeep, app.log) : () => {};
// SLA at-risk/breach checks every 15 minutes (spec §2.6); stopped when the server closes.
attachSlaJob(app, db);

async function shutdown(signal: string) {
  app.log.info(`${signal} received, shutting down`);
  stopBackups();
  await app.close();
  db.close();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

await app.listen({ host: config.host, port: config.port });
