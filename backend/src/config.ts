import { dirname, join } from "node:path";

export interface Config {
  isProduction: boolean;
  host: string;
  port: number;
  /** Public origin, e.g. https://powerscape.example.com — used for links and the Origin check. */
  publicUrl: string;
  databasePath: string;
  /** Built frontend to serve; null in development, where Vite serves it. */
  staticDir: string | null;
  sessionSecret: string;
  initialAdminEmail: string | null;
  bcryptCost: number;
  /** Directory for scheduled backups; null disables them. */
  backupDir: string | null;
  backupKeep: number;
  /** IANA time zone that decides what "today" is for due status (default UTC). */
  workspaceTimezone: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const isProduction = env.NODE_ENV === "production";
  const databasePath = env.DATABASE_PATH ?? (isProduction ? "/data/powerscape.db" : "./data/powerscape.db");
  const sessionSecret = env.SESSION_SECRET ?? "";
  if (isProduction && sessionSecret.length < 32) {
    throw new Error("SESSION_SECRET must be set to at least 32 characters in production");
  }
  // In development PORT belongs to the Vite dev server (which proxies /api), so the API uses API_PORT.
  const port = Number(env.API_PORT ?? (isProduction ? env.PORT : undefined) ?? 8080);
  return {
    isProduction,
    host: env.HOST ?? "0.0.0.0",
    port,
    publicUrl: (env.PUBLIC_URL ?? (isProduction ? `http://localhost:${port}` : "http://localhost:5173")).replace(/\/$/, ""),
    databasePath,
    staticDir: env.STATIC_DIR ?? null,
    sessionSecret: sessionSecret || "development-only-secret-change-me-please",
    initialAdminEmail: env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase() || null,
    bcryptCost: Number(env.BCRYPT_COST ?? 12),
    backupDir: env.BACKUP_DIR ?? (isProduction ? join(dirname(databasePath), "backups") : null),
    backupKeep: Number(env.BACKUP_KEEP ?? 7),
    workspaceTimezone: env.WORKSPACE_TIMEZONE?.trim() || "UTC",
  };
}
