import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postgres, { type Options, type Sql, type TransactionSql } from "postgres";

/** The pool, or the transaction a service call runs inside (queries go to its connection). */
export type DB = Sql | TransactionSql;
export type Tx = TransactionSql;
export type { Sql };

const MIGRATIONS_DIR = fileURLToPath(new URL("./migrations/", import.meta.url));

/** "2026-11-04 09:30:00.123+00" -> "2026-11-04T09:30:00.123Z", whatever the session's time zone. */
const parseTimestamptz = (x: string) => new Date(x.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00")).toISOString();

/**
 * Values reach the code as they did on SQLite, so the API doesn't change: `date` stays the
 * "YYYY-MM-DD" string, `timestamptz` becomes an ISO string, `timestamp` (reminders, a local time
 * in the workspace zone) becomes "YYYY-MM-DDTHH:mm", and counts (`bigint`) become numbers.
 */
const TYPES = {
  int8: { to: 20, from: [20], serialize: (x: unknown) => String(x), parse: (x: string) => Number(x) },
  isoDate: { to: 1082, from: [1082], serialize: (x: unknown) => String(x), parse: (x: string) => x },
  localDateTime: { to: 1114, from: [1114], serialize: (x: unknown) => String(x), parse: (x: string) => x.slice(0, 16).replace(" ", "T") },
  isoTimestamp: {
    to: 1184,
    from: [1184],
    serialize: (x: unknown) => (x instanceof Date ? x.toISOString() : String(x)),
    parse: parseTimestamptz,
  },
} satisfies Options<Record<string, postgres.PostgresType>>["types"];

export interface ConnectOptions {
  /** Pool size (DATABASE_POOL_SIZE). */
  max?: number;
  /** Called with every statement sent (benchmarks and tests count queries with it). */
  onQuery?: (query: string) => void;
}

export interface MigrateOptions {
  /**
   * The instance's IANA time zone (WORKSPACE_TIMEZONE). Migrations read it as the transaction
   * setting `app.workspace_timezone` when a workspace's zone needs seeding; "UTC" when unset.
   */
  timezone?: string;
}

export function connect(url: string, { max = 10, onQuery }: ConnectOptions = {}): Sql {
  return postgres(url, {
    max,
    ...(onQuery ? { debug: (_connection: number, query: string) => onQuery(query) } : {}),
    types: TYPES,
    onnotice: () => {},
    connection: { TimeZone: "UTC", application_name: "powerscape" },
  }) as unknown as Sql;
}

/**
 * Connects, checks the database answers and applies pending migrations. Throws a readable error
 * when it can't be reached, so the server refuses to start.
 */
export async function openDatabase(url: string, options: ConnectOptions & MigrateOptions = {}): Promise<Sql> {
  const sql = connect(url, options);
  try {
    await sql`SELECT 1`;
  } catch (err) {
    await sql.end({ timeout: 1 }).catch(() => {});
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Can't reach the database at ${redact(url)}: ${reason}`, { cause: err });
  }
  await migrate(sql, options);
  return sql;
}

/** The URL without its password, for messages. */
export function redact(url: string): string {
  try {
    const u = new URL(url);
    if (u.password) u.password = "***";
    return u.toString();
  } catch {
    return "(invalid DATABASE_URL)";
  }
}

/**
 * Applies numbered `NNN_name.sql` migrations that haven't run yet, each in its own transaction.
 * An advisory lock keeps two replicas starting together from applying the same file twice.
 */
export async function migrate(sql: Sql, { timezone }: MigrateOptions = {}): Promise<void> {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort();
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK})`;
    await tx`CREATE TABLE IF NOT EXISTS schema_migrations (
      name       text        PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`;
    const applied = new Set((await tx<{ name: string }[]>`SELECT name FROM schema_migrations`).map((r) => r.name));
    for (const file of files) {
      if (applied.has(file)) continue;
      await tx.begin(async (step) => {
        // Transaction-local, so a migration can seed instance configuration (a workspace's zone).
        if (timezone) await step`SELECT set_config('app.workspace_timezone', ${timezone}, true)`;
        await step.unsafe(readFileSync(MIGRATIONS_DIR + file, "utf8"));
        await step`INSERT INTO schema_migrations (name) VALUES (${file})`;
      });
    }
  });
}

// Advisory lock keys (any constant bigint; one per purpose).
const MIGRATION_LOCK = 7_301_001;
export const REMINDER_JOB_LOCK = 7_301_002;
export const SESSION_PURGE_LOCK = 7_301_003;
export const BACKUP_JOB_LOCK = 7_301_004;

/** True for a transaction (or savepoint) handle, false for the pool. */
export const isTransaction = (db: DB): db is Tx => "savepoint" in db;

/** SQLSTATEs that mean "run the transaction again": serialization failure and deadlock. */
const RETRYABLE = new Set(["40001", "40P01"]);
const MAX_ATTEMPTS = 20;

/**
 * Runs `fn` in a transaction. At the top level that is a SERIALIZABLE transaction, retried from
 * the start when Postgres reports a serialization failure or deadlock, so concurrent read-then-write
 * actions (reorders, moves, shifts, undo) behave as if they ran one after the other; `fn` must do
 * all its reads inside. Inside a transaction it is a savepoint on the same connection.
 */
export async function transaction<T>(db: DB, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (isTransaction(db)) return savepoint(db, fn);
  for (let attempt = 1; ; attempt++) {
    try {
      return await topLevel(fn, (body) => db.begin("isolation level serializable", body) as Promise<T>);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (!code || !RETRYABLE.has(code) || attempt >= MAX_ATTEMPTS) throw err;
      // Random backoff, growing with each attempt, so the contenders spread out.
      await new Promise((r) => setTimeout(r, Math.random() * Math.min(200, 5 * 2 ** attempt)));
    }
  }
}

// ---- After commit: side effects that must only happen once a transaction has committed ----

/** The callbacks waiting for the innermost transaction (or savepoint) running in this async context. */
const afterCommitContext = new AsyncLocalStorage<(() => void)[]>();

/**
 * Runs a top-level transaction (`begin` opens it around `body`) and, once it has committed, the
 * callbacks `afterCommit` queued inside it. A transaction that throws (or a retry's failed
 * attempt) drops its queue, so a rolled-back action has no after-commit effects.
 */
async function topLevel<T>(fn: (tx: Tx) => Promise<T>, begin: (body: (tx: Tx) => Promise<T>) => Promise<T>): Promise<T> {
  const queue: (() => void)[] = [];
  const value = await begin((tx) => afterCommitContext.run(queue, () => fn(tx)));
  runAll(queue);
  return value;
}

/** A savepoint inside a transaction: its callbacks join the enclosing queue only if it releases. */
async function savepoint<T>(tx: Tx, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const parent = afterCommitContext.getStore();
  const queue: (() => void)[] = [];
  const value = (await tx.begin((step) => afterCommitContext.run(queue, () => fn(step)))) as T;
  if (parent) parent.push(...queue);
  else runAll(queue);
  return value;
}

function runAll(queue: readonly (() => void)[]): void {
  for (const cb of queue) {
    try {
      cb();
    } catch {
      // An after-commit effect must never undo or fail the committed action; callbacks log their own failures.
    }
  }
}

/**
 * Runs `cb` once the work `db` belongs to has committed: straight away for the pool (its statements
 * commit as they run), or when the enclosing `transaction`/`withJobLock` commits. Dropped when it
 * rolls back, including a savepoint (`transaction` inside a transaction) that rolls back on its own.
 */
export function afterCommit(db: DB, cb: () => void): void {
  const queue = afterCommitContext.getStore();
  if (queue && isTransaction(db)) queue.push(cb);
  else runAll([cb]);
}

/** Runs several reads against one snapshot (a read-only transaction), or in the caller's transaction. */
export async function readTransaction<T>(db: DB, fn: (tx: DB) => Promise<T>): Promise<T> {
  if (isTransaction(db)) return fn(db);
  return (await db.begin("isolation level repeatable read read only", fn)) as T;
}

const ROLLBACK = Symbol("dry run");
const dryRunContext = new AsyncLocalStorage<true>();

/**
 * Runs a write and rolls it back, returning what it would have returned. Previews use the very
 * code path that applies the change, so a preview always equals the apply that follows it.
 * While it runs, `inDryRun()` is true, so side effects that belong only to committed actions
 * (notifications) can skip themselves rather than rely on the rollback alone.
 */
export async function dryRun<T>(db: DB, fn: (tx: Tx) => Promise<T>): Promise<T> {
  let result: { value: T } | undefined;
  try {
    await dryRunContext.run(true, () =>
      transaction(db, async (tx) => {
        result = { value: await fn(tx) };
        throw ROLLBACK;
      }),
    );
  } catch (e) {
    if (e !== ROLLBACK) throw e;
  }
  return result!.value;
}

/** True while a `dryRun` preview is executing. */
export function inDryRun(): boolean {
  return dryRunContext.getStore() === true;
}

/** Runs `fn` only if this instance gets the advisory lock `key` (for jobs that one replica at a time should run). */
export async function withJobLock<T>(sql: Sql, key: number, fn: (tx: Tx) => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }> {
  type Result = { ran: true; value: T } | { ran: false };
  return topLevel<Result>(
    async (tx) => {
      const [row] = await tx<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${key}) AS locked`;
      if (!row!.locked) return { ran: false };
      return { ran: true, value: await fn(tx) };
    },
    (body) => sql.begin(body) as Promise<Result>,
  );
}

/** A jsonb parameter (audit snapshots, notification payloads); null stays SQL NULL. */
export function json(db: DB, value: unknown) {
  return value === null ? null : db.json(value as postgres.JSONValue);
}

/** The one row of a query that always returns exactly one (an aggregate such as COUNT). */
export async function single<T>(query: PromiseLike<readonly T[]>): Promise<T> {
  const [row] = await query;
  return row!;
}

export function nowISO(): string {
  return new Date().toISOString();
}
