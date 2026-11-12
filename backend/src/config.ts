import type { AppEnv } from "@powerscape/shared";

export interface SmtpSettings {
  host: string;
  port: number;
  user: string | null;
  password: string | null;
  /** True for an implicit-TLS connection (port 465); false uses STARTTLS when the server offers it. */
  secure: boolean;
}

/** One parsed SMTP configuration: the server to relay through and the address mail is sent from. */
export interface MailSettings {
  smtp: SmtpSettings;
  from: string;
}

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
 * Reads the mail settings (§Phase 6.10). Mail is optional: with both `SMTP_HOST` and `MAIL_FROM`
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
  if (password && !user) throw new Error("SMTP_USER must be set when SMTP_PASSWORD is set");

  const secure = isTruthyFlag(env.SMTP_SECURE);
  const port = env.SMTP_PORT?.trim() ? Number(env.SMTP_PORT) : secure ? 465 : 587;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("SMTP_PORT must be a whole number between 1 and 65535");
  }
  if (!from.includes("@")) throw new Error("MAIL_FROM must be an email address (e.g. Powerscape <powerscape@example.com>)");
  return { smtp: { host, port, user, password, secure }, from };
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
  };
}
