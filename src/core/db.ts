/**
 * One small interface over two ways to run Postgres: a server (`postgres://...`) or embedded in
 * this process with files in a folder. The SQL is the same for both.
 */
import { mkdir } from 'node:fs/promises';
import type { Transaction } from '@electric-sql/pglite';
import { lock, lockFile } from './lock.js';
import { MIGRATIONS } from './schema.js';

export interface Rows<T> { rows: T[]; count: number }
export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<Rows<T>>;
}
export interface Db {
  /** As the database owner: whose memory a request reaches, and work that spans users. */
  admin: Sql;
  adminTx<T>(run: (sql: Sql) => Promise<T>): Promise<T>;
  /**
   * As one user, in a transaction, seeing only that user's rows. Do not use `admin` inside `run`:
   * the embedded database has a single connection and would wait for itself.
   */
  asUser<T>(userId: string, run: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

interface Driver { query: Sql['query']; exec(sql: string): Promise<void>; tx<T>(run: (sql: Sql & { exec(sql: string): Promise<void> }) => Promise<T>): Promise<T>; close(): Promise<void> }

export interface DbOptions {
  /** A copy of an embedded database to begin with. Making a new one takes ten times as long. */
  start?: Blob | undefined;
  /** Most connections to a server at once. */
  pool?: number | undefined;
}
export async function openDb(url: string, { start, pool = 5 }: DbOptions = {}): Promise<Db> {
  const driver = /^postgres(ql)?:\/\//.test(url) ? await server(url, pool) : await embedded(url, start);
  await migrate(driver);
  return {
    admin: driver,
    adminTx: (run) => driver.tx(run),
    asUser: (userId, run) => driver.tx(async (sql) => {
      await sql.query(`select set_config('app.user_id', $1, true)`, [userId]);
      // Nothing a request does should take long, and one that does must let go of its connection.
      await sql.exec(`set local statement_timeout = '15s'; set local lock_timeout = '10s'; set local role agent_memory_app`);
      return run(sql);
    }),
    close: () => driver.close(),
  };
}

async function migrate(driver: Driver): Promise<void> {
  await driver.tx(async (sql) => {
    // Several containers may start at once; the first one migrates and the rest wait here.
    await sql.query('select pg_advisory_xact_lock(727274)');
    await sql.exec('create table if not exists schema_version (version int primary key, at timestamptz not null default now())');
    const { rows } = await sql.query<{ v: number | null }>('select max(version)::int as v from schema_version');
    const done = rows[0]?.v ?? 0;
    if (done > MIGRATIONS.length) throw new Error(`The database is at version ${done}, newer than this program (${MIGRATIONS.length}). Upgrade agent-memory.`);
    for (let v = done; v < MIGRATIONS.length; v++) {
      await sql.exec(MIGRATIONS[v]!);
      await sql.query('insert into schema_version (version) values ($1)', [v + 1]);
    }
  });
}

async function server(url: string, max: number): Promise<Driver> {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url, max });
  // An idle connection dropped by the server must not take the process down; the pool replaces it.
  pool.on('error', () => {});
  // The same for one in use: its query fails, and that is where the error is handled.
  pool.on('connect', (c) => { c.on('error', () => {}); });
  const over = (c: { query(t: string, p?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }> }) => ({
    query: async <T>(text: string, params?: unknown[]) => {
      const r = await c.query(text, params);
      return { rows: r.rows as T[], count: r.rowCount ?? 0 };
    },
    exec: async (sql: string) => { await c.query(sql); },
  });
  return {
    ...over(pool),
    tx: async (run) => {
      const c = await pool.connect();
      let broken: Error | undefined;
      try {
        await c.query('begin');
        const out = await run(over(c));
        await c.query('commit');
        return out;
      } catch (e) {
        await c.query('rollback').catch((err: Error) => { broken = err; });
        throw e;
      } finally {
        c.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

async function embedded(path: string, start?: Blob): Promise<Driver> {
  const [{ PGlite }, { vector }] = await Promise.all([import('@electric-sql/pglite'), import('@electric-sql/pglite-pgvector')]);
  let unlock = () => {};
  if (path !== 'memory:') {
    await mkdir(path, { recursive: true, mode: 0o700 });
    unlock = lock(lockFile(path));
  }
  const db = await PGlite.create({ ...(path === 'memory:' ? {} : { dataDir: path }), ...(start && { loadDataDir: start }), extensions: { vector } }).catch((e) => { unlock(); throw e; });
  const over = (c: Pick<Transaction, 'query' | 'exec'>) => ({
    query: async <T>(text: string, params?: unknown[]) => {
      const r = await c.query<T>(text, params);
      // Unlike a server, it reports 0 affected rows for a select.
      return { rows: r.rows, count: Math.max(r.affectedRows ?? 0, r.rows.length) };
    },
    exec: async (sql: string) => { await c.exec(sql); },
  });
  return { ...over(db), tx: (run) => db.transaction((c) => run(over(c))), close: () => db.close().finally(unlock) };
}
