import { buildApp } from "./app.js";
import { loadConfig, type Config } from "./config.js";
import { openDatabase, redact, SESSION_PURGE_LOCK, withJobLock, type Sql } from "./db/postgres.js";
import { bootstrapAdminInvitation, countUsers, purgeExpiredSessions } from "./services/authService.js";
import { attachReminderJob } from "./services/reminderJob.js";

// Refuse to start, with a readable message, when the configuration or the database isn't usable.
let config: Config;
let db: Sql;
try {
  config = loadConfig();
} catch (err) {
  console.error(`Powerscape can't start: ${(err as Error).message}`);
  process.exit(1);
}
try {
  db = await openDatabase(config.databaseUrl, { max: config.databasePoolSize });
} catch (err) {
  console.error(`Powerscape can't start: ${(err as Error).message}`);
  console.error(`Check DATABASE_URL (${redact(config.databaseUrl)}) and that Postgres is running and accepts connections.`);
  process.exit(1);
}
const app = await buildApp(config, db, {
  level: process.env.LOG_LEVEL ?? "info",
});

// Say up front whether links will be emailed or handed out to copy (Phase 6.10). Host and sender
// are configuration, not secrets; the links themselves are never logged.
if (config.mail) {
  app.log.info(`Mail enabled: sending via ${config.mail.smtp.host}:${config.mail.smtp.port} from ${config.mail.from}`);
} else {
  app.log.info("Mail disabled (set SMTP_HOST and MAIL_FROM to enable): invitations and resets copy links");
}

// One replica at a time purges expired sessions.
const purge = () =>
  withJobLock(db, SESSION_PURGE_LOCK, (tx) => purgeExpiredSessions(tx)).catch((err: unknown) =>
    app.log.error({ err }, "Session purge failed"),
  );
await purge();
const purgeTimer = setInterval(() => void purge(), 60 * 60_000);
purgeTimer.unref();
app.stopOnClose.push(() => clearInterval(purgeTimer));

const bootstrapToken = await bootstrapAdminInvitation(db, config.initialAdminEmail);
if (bootstrapToken) {
  app.log.warn(
    `No users yet. Create the first admin account for ${config.initialAdminEmail} at: ${config.publicUrl}/invite/${bootstrapToken}`,
  );
} else if ((await countUsers(db)) === 0) {
  app.log.warn("No users yet. Set INITIAL_ADMIN_EMAIL and restart to get a sign-up link for the first admin.");
}

// Task reminders (Phase 4.5); stopped when the server closes.
attachReminderJob(app, db);

async function shutdown(signal: string) {
  app.log.info(`${signal} received, shutting down`);
  await app.close();
  await db.end({ timeout: 5 });
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

await app.listen({ host: config.host, port: config.port });
