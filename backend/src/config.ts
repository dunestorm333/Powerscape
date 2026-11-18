import type { AppEnv } from "@powerscape/shared";
import { parseCron } from "./services/cron.js";

/** How the app signs in to the SMTP server (SMTP_AUTH). */
export type SmtpAuthMethod = "password" | "oauth2";

/**
 * OAuth 2.0 sign-in for the SMTP server (SMTP_AUTH=oauth2): the app fetches an access
 * token from `tokenUrl` and signs in with SMTP XOAUTH2. With a refresh token the grant is
 * `refresh_token` (Gmail, delegated Microsoft 365); without one it is `client_credentials`
 * (app-only Microsoft 365). None of these values is ever logged or sent to the browser.
 */
export interface SmtpOAuthSettings {
  clientId: string;
  clientSecret: string;
  tokenUrl: string;
  scope: string;
  refreshToken: string | null;
}

export interface SmtpSettings {
  host: string;
  port: number;
  user: string | null;
  password: string | null;
  /** True for an implicit-TLS connection (port 465); false uses STARTTLS when the server offers it. */
  secure: boolean;
  /** SMTP_AUTH: "password" (the default) or "oauth2". */
  auth: SmtpAuthMethod;
  /** The OAuth settings when auth is "oauth2"; null in password mode. */
  oauth: SmtpOAuthSettings | null;
}

/** One parsed SMTP configuration: the server to relay through and the address mail is sent from. */
export interface MailSettings {
  smtp: SmtpSettings;
  from: string;
}

/** Scheduled and on-demand backups (BACKUPS_ENABLED and the BACKUP_* settings). */
export interface BackupSettings {
  /** BACKUPS_ENABLED: whether the schedule runs. "Back up now" works either way. */
  enabled: boolean;
  /** BACKUP_KEEP_N_VERSIONS: how many runs (a database zip plus an attachments zip each) are kept. */
  keep: number;
  /** BACKUP_SCHEDULE: a five-field cron expression in the container's time zone. */
  schedule: string;
  /** BACKUP_DIR: where the zips are written. */
  dir: string;
}

export const DEFAULT_BACKUP_SCHEDULE = "0 2 * * *";

export interface Config {
  isProduction: boolean;
  /** Which environment this instance runs as (APP_ENV); shown in the UI when it isn't production. */
  appEnv: AppEnv;
  host: string;
  port: number;
  /** Public origin, e.g. https://powerscape.example.com — used for links and the Origin check. */
  publicUrl: string;
  /** Postgres connection string (DATABASE_URL). */
  databaseUrl: string;
  /** Connections in the pool (DATABASE_POOL_SIZE). */
  databasePoolSize: number;
  /** Built frontend to serve; null in development, where Vite serves it. */
  staticDir: string | null;
  sessionSecret: string;
  initialAdminEmail: string | null;
  bcryptCost: number;
  /** IANA time zone that decides what "today" is for due status (default UTC). */
  workspaceTimezone: string;
  /** Directory that holds the images uploaded into descriptions (STORAGE_DIR). */
  storageDir: string;
  /** Outbound mail; null when SMTP_HOST and MAIL_FROM are both unset, which keeps mail off. */
  mail: MailSettings | null;
  backups: BackupSettings;
}

/** The database `npm run dev` uses: the one docker-compose.yml starts. */
export const DEVELOPMENT_DATABASE_URL = "postgres://powerscape:powerscape@localhost:5432/powerscape";

/** The environments APP_ENV accepts; anything else is a typo the server should refuse, not guess at. */
const APP_ENVS: readonly AppEnv[] = ["development", "staging", "production"];

/** A truthy flag value: "1", "true", "yes", "on" (case-insensitive). */
function isTruthyFlag(value: string | undefined): boolean {
  return ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());
}

/**
 * Reads the mail settings. Mail is optional: with both `SMTP_HOST` and `MAIL_FROM`
 * unset it returns null, and the app behaves as it does today (the admin copies the link). Setting
 * only one of the two is a half-configured mail server — the app refuses to start with a message
 * naming what is missing, rather than silently not sending, or sending from an address nobody chose.
 */
export function loadMailSettings(env: NodeJS.ProcessEnv): MailSettings | null {
  const host = env.SMTP_HOST?.trim();
  const from = env.MAIL_FROM?.trim();
  if (!host && !from) return null;
  if (!host) throw new Error("SMTP_HOST must be set when MAIL_FROM is set (the SMTP server to relay through)");
  if (!from) throw new Error("MAIL_FROM must be set when SMTP_HOST is set (the address invitations and resets are sent from)");

  const user = env.SMTP_USER?.trim() || null;
  const password = env.SMTP_PASSWORD?.trim() || null;

  const auth = (env.SMTP_AUTH?.trim().toLowerCase() || "password") as SmtpAuthMethod;
  if (auth !== "password" && auth !== "oauth2") {
    throw new Error(`SMTP_AUTH must be "password" or "oauth2" (got "${env.SMTP_AUTH}")`);
  }

  const oauth = auth === "oauth2" ? loadSmtpOAuthSettings(env, user, password) : null;
  if (auth === "password") {
    if (password && !user) throw new Error("SMTP_USER must be set when SMTP_PASSWORD is set");
    // OAuth settings without SMTP_AUTH=oauth2 would be silently ignored — refuse them instead.
    const stray = OAUTH_VARS.find((name) => env[name]?.trim());
    if (stray) throw new Error(`${stray} needs SMTP_AUTH=oauth2 (the mail sign-in method)`);
  }

  const secure = isTruthyFlag(env.SMTP_SECURE);
  const port = env.SMTP_PORT?.trim() ? Number(env.SMTP_PORT) : secure ? 465 : 587;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("SMTP_PORT must be a whole number between 1 and 65535");
  }
  if (!from.includes("@")) throw new Error("MAIL_FROM must be an email address (e.g. Powerscape <powerscape@example.com>)");
  return { smtp: { host, port, user, password, secure, auth, oauth }, from };
}

/** The OAuth variables, in the order a missing one is reported. */
const OAUTH_VARS = ["SMTP_OAUTH_CLIENT_ID", "SMTP_OAUTH_CLIENT_SECRET", "SMTP_OAUTH_TOKEN_URL", "SMTP_OAUTH_SCOPE", "SMTP_OAUTH_REFRESH_TOKEN"] as const;

/**
 * The OAuth half of the mail settings. The mailbox (SMTP_USER) and the four grant
 * settings are required; the refresh token is optional and picks the grant. A password beside
 * OAuth is a contradiction, not a fallback. Nothing here contacts the provider: a provider
 * outage must never stop the app at startup.
 */
function loadSmtpOAuthSettings(env: NodeJS.ProcessEnv, user: string | null, password: string | null): SmtpOAuthSettings {
  if (!user) throw new Error("SMTP_USER must be set with SMTP_AUTH=oauth2 (the mailbox the app sends as)");
  if (password) throw new Error("SMTP_PASSWORD must be unset with SMTP_AUTH=oauth2 (sign-in uses OAuth, not a password)");
  for (const name of OAUTH_VARS.slice(0, 4)) {
    if (!env[name]?.trim()) throw new Error(`${name} must be set with SMTP_AUTH=oauth2`);
  }
  const tokenUrl = env.SMTP_OAUTH_TOKEN_URL!.trim();
  let parsed: URL;
  try {
    parsed = new URL(tokenUrl);
  } catch {
    throw new Error("SMTP_OAUTH_TOKEN_URL must be a full URL (e.g. https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token)");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("SMTP_OAUTH_TOKEN_URL must be an http(s) URL");
  }
  return {
    clientId: env.SMTP_OAUTH_CLIENT_ID!.trim(),
    clientSecret: env.SMTP_OAUTH_CLIENT_SECRET!.trim(),
    tokenUrl,
    scope: env.SMTP_OAUTH_SCOPE!.trim(),
    refreshToken: env.SMTP_OAUTH_REFRESH_TOKEN?.trim() || null,
  };
}

/**
 * Reads the backup settings. With backups off the count and schedule are not checked, so a
 * deployment that never opted in can't be stopped by them; with backups on, an invalid one
 * refuses to start with a message saying why.
 */
export function loadBackupSettings(env: NodeJS.ProcessEnv): BackupSettings {
  const enabled = isTruthyFlag(env.BACKUPS_ENABLED);
  const schedule = env.BACKUP_SCHEDULE?.trim() || DEFAULT_BACKUP_SCHEDULE;
  const rawKeep = env.BACKUP_KEEP_N_VERSIONS?.trim();
  const keep = rawKeep ? Number(rawKeep) : 7;
  const dir = env.BACKUP_DIR?.trim() || "/app/backups";
  if (enabled) {
    if (!Number.isInteger(keep) || keep < 1) {
      throw new Error(`BACKUP_KEEP_N_VERSIONS must be a whole number of at least 1 (got "${rawKeep}")`);
    }
    try {
      parseCron(schedule);
    } catch (err) {
      throw new Error(`BACKUP_SCHEDULE is not a valid cron expression: ${(err as Error).message}`, { cause: err });
    }
  }
  return { enabled, keep: Number.isInteger(keep) && keep >= 1 ? keep : 7, schedule, dir };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const isProduction = env.NODE_ENV === "production";
  const appEnv = (env.APP_ENV?.trim().toLowerCase() || (isProduction ? "production" : "development")) as AppEnv;
  if (!APP_ENVS.includes(appEnv)) {
    throw new Error(`APP_ENV must be one of ${APP_ENVS.join(", ")} (got "${env.APP_ENV}")`);
  }
  const databaseUrl = env.DATABASE_URL?.trim() || (isProduction ? "" : DEVELOPMENT_DATABASE_URL);
  if (!databaseUrl) {
    throw new Error("DATABASE_URL must be set in production (e.g. postgres://user:password@host:5432/powerscape)");
  }
  const databasePoolSize = Number(env.DATABASE_POOL_SIZE ?? 10);
  if (!Number.isInteger(databasePoolSize) || databasePoolSize < 1) {
    throw new Error("DATABASE_POOL_SIZE must be a positive whole number");
  }
  const sessionSecret = env.SESSION_SECRET ?? "";
  if (isProduction && sessionSecret.length < 32) {
    throw new Error("SESSION_SECRET must be set to at least 32 characters in production");
  }
  // In development PORT belongs to the Vite dev server (which proxies /api), so the API uses API_PORT.
  const port = Number(env.API_PORT ?? (isProduction ? env.PORT : undefined) ?? 8080);
  return {
    isProduction,
    appEnv,
    host: env.HOST ?? "0.0.0.0",
    port,
    publicUrl: (env.PUBLIC_URL ?? (isProduction ? `http://localhost:${port}` : "http://localhost:5173")).replace(/\/$/, ""),
    databaseUrl,
    databasePoolSize,
    staticDir: env.STATIC_DIR ?? null,
    sessionSecret: sessionSecret || "development-only-secret-change-me-please",
    initialAdminEmail: env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase() || null,
    bcryptCost: Number(env.BCRYPT_COST ?? 12),
    workspaceTimezone: env.WORKSPACE_TIMEZONE?.trim() || "UTC",
    storageDir: env.STORAGE_DIR?.trim() || "data/images",
    mail: loadMailSettings(env),
    backups: loadBackupSettings(env),
  };
}
