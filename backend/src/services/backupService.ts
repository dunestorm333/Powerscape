import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { FastifyBaseLogger } from "fastify";
import type { DB } from "../db/sqlite.js";

const DAY_MS = 86_400_000;

/** Takes an online backup with SQLite's backup API and keeps the newest `keep` files. */
export async function backupNow(db: DB, dir: string, keep: number): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `powerscape-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
  await db.backup(file);
  const backups = readdirSync(dir)
    .filter((f) => /^powerscape-.+\.db$/.test(f))
    .sort();
  for (const old of backups.slice(0, Math.max(0, backups.length - keep))) rmSync(join(dir, old));
  return file;
}

/** Backs up shortly after startup and then daily. Returns a function that stops the schedule. */
export function scheduleBackups(db: DB, dir: string, keep: number, log: FastifyBaseLogger): () => void {
  const run = () =>
    backupNow(db, dir, keep).then(
      (file) => log.info({ file }, "database backup written"),
      (err: unknown) => log.error({ err }, "database backup failed"),
    );
  const first = setTimeout(run, 60_000);
  const daily = setInterval(run, DAY_MS);
  first.unref();
  daily.unref();
  return () => {
    clearTimeout(first);
    clearInterval(daily);
  };
}
