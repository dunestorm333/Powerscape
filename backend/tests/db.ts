import { randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { afterAll } from "vitest";
import { connect, migrate, type Sql } from "../src/db/postgres.js";

/**
 * One database per test file. By default it is PGlite (Postgres compiled to WebAssembly) running
 * in this process and served over a local socket, so the app talks to it with postgres.js like to
 * any server. With TEST_DATABASE_URL set (CI does), each file gets a fresh database on that server.
 *
 * PGlite is a single backend: transactions from different connections run one after another, so
 * tests that need truly concurrent sessions check `realPostgres`.
 */
export const realPostgres = Boolean(process.env.TEST_DATABASE_URL);

interface TestDatabase {
  url: string;
  /** Connections per pool: PGlite serves one session, so one. */
  max: number;
  close: () => Promise<void>;
}

let database: Promise<TestDatabase> | undefined;
let shared: Promise<Sql> | undefined;

async function startPGlite(): Promise<TestDatabase> {
  const pg = await PGlite.create({ extensions: { citext } });
  // Several pools may connect (tests of more than one instance); PGlite runs their transactions in turn.
  const server = new PGLiteSocketServer({ db: pg, port: 0, host: "127.0.0.1", maxConnections: 8 });
  await server.start();
  return {
    url: `postgres://postgres@${server.getServerConn()}/postgres`,
    max: 1,
    close: async () => {
      await server.stop();
      await pg.close();
    },
  };
}

async function createRealDatabase(adminUrl: string): Promise<TestDatabase> {
  const name = `powerscape_test_${randomBytes(6).toString("hex")}`;
  const admin = connect(adminUrl, { max: 1 });
  await admin.unsafe(`CREATE DATABASE ${name}`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    max: 10,
    close: async () => {
      await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    },
  };
}

/** This file's database server (started on first use, stopped after the file's tests). */
export function testDatabase(): Promise<TestDatabase> {
  database ??= process.env.TEST_DATABASE_URL ? createRealDatabase(process.env.TEST_DATABASE_URL) : startPGlite();
  return database;
}

/** A new pool on this file's database, migrated. Close it with `end()`. */
export async function openPool(): Promise<Sql> {
  const { url, max } = await testDatabase();
  const sql = connect(url, { max });
  await migrate(sql);
  return sql;
}

/** The file's shared pool, emptied (every table truncated, ids restarted) for the next test. */
export async function freshDatabase(): Promise<Sql> {
  shared ??= openPool();
  const sql = await shared;
  const tables = await sql<{ name: string }[]>`
    SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'`;
  await sql.unsafe(`TRUNCATE ${tables.map((t) => `"${t.name}"`).join(", ")} RESTART IDENTITY CASCADE`);
  return sql;
}

afterAll(async () => {
  if (shared) await (await shared).end();
  if (database) await (await database).close();
  shared = undefined;
  database = undefined;
});

/**
 * Migrations that can't simply run a second time, with the SQL that takes them back out. Every
 * migration from 013 on (as far back as the upgrade tests rewind) is written to be re-runnable,
 * with IF NOT EXISTS and the like, except these.
 */
const UNDO: Record<string, string> = {
  "031_user_experimental_features.sql": "ALTER TABLE users DROP COLUMN IF EXISTS experimental_features",
};

/**
 * Forgets every migration from `first` (a prefix such as "021") on, so the next `migrate` runs them
 * again, as on a database last migrated before `first`. Later migrations that can't run twice are
 * undone, newest first, since a database of that age wouldn't have their changes either.
 */
export async function rewindMigrations(sql: Sql, first: string): Promise<void> {
  const forgotten = await sql<{ name: string }[]>`
    DELETE FROM schema_migrations WHERE name >= ${first} RETURNING name`;
  for (const { name } of forgotten.sort((a, b) => b.name.localeCompare(a.name))) {
    const undo = UNDO[name];
    if (undo) await sql.unsafe(undo);
  }
}
