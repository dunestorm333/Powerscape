import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { MIGRATION_HOOKS } from "./migrationHooks.js";

export type DB = Database.Database;

const MIGRATIONS_DIR = fileURLToPath(new URL("./migrations/", import.meta.url));

export function openDatabase(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.pragma("synchronous = NORMAL");
  migrate(db);
  return db;
}

/**
 * Applies numbered `NNN_name.sql` migrations that haven't run yet, each in its own transaction
 * (plus its hook, if any). `upTo` (a file name or prefix like "014") stops after that migration;
 * tests use it to build an older schema.
 */
export function migrate(db: DB, options: { upTo?: string } = {}): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  ) STRICT`);
  const applied = new Set(
    db
      .prepare("SELECT name FROM schema_migrations")
      .pluck()
      .all() as string[],
  );
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort();
  for (const file of files) {
    if (applied.has(file)) {
      if (options.upTo !== undefined && file.startsWith(options.upTo)) break;
      continue;
    }
    const sql = readFileSync(MIGRATIONS_DIR + file, "utf8");
    db.transaction(() => {
      db.exec(sql);
      MIGRATION_HOOKS[file]?.(db);
      db.prepare("INSERT INTO schema_migrations (name) VALUES (?)").run(file);
    })();
    if (options.upTo !== undefined && file.startsWith(options.upTo)) break;
  }
}

export function nowISO(): string {
  return new Date().toISOString();
}
