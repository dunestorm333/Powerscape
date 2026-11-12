import type { AppEnv } from "@powerscape/shared";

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
}

/** The database `npm run dev` uses: the one docker-compose.yml starts. */
export const DEVELOPMENT_DATABASE_URL = "postgres://powerscape:powerscape@localhost:5432/powerscape";

/** The environments APP_ENV accepts; anything else is a typo the server should refuse, not guess at. */
const APP_ENVS: readonly AppEnv[] = ["development", "staging", "production"];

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
  };
}
