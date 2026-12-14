import { existsSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { ZodError } from "zod";
import { MAX_IMAGE_BYTES, type ApiErrorDTO, type AppConfigDTO } from "@powerscape/shared";
import { registerCompression } from "./compression.js";
import type { Config } from "./config.js";
import type { Sql } from "./db/postgres.js";
import { HttpError } from "./errors.js";
import { registerAuth } from "./middleware/auth.js";
import { mcpRoutes } from "./mcp/server.js";
import { authRoutes } from "./routes/auth.js";
import { activityRoutes } from "./routes/activity.js";
import { archiveRoutes } from "./routes/archive.js";
import { commentRoutes } from "./routes/comments.js";
import { backlogRoutes } from "./routes/backlog.js";
import { teamBoardRoutes } from "./routes/teamBoard.js";
import { backupRoutes } from "./routes/backups.js";
import { backgroundRoutes } from "./routes/backgrounds.js";
import { brandingRoutes } from "./routes/branding.js";
import { imageRoutes } from "./routes/images.js";
import { mailRoutes } from "./routes/mail.js";
import { notificationRoutes } from "./routes/notifications.js";
import { notificationStreamRoutes } from "./services/notificationStream.js";
import { dashboardRoutes } from "./routes/dashboard.js";
import { overviewRoutes } from "./routes/overview.js";
import { personalBoardRoutes } from "./routes/personalBoard.js";
import { phaseRoutes } from "./routes/phases.js";
import { projectRoutes } from "./routes/projects.js";
import { subscriberRoutes } from "./routes/subscribers.js";
import { tagRoutes } from "./routes/tags.js";
import { teamRoutes } from "./routes/team.js";
import { workspaceRoutes } from "./routes/workspace.js";
import { viewFilterRoutes } from "./routes/viewFilters.js";
import { workspaceManagementRoutes } from "./routes/workspaces.js";
import { createBackupService, type BackupService } from "./services/backupService.js";
import { getBranding, getMailBranding } from "./services/brandingService.js";
import { createMailService, setMailBranding, type MailService } from "./services/mailService.js";
import { notificationMailSettled, setNotificationMailer } from "./services/notificationService.js";
import { ResetMailThrottle } from "./services/resetThrottle.js";
import { setFallbackTimezone } from "./services/workspaceTime.js";

declare module "fastify" {
  interface FastifyInstance {
    stopOnClose: (() => void | Promise<void>)[];
  }
}

/** SQLSTATEs for input Postgres rejects: invalid text representation, out of range, invalid datetime. */
const INVALID_INPUT = new Set(["22P02", "22003", "22007", "22008"]);

export async function buildApp(
  config: Config,
  db: Sql,
  logger: FastifyServerOptions["logger"] = false,
  /** A `mail` override is how tests and development swap in the recording transport. */
  deps: { mail?: MailService; backups?: BackupService } = {},
): Promise<FastifyInstance> {
  setFallbackTimezone(config.workspaceTimezone);
  const app = Fastify({ logger, trustProxy: process.env.TRUST_PROXY === "1" });
  const mail = deps.mail ?? createMailService(config);
  const backups =
    deps.backups ??
    createBackupService(config, {
      log: { info: (m) => app.log.info(m), warn: (m) => app.log.warn(m), error: (d, m) => app.log.error(d, m) },
    });
  // Shared between the user-facing reset request and the admin's "Send password reset", so one
  // address is mailed at most once per window whoever asks.
  const resetThrottle = new ResetMailThrottle();

  // Background jobs register their stop functions here (hooks can't be added once the app is
  // ready); they run when the server closes, before the caller closes the database.
  app.decorate("stopOnClose", [] as (() => void | Promise<void>)[]);
  app.addHook("onClose", async () => {
    for (const stop of app.stopOnClose) await stop();
  });

  // Notification emails go out through this app's mail service, linking to PUBLIC_URL.
  // A failed send is logged and not retried; the in-app notification is already committed.
  const removeMailer = setNotificationMailer({
    mail,
    publicUrl: config.publicUrl,
    onFailure: (details) => app.log.warn(details, "Notification email was not sent"),
  });
  // Emails name the app and show its logo as its branding does, read at each send.
  const removeMailBranding = setMailBranding(() => getMailBranding(db, config.storageDir));
  app.addHook("onClose", async () => removeMailBranding());
  // After the stopOnClose jobs (the reminder job may still be raising some), finish the sends under way.
  app.addHook("onClose", async () => {
    await notificationMailSettled();
    removeMailer();
  });

  await app.register(cookie, { secret: config.sessionSecret });
  await app.register(rateLimit, { global: false });
  registerCompression(app);

  // Image uploads send the raw file bytes; a little over the limit so oversized files reach the
  // service's own size check and get a readable error.
  app.addContentTypeParser(
    "application/octet-stream",
    { parseAs: "buffer", bodyLimit: MAX_IMAGE_BYTES + 1024 * 1024 },
    (_req, body, done) => done(null, body),
  );

  app.setErrorHandler((err, req, reply) => {
    let status = 500;
    let body: ApiErrorDTO = { error: "Something went wrong" };
    if (err instanceof ZodError) {
      status = 400;
      body = { error: err.issues[0]?.message ?? "Invalid request", details: err.issues };
    } else if (err instanceof HttpError) {
      status = err.statusCode;
      body = { error: err.message, details: err.details, ...(err.code ? { code: err.code } : {}) };
    } else if (INVALID_INPUT.has((err as { code?: string }).code ?? "")) {
      // A value Postgres can't take (an id out of range, a malformed date): the request is at fault.
      status = 400;
      body = { error: "Invalid request" };
    } else if (typeof (err as { statusCode?: unknown }).statusCode === "number") {
      status = (err as { statusCode: number }).statusCode;
      body = { error: status >= 500 ? "Something went wrong" : (err as Error).message };
    }
    if (status >= 500) req.log.error({ err }, "request failed");
    reply.code(status).send(body);
  });

  registerAuth(app, { config, db });

  app.get("/api/health", async () => {
    await db`SELECT 1`;
    return { status: "ok" };
  });

  // Public: the frontend reads the environment before (and without) signing in, and shows it in
  // the header while the instance isn't production. `mailEnabled` says whether links are emailed
  // or copied by hand, which decides if "Forgot password?" exists at all. `branding` is the custom
  // name and logos, which the sign-in pages show too.
  app.get("/api/config", async () => ({ env: config.appEnv, mailEnabled: mail.enabled, branding: await getBranding(db) }) satisfies AppConfigDTO);

  authRoutes(app, { config, db, mail, resetThrottle });
  imageRoutes(app, { config, db });
  brandingRoutes(app, { config, db });
  backgroundRoutes(app, { config, db, mail });
  teamRoutes(app, { config, db, mail, resetThrottle });
  mailRoutes(app, { mail });
  projectRoutes(app, { db });
  phaseRoutes(app, { db });
  subscriberRoutes(app, { db });
  notificationStreamRoutes(app, { db });
  notificationRoutes(app, { db });
  tagRoutes(app, { db });
  workspaceRoutes(app, { db });
  workspaceManagementRoutes(app, { db });
  backupRoutes(app, { backups });
  personalBoardRoutes(app, { db });
  archiveRoutes(app, { db });
  backlogRoutes(app, { db });
  teamBoardRoutes(app, { db });
  overviewRoutes(app, { db });
  dashboardRoutes(app, { db });
  activityRoutes(app, { db });
  commentRoutes(app, { db });
  viewFilterRoutes(app, { db });
  // The MCP server: POST /mcp, signed in with a personal API key.
  await mcpRoutes(app, { config, db });

  const staticDir = config.staticDir ? resolve(config.staticDir) : null;
  if (staticDir && existsSync(join(staticDir, "index.html"))) {
    await app.register(fastifyStatic, {
      root: staticDir,
      wildcard: false,
      // The build writes .br and .gz copies next to each text asset (frontend/scripts/compress.mjs).
      preCompressed: true,
      // Vite names every file under assets/ after a hash of its content, so a browser may keep
      // it for good; index.html (which names the current ones) is checked on every load.
      cacheControl: false,
      setHeaders: (reply, path) => {
        reply.header("cache-control", path.includes(`${sep}assets${sep}`) ? "public, max-age=31536000, immutable" : "no-cache");
      },
    });
    // Client-side routes fall back to the SPA; unknown API paths stay JSON 404s.
    app.setNotFoundHandler((req, reply) => {
      if (req.method === "GET" && !req.url.startsWith("/api/")) return reply.sendFile("index.html");
      return reply.code(404).send({ error: "Not found" } satisfies ApiErrorDTO);
    });
  } else {
    app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: "Not found" } satisfies ApiErrorDTO));
  }

  return app;
}
