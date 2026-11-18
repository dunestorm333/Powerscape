import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { BackupEntryDTO, BackupFileDTO, BackupRunResultDTO, BackupStatusDTO } from "@powerscape/shared";
import type { Config } from "../config.js";
import { BACKUP_JOB_LOCK, connect } from "../db/postgres.js";
import { conflict } from "../errors.js";
import { nextCronRun, parseCron } from "./cron.js";
import { ZipWriter } from "./zipWriter.js";

/**
 * Backups: each run writes a zipped custom-format `pg_dump` and a separately zipped copy of the
 * uploaded attachments to BACKUP_DIR, both named with the run's UTC timestamp, then keeps only
 * the newest BACKUP_KEEP_N_VERSIONS runs. Files are written under a temporary name and renamed
 * when complete, so a crashed or failed run never leaves something that looks like a backup.
 * With several replicas one instance runs each backup: it holds a Postgres advisory lock on a
 * connection of its own for the length of the run (the replicas share the backup volume).
 */

export const DUMP_ENTRY = "powerscape.dump";
const NAME_PATTERN = /^powerscape-(db|attachments)-(\d{8}T\d{6}Z)\.zip$/;
const PARTIAL_PATTERN = /^powerscape-(db|attachments)-\d{8}T\d{6}Z\.zip\.partial$/;
/** The last run's result, kept on the volume so every replica reports the same one. */
const STATUS_FILE = ".last-run.json";

export interface BackupDeps {
  /** The pg_dump executable (default "pg_dump"). */
  dumpCommand?: string;
  now?: () => Date;
  /** Reports a run's outcome (the server log). */
  log?: { info: (message: string) => void; warn: (message: string) => void; error: (details: object, message: string) => void };
}

export interface BackupService {
  /**
   * Starts a run unless one is already going (here or on another instance, which holds the lock).
   * Resolves once the run has started, with the promise of its result; null when it was skipped.
   */
  start(trigger: BackupRunResultDTO["trigger"]): Promise<{ done: Promise<BackupRunResultDTO> } | null>;
  /** Starts a run and waits for it; null when it was skipped. */
  run(trigger: BackupRunResultDTO["trigger"]): Promise<BackupRunResultDTO | null>;
  /** The Settings section's data. */
  status(): Promise<BackupStatusDTO>;
  /** "Back up now": refused while a run is going or when the volume can't be written. */
  startManual(): Promise<BackupStatusDTO>;
  /** Resolves when no run started by this instance is under way. */
  idle(): Promise<void>;
}

/** 20261118T020000Z for 2026-11-18T02:00:00Z. */
export function backupTimestamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

function parseTimestamp(stamp: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(stamp)!;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z`;
}

/** The backup files in `dir`, grouped into runs, newest first. Other files are not looked at. */
export async function listBackups(dir: string): Promise<BackupEntryDTO[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const runs = new Map<string, BackupFileDTO[]>();
  for (const name of names) {
    const match = NAME_PATTERN.exec(name);
    if (!match) continue;
    const info = await stat(join(dir, name)).catch(() => null);
    if (!info?.isFile()) continue;
    const files = runs.get(match[2]!) ?? [];
    files.push({ name, kind: match[1] === "db" ? "database" : "attachments", sizeBytes: info.size });
    runs.set(match[2]!, files);
  }
  return [...runs.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([stamp, files]) => ({ createdAt: parseTimestamp(stamp), files: files.sort((a, b) => a.name.localeCompare(b.name)) }));
}

/** Deletes the runs beyond the newest `keep`, each run's files together. Only backup-named files are touched. */
export async function pruneBackups(dir: string, keep: number): Promise<number> {
  const runs = await listBackups(dir);
  let removed = 0;
  for (const run of runs.slice(keep)) {
    for (const file of run.files) {
      await rm(join(dir, file.name), { force: true });
      removed++;
    }
  }
  return removed;
}

async function* walk(root: string, dir = root): AsyncGenerator<{ path: string; name: string }> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(root, path);
    else if (entry.isFile()) yield { path, name: relative(root, path).split(sep).join("/") };
  }
}

/** Zips every file under `storageDir` (paths kept). An empty or missing folder still gives an archive. */
async function writeAttachmentsZip(storageDir: string, target: string): Promise<void> {
  const zip = ZipWriter.create(target);
  try {
    for await (const file of walk(storageDir)) {
      const info = await stat(file.path).catch(() => null);
      if (info) await zip.addFile(file.name, file.path, info.mtime);
    }
    await zip.finish();
  } catch (err) {
    await zip.close().catch(() => {});
    throw err;
  }
}

/** Runs pg_dump (custom format) against `databaseUrl` and zips its output as powerscape.dump. */
async function writeDatabaseZip(command: string, databaseUrl: string, target: string, now: Date): Promise<void> {
  const url = new URL(databaseUrl);
  const env: NodeJS.ProcessEnv = { ...process.env };
  // The password travels in the environment, not on the command line where `ps` would show it.
  if (url.password) {
    env.PGPASSWORD = decodeURIComponent(url.password);
    url.password = "";
  }
  const child = spawn(command, ["--format=custom", `--dbname=${url.toString()}`], { env, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-2000);
  });
  const exit = new Promise<void>((resolve, reject) => {
    child.on("error", (err) => reject(new Error(`Could not run ${command}: ${err.message}`)));
    child.on("close", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} failed (${signal ?? `exit code ${code}`}): ${stderr.trim() || "no output"}`));
    });
  });
  exit.catch(() => {});
  const zip = ZipWriter.create(target);
  try {
    await zip.addStream(DUMP_ENTRY, child.stdout, now);
    await exit;
    await zip.finish();
  } catch (err) {
    child.kill();
    await zip.close().catch(() => {});
    // The process's own failure is the useful message, not the broken pipe it caused.
    throw await exit.then(() => err, (processError: unknown) => processError);
  }
}

async function isWritable(dir: string): Promise<boolean> {
  try {
    await mkdir(dir, { recursive: true });
    await access(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

async function readLastRun(dir: string): Promise<BackupRunResultDTO | null> {
  try {
    return JSON.parse(await readFile(join(dir, STATUS_FILE), "utf8")) as BackupRunResultDTO;
  } catch {
    return null;
  }
}

async function writeLastRun(dir: string, result: BackupRunResultDTO): Promise<void> {
  const target = join(dir, STATUS_FILE);
  await writeFile(`${target}.tmp`, JSON.stringify(result));
  await rename(`${target}.tmp`, target);
}

function failedResult(now: () => Date, trigger: BackupRunResultDTO["trigger"], err: unknown): BackupRunResultDTO {
  const at = now().toISOString();
  return { startedAt: at, finishedAt: at, durationMs: 0, ok: false, error: err instanceof Error ? err.message : String(err), trigger };
}

export function createBackupService(config: Config, deps: BackupDeps = {}): BackupService {
  const settings = config.backups;
  const now = deps.now ?? (() => new Date());
  const log = deps.log;
  const dumpCommand = deps.dumpCommand ?? "pg_dump";
  let running: Promise<BackupRunResultDTO> | null = null;

  /** The advisory lock on its own connection, so a long run never holds a pooled one. */
  async function acquireLock(): Promise<(() => Promise<void>) | null> {
    const sql = connect(config.databaseUrl, { max: 1 });
    try {
      const [row] = await sql<{ locked: boolean }[]>`SELECT pg_try_advisory_lock(${BACKUP_JOB_LOCK}) AS locked`;
      if (!row!.locked) {
        await sql.end({ timeout: 1 });
        return null;
      }
    } catch (err) {
      await sql.end({ timeout: 1 }).catch(() => {});
      throw err;
    }
    return async () => {
      // Ending the connection releases the lock whether or not the unlock call gets through.
      await sql`SELECT pg_advisory_unlock(${BACKUP_JOB_LOCK})`.catch(() => {});
      await sql.end({ timeout: 5 }).catch(() => {});
    };
  }

  async function perform(trigger: BackupRunResultDTO["trigger"]): Promise<BackupRunResultDTO> {
    const started = now();
    const stamp = backupTimestamp(started);
    const dir = settings.dir;
    const dbFile = join(dir, `powerscape-db-${stamp}.zip`);
    const attachmentsFile = join(dir, `powerscape-attachments-${stamp}.zip`);
    const partials = [`${dbFile}.partial`, `${attachmentsFile}.partial`];
    const published: string[] = [];
    let error: string | null = null;
    try {
      await mkdir(dir, { recursive: true });
      // Leftovers of a run that crashed; the lock means none is going now.
      for (const name of await readdir(dir)) if (PARTIAL_PATTERN.test(name)) await rm(join(dir, name), { force: true });
      await writeDatabaseZip(dumpCommand, config.databaseUrl, partials[0]!, started);
      await writeAttachmentsZip(config.storageDir, partials[1]!);
      await rename(partials[0]!, dbFile);
      published.push(dbFile);
      await rename(partials[1]!, attachmentsFile);
      published.push(attachmentsFile);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      // Only this run's own files go; every earlier backup stays.
      for (const file of [...partials, ...published]) await rm(file, { force: true }).catch(() => {});
    }
    if (error === null) {
      try {
        await pruneBackups(dir, settings.keep);
      } catch (err) {
        log?.warn(`Backup retention failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const finished = now();
    const result: BackupRunResultDTO = {
      startedAt: started.toISOString(),
      finishedAt: finished.toISOString(),
      durationMs: Math.max(0, finished.getTime() - started.getTime()),
      ok: error === null,
      error,
      trigger,
    };
    await writeLastRun(dir, result).catch(() => {});
    if (error === null) log?.info(`Backup ${stamp} written to ${dir}`);
    else log?.error({ err: error }, `Backup ${stamp} failed`);
    return result;
  }

  const service: BackupService = {
    async start(trigger) {
      if (running) {
        log?.warn("Backup skipped: another backup is still running");
        return null;
      }
      // Claim the slot before awaiting anything, so two calls in the same tick can't both start.
      let release!: (result: BackupRunResultDTO) => void;
      running = new Promise<BackupRunResultDTO>((resolve) => (release = resolve));
      let unlock: (() => Promise<void>) | null;
      try {
        unlock = await acquireLock();
      } catch (err) {
        running = null;
        release(failedResult(now, trigger, err));
        throw err;
      }
      if (!unlock) {
        running = null;
        release(failedResult(now, trigger, new Error("skipped")));
        log?.warn("Backup skipped: another instance is running one");
        return null;
      }
      const done = perform(trigger)
        .catch((err: unknown) => failedResult(now, trigger, err))
        .finally(async () => {
          await unlock();
          running = null;
        });
      void done.then(release);
      return { done };
    },

    async run(trigger) {
      const started = await service.start(trigger);
      return started ? started.done : null;
    },

    async status() {
      const dir = settings.dir;
      const next = settings.enabled ? nextCronRun(parseCron(settings.schedule), now()) : null;
      return {
        enabled: settings.enabled,
        schedule: settings.schedule,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        keep: settings.keep,
        directory: dir,
        writable: await isWritable(dir),
        nextRun: next?.toISOString() ?? null,
        running: running !== null,
        lastRun: await readLastRun(dir),
        backups: await listBackups(dir),
      };
    },

    async startManual() {
      if (!(await isWritable(settings.dir))) throw conflict(`The backup folder ${settings.dir} can't be written to`);
      const started = await service.start("manual");
      if (!started) throw conflict("A backup is already running");
      return service.status();
    },

    async idle() {
      while (running) await running;
    },
  };
  return service;
}

export interface BackupScheduleOptions {
  now?: () => Date;
  intervalMs?: number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  onError?: (err: unknown) => void;
}

/**
 * Runs `service` on the BACKUP_SCHEDULE while backups are enabled; does nothing otherwise.
 * Returns a function that stops it and waits for a run under way.
 */
export function startBackupSchedule(config: Config, service: BackupService, options: BackupScheduleOptions = {}): () => Promise<void> {
  if (!config.backups.enabled) return async () => {};
  const now = options.now ?? (() => new Date());
  const schedule = parseCron(config.backups.schedule);
  let next = nextCronRun(schedule, now());
  const set = options.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const clear = options.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>));
  let stopped = false;
  const tick = () => {
    if (stopped || !next || now().getTime() < next.getTime()) return;
    next = nextCronRun(schedule, now());
    void service.run("scheduled").catch((err: unknown) => options.onError?.(err));
  };
  const handle = set(tick, options.intervalMs ?? 15_000);
  (handle as { unref?: () => void } | null)?.unref?.();
  return async () => {
    stopped = true;
    clear(handle);
    await service.idle();
  };
}
