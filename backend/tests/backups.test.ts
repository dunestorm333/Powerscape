import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import type { BackupStatusDTO } from "@powerscape/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { loadBackupSettings, loadConfig, type Config } from "../src/config.js";
import { createBackupService, startBackupSchedule, type BackupService } from "../src/services/backupService.js";
import { nextCronRun, parseCron } from "../src/services/cron.js";
import { createMailService, recordingTransport } from "../src/services/mailService.js";
import { testDatabase, realPostgres, freshDatabase } from "./db.js";
import { as, bootstrap, createUser, type TestContext } from "./helpers.js";

/** Reads a zip written by the app: its entry names and contents, checking each CRC. */
function readZip(path: string): Map<string, Buffer> {
  const data = readFileSync(path);
  const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = data.readUInt16LE(end + 10);
  let pos = data.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    const nameLength = data.readUInt16LE(pos + 28);
    const compressed = data.readUInt32LE(pos + 20);
    const local = data.readUInt32LE(pos + 42);
    const name = data.subarray(pos + 46, pos + 46 + nameLength).toString("utf8");
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    const content = inflateRawSync(data.subarray(start, start + compressed));
    expect(content.length).toBe(data.readUInt32LE(pos + 24));
    files.set(name, content);
    pos += 46 + nameLength;
  }
  return files;
}

const scripts = mkdtempSync(join(tmpdir(), "powerscape-fake-dump-"));
function script(name: string, body: string): string {
  const path = join(scripts, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}
const OK_DUMP = script("ok", "printf 'PGDMP fake custom dump'");
const FAILING_DUMP = script("fail", "printf 'partial'; echo 'connection refused' >&2; exit 1");
/** Waits for $BACKUP_GATE to exist, so a test decides when a run ends. */
const GATED_DUMP = script("gated", 'while [ ! -f "$BACKUP_GATE" ]; do sleep 0.02; done; printf done');

let backupDir: string;
let storageDir: string;
beforeEach(() => {
  backupDir = mkdtempSync(join(tmpdir(), "powerscape-backups-"));
  storageDir = mkdtempSync(join(tmpdir(), "powerscape-attachments-"));
});

function configWith(overrides: Partial<Config["backups"]> = {}, url?: string): Config {
  return {
    ...loadConfig({ NODE_ENV: "test" }),
    bcryptCost: 4,
    storageDir,
    ...(url ? { databaseUrl: url } : {}),
    backups: { enabled: true, keep: 7, schedule: "0 2 * * *", dir: backupDir, ...overrides },
  };
}

async function realConfig(overrides: Partial<Config["backups"]> = {}): Promise<Config> {
  return configWith(overrides, (await testDatabase()).url);
}

function files(): string[] {
  return readdirSync(backupDir).filter((n) => !n.startsWith(".")).sort();
}

describe("backup configuration", () => {
  it("defaults to off, 7 versions, 02:00 daily and /app/backups", () => {
    expect(loadBackupSettings({})).toEqual({ enabled: false, keep: 7, schedule: "0 2 * * *", dir: "/app/backups" });
    expect(loadConfig({ NODE_ENV: "test" }).backups.enabled).toBe(false);
  });

  it("reads every setting", () => {
    expect(
      loadBackupSettings({ BACKUPS_ENABLED: "true", BACKUP_KEEP_N_VERSIONS: "3", BACKUP_SCHEDULE: "*/15 * * * *", BACKUP_DIR: "/mnt/b" }),
    ).toEqual({ enabled: true, keep: 3, schedule: "*/15 * * * *", dir: "/mnt/b" });
  });

  it("refuses an invalid count or schedule while backups are on, saying why", () => {
    for (const keep of ["0", "-1", "two", "1.5"]) {
      expect(() => loadBackupSettings({ BACKUPS_ENABLED: "true", BACKUP_KEEP_N_VERSIONS: keep })).toThrow(/BACKUP_KEEP_N_VERSIONS/);
    }
    for (const schedule of ["nightly", "0 2 * *", "61 * * * *", "0 25 * * *", "* * * * * *", "5-1 * * * *"]) {
      expect(() => loadBackupSettings({ BACKUPS_ENABLED: "true", BACKUP_SCHEDULE: schedule })).toThrow(/BACKUP_SCHEDULE/);
    }
  });

  it("does not check the count or schedule while backups are off", () => {
    expect(() => loadBackupSettings({ BACKUP_KEEP_N_VERSIONS: "0", BACKUP_SCHEDULE: "nope" })).not.toThrow();
    expect(() => loadConfig({ NODE_ENV: "test", BACKUPS_ENABLED: "false", BACKUP_KEEP_N_VERSIONS: "x" })).not.toThrow();
    expect(() => loadConfig({ NODE_ENV: "test", BACKUPS_ENABLED: "true", BACKUP_SCHEDULE: "x" })).toThrow(/BACKUP_SCHEDULE/);
  });
});

describe("cron schedules", () => {
  it("finds the next run after a moment", () => {
    const daily = parseCron("0 2 * * *");
    const after = new Date(2026, 10, 18, 2, 0, 0);
    expect(nextCronRun(daily, new Date(2026, 10, 18, 1, 59))).toEqual(new Date(2026, 10, 18, 2, 0));
    expect(nextCronRun(daily, after)).toEqual(new Date(2026, 10, 19, 2, 0));
    expect(nextCronRun(parseCron("*/15 9-10 * * mon-fri"), new Date(2026, 10, 20, 10, 50))).toEqual(new Date(2026, 10, 23, 9, 0));
    expect(nextCronRun(parseCron("30 4 1 jan *"), new Date(2026, 10, 18))).toEqual(new Date(2027, 0, 1, 4, 30));
  });

  it("runs on either day field when both are restricted", () => {
    const either = parseCron("0 0 13 * 5");
    expect(nextCronRun(either, new Date(2026, 10, 18))).toEqual(new Date(2026, 10, 20));
    expect(nextCronRun(either, new Date(2026, 10, 27, 1))).toEqual(new Date(2026, 11, 4));
  });
});

describe("a backup run", () => {
  it("writes a database zip and an attachments zip with the same timestamp", async () => {
    mkdirSync(join(storageDir, "sub"), { recursive: true });
    writeFileSync(join(storageDir, "a.png"), "AAA");
    writeFileSync(join(storageDir, "sub", "b.png"), Buffer.alloc(100_000, 7));
    const now = new Date("2026-11-18T02:00:00.000Z");
    const service = createBackupService(await realConfig(), { dumpCommand: OK_DUMP, now: () => now });

    const result = await service.run("scheduled");
    expect(result).toMatchObject({ ok: true, error: null, trigger: "scheduled" });
    expect(files()).toEqual(["powerscape-attachments-20261118T020000Z.zip", "powerscape-db-20261118T020000Z.zip"]);

    const db = readZip(join(backupDir, "powerscape-db-20261118T020000Z.zip"));
    expect([...db.keys()]).toEqual(["powerscape.dump"]);
    expect(db.get("powerscape.dump")!.toString()).toBe("PGDMP fake custom dump");
    const attachments = readZip(join(backupDir, "powerscape-attachments-20261118T020000Z.zip"));
    expect([...attachments.keys()].sort()).toEqual(["a.png", "sub/b.png"]);
    expect(attachments.get("a.png")!.toString()).toBe("AAA");
    expect(attachments.get("sub/b.png")!.equals(Buffer.alloc(100_000, 7))).toBe(true);
    // Not a stray temporary left beside the finished files.
    expect(readdirSync(backupDir).some((n) => n.endsWith(".partial"))).toBe(false);
  });

  it.runIf(spawnSync("unzip", ["-v"]).status === 0)("writes archives that unzip accepts", async () => {
    writeFileSync(join(storageDir, "a.png"), "AAA");
    const service = createBackupService(await realConfig(), { dumpCommand: OK_DUMP, now: () => new Date("2026-11-18T02:00:00Z") });
    await service.run("manual");
    for (const name of files()) execFileSync("unzip", ["-tq", join(backupDir, name)]);
  });

  it("still makes an attachments archive when the folder is empty or missing", async () => {
    const service = createBackupService(await realConfig(), { dumpCommand: OK_DUMP, now: () => new Date("2026-11-18T02:00:00Z") });
    await service.run("manual");
    expect([...readZip(join(backupDir, "powerscape-attachments-20261118T020000Z.zip")).keys()]).toEqual([]);

    const missing = createBackupService({ ...(await realConfig()), storageDir: join(storageDir, "nope") }, { dumpCommand: OK_DUMP, now: () => new Date("2026-11-19T02:00:00Z") });
    await missing.run("manual");
    expect(files()).toContain("powerscape-attachments-20261119T020000Z.zip");
  });

  it("leaves no partial file and deletes no earlier backup when pg_dump fails", async () => {
    const config = await realConfig();
    await createBackupService(config, { dumpCommand: OK_DUMP, now: () => new Date("2026-11-17T02:00:00Z") }).run("scheduled");
    const before = files();
    const failing = createBackupService({ ...config, backups: { ...config.backups, keep: 1 } }, { dumpCommand: FAILING_DUMP, now: () => new Date("2026-11-18T02:00:00Z") });

    const result = await failing.run("scheduled");
    expect(result).toMatchObject({ ok: false, trigger: "scheduled" });
    expect(result!.error).toContain("connection refused");
    // Only the earlier pair is left, untouched, even with keep=1: a failed run prunes nothing.
    expect(files()).toEqual(before);
    expect(readdirSync(backupDir).filter((n) => n.includes("20261118"))).toEqual([]);
    const status = await failing.status();
    expect(status.lastRun).toMatchObject({ ok: false });
    expect(status.lastRun!.error).toContain("connection refused");
  });

  it("fails cleanly when pg_dump is missing", async () => {
    const service = createBackupService(await realConfig(), { dumpCommand: join(scripts, "does-not-exist") });
    const result = await service.run("manual");
    expect(result).toMatchObject({ ok: false });
    expect(result!.error).toMatch(/Could not run/);
    expect(files()).toEqual([]);
  });

  it("keeps the newest N pairs, deletes older pairs together and ignores other files", async () => {
    for (const stamp of ["20261110T020000Z", "20261111T020000Z", "20261112T020000Z", "20261113T020000Z"]) {
      writeFileSync(join(backupDir, `powerscape-db-${stamp}.zip`), "x");
      writeFileSync(join(backupDir, `powerscape-attachments-${stamp}.zip`), "x");
    }
    for (const other of ["notes.txt", "powerscape-db-latest.zip", "powerscape-db-20261110T020000Z.zip.bak", "other-db-20261101T020000Z.zip"]) {
      writeFileSync(join(backupDir, other), "keep me");
    }
    const config = await realConfig({ keep: 2 });
    const service = createBackupService(config, { dumpCommand: OK_DUMP, now: () => new Date("2026-11-14T02:00:00Z") });
    await service.run("scheduled");

    expect(files()).toEqual([
      "notes.txt",
      "other-db-20261101T020000Z.zip",
      "powerscape-attachments-20261113T020000Z.zip",
      "powerscape-attachments-20261114T020000Z.zip",
      "powerscape-db-20261110T020000Z.zip.bak",
      "powerscape-db-20261113T020000Z.zip",
      "powerscape-db-20261114T020000Z.zip",
      "powerscape-db-latest.zip",
    ]);
  });

  it("is skipped while another run is in progress", async () => {
    const gate = join(backupDir, "..", `gate-${Date.now()}`);
    process.env.BACKUP_GATE = gate;
    try {
      const service = createBackupService(await realConfig(), { dumpCommand: GATED_DUMP, now: () => new Date("2026-11-18T02:00:00Z") });
      const first = await service.start("scheduled");
      expect(first).not.toBeNull();
      expect((await service.status()).running).toBe(true);
      expect(await service.start("scheduled")).toBeNull();
      // Only the running one's temporary file exists; nothing looks like a finished backup.
      expect(files()).toEqual(["powerscape-db-20261118T020000Z.zip.partial"]);
      writeFileSync(gate, "");
      expect(await first!.done).toMatchObject({ ok: true });
      expect(files()).toHaveLength(2);
      expect((await service.status()).running).toBe(false);
    } finally {
      delete process.env.BACKUP_GATE;
    }
  });

  it.runIf(realPostgres)("two instances starting together run one backup", async () => {
    const gate = join(backupDir, "..", `gate-${Date.now()}`);
    process.env.BACKUP_GATE = gate;
    try {
      const config = await realConfig();
      const a = createBackupService(config, { dumpCommand: GATED_DUMP, now: () => new Date("2026-11-18T02:00:00Z") });
      const b = createBackupService(config, { dumpCommand: GATED_DUMP, now: () => new Date("2026-11-18T02:00:00Z") });
      const [first, second] = await Promise.all([a.start("scheduled"), b.start("scheduled")]);
      expect([first, second].filter(Boolean)).toHaveLength(1);
      writeFileSync(gate, "");
      await (first ?? second)!.done;
      expect(files()).toHaveLength(2);
    } finally {
      delete process.env.BACKUP_GATE;
    }
  });

  it.runIf(realPostgres && spawnSync("pg_dump", ["--version"]).status === 0 && spawnSync("pg_restore", ["--version"]).status === 0)(
    "writes a dump that pg_restore --list accepts",
    async () => {
      const url = (await testDatabase()).url;
      const service = createBackupService(configWith({}, url), { now: () => new Date("2026-11-18T02:00:00Z") });
      expect(await service.run("manual")).toMatchObject({ ok: true });
      const dump = readZip(join(backupDir, "powerscape-db-20261118T020000Z.zip")).get("powerscape.dump")!;
      const path = join(backupDir, "restore-check.dump");
      writeFileSync(path, dump);
      expect(execFileSync("pg_restore", ["--list", path]).toString()).toContain("schema_migrations");
    },
  );
});

describe("scheduled backups", () => {
  async function schedule(enabled: boolean) {
    const config = await realConfig({ enabled, schedule: "0 2 * * *" });
    let clock = new Date(2026, 10, 18, 1, 59, 30);
    let tick!: () => void;
    const service = createBackupService(config, { dumpCommand: OK_DUMP, now: () => clock });
    const stop = startBackupSchedule(config, service, {
      now: () => clock,
      setInterval: (fn) => ((tick = fn), 1),
      clearInterval: () => {},
    });
    return { service, stop, tick: () => tick?.(), at: (d: Date) => (clock = d) };
  }

  it("runs when the schedule says and not before", async () => {
    const s = await schedule(true);
    s.tick();
    await s.service.idle();
    expect(files()).toEqual([]);
    s.at(new Date(2026, 10, 18, 2, 0, 5));
    s.tick();
    await s.service.idle();
    expect(files()).toHaveLength(2);
    // The same slot doesn't run twice.
    s.at(new Date(2026, 10, 18, 2, 0, 20));
    s.tick();
    await s.service.idle();
    expect(files()).toHaveLength(2);
    await s.stop();
  });

  it("does nothing while backups are off", async () => {
    const s = await schedule(false);
    s.at(new Date(2026, 10, 18, 2, 0, 5));
    s.tick();
    await s.service.idle();
    expect(files()).toEqual([]);
    await s.stop();
  });
});

describe("Settings > Backups endpoints", () => {
  let ctx: TestContext;
  let member: string;
  let service: BackupService;

  async function start(overrides: Partial<Config["backups"]> = {}, dumpCommand = OK_DUMP) {
    const db = await freshDatabase();
    const config = { ...(await realConfig(overrides)), publicUrl: "http://localhost:8080" };
    service = createBackupService(config, { dumpCommand, now: () => new Date("2026-11-18T02:00:00Z") });
    const app = await buildApp(config, db, false, { mail: createMailService({ ...config, mail: null }, recordingTransport()), backups: service });
    ctx = await bootstrap({ app, mail: recordingTransport() }, db);
    member = (await createUser(ctx, "member@example.com")).cookie;
  }
  afterEach(async () => {
    await service?.idle();
    await ctx?.app.close();
  });

  it("lists the settings, the kept backups newest first and the last result", async () => {
    await start({ keep: 5, schedule: "30 3 * * *" });
    for (const stamp of ["20261101T020000Z", "20261102T020000Z"]) {
      writeFileSync(join(backupDir, `powerscape-db-${stamp}.zip`), "12345");
      writeFileSync(join(backupDir, `powerscape-attachments-${stamp}.zip`), "123");
    }
    const res = await as(ctx, ctx.admin, { method: "GET", url: "/api/backups" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as BackupStatusDTO;
    expect(body).toMatchObject({ enabled: true, schedule: "30 3 * * *", keep: 5, writable: true, running: false, lastRun: null });
    expect(body.nextRun).not.toBeNull();
    expect(body.backups.map((b) => b.createdAt)).toEqual(["2026-11-02T02:00:00.000Z", "2026-11-01T02:00:00.000Z"]);
    expect(body.backups[0]!.files).toEqual([
      { name: "powerscape-attachments-20261102T020000Z.zip", kind: "attachments", sizeBytes: 3 },
      { name: "powerscape-db-20261102T020000Z.zip", kind: "database", sizeBytes: 5 },
    ]);
  });

  it("starts a run on request, also while scheduled backups are off, and reports the result", async () => {
    await start({ enabled: false });
    expect(((await as(ctx, ctx.admin, { method: "GET", url: "/api/backups" })).json() as BackupStatusDTO)).toMatchObject({ enabled: false, nextRun: null });
    const res = await as(ctx, ctx.admin, { method: "POST", url: "/api/backups/run" });
    expect(res.statusCode).toBe(202);
    await service.idle();
    const status = (await as(ctx, ctx.admin, { method: "GET", url: "/api/backups" })).json() as BackupStatusDTO;
    expect(status.lastRun).toMatchObject({ ok: true, trigger: "manual", error: null });
    expect(status.backups).toHaveLength(1);
  });

  it("reports a failed run's error", async () => {
    await start({}, FAILING_DUMP);
    await as(ctx, ctx.admin, { method: "POST", url: "/api/backups/run" });
    await service.idle();
    const status = (await as(ctx, ctx.admin, { method: "GET", url: "/api/backups" })).json() as BackupStatusDTO;
    expect(status.lastRun).toMatchObject({ ok: false });
    expect(status.lastRun!.error).toContain("connection refused");
    expect(status.backups).toEqual([]);
  });

  it("refuses 'Back up now' while a run is going", async () => {
    const gate = join(backupDir, "..", `gate-${Date.now()}`);
    process.env.BACKUP_GATE = gate;
    try {
      await start({}, GATED_DUMP);
      expect((await as(ctx, ctx.admin, { method: "POST", url: "/api/backups/run" })).statusCode).toBe(202);
      expect(((await as(ctx, ctx.admin, { method: "GET", url: "/api/backups" })).json() as BackupStatusDTO).running).toBe(true);
      expect((await as(ctx, ctx.admin, { method: "POST", url: "/api/backups/run" })).statusCode).toBe(409);
      writeFileSync(gate, "");
      await service.idle();
      expect((await as(ctx, ctx.admin, { method: "POST", url: "/api/backups/run" })).statusCode).toBe(202);
    } finally {
      delete process.env.BACKUP_GATE;
    }
  });

  it("refuses 'Back up now' when the backup folder can't be written", async () => {
    await start({ dir: join(backupDir, "file") });
    writeFileSync(join(backupDir, "file"), "not a folder");
    const res = await as(ctx, ctx.admin, { method: "POST", url: "/api/backups/run" });
    expect(res.statusCode).toBe(409);
    expect(((await as(ctx, ctx.admin, { method: "GET", url: "/api/backups" })).json() as BackupStatusDTO).writable).toBe(false);
  });

  it("refuses members and signed-out requests", async () => {
    await start();
    for (const [method, url] of [["GET", "/api/backups"], ["POST", "/api/backups/run"]] as const) {
      expect((await as(ctx, member, { method, url })).statusCode).toBe(403);
      expect((await ctx.app.inject({ method, url })).statusCode).toBe(401);
    }
    expect(existsSync(join(backupDir, ".last-run.json"))).toBe(false);
  });
});
