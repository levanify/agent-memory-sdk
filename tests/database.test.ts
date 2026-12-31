import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { Connections } from '../src/core/connections.js';
import { openDb } from '../src/core/db.js';
import { MIGRATIONS } from '../src/core/schema.js';
import { openTest } from './helpers.js';
import { hostedDatabase, run } from './pooler.js';

/** One per migration that has been released. Add to the end; never change one. */
const RELEASED = [
  '16502758cc2609b3b3443a1b4e1f8c504cccce9f5869ce43868dcb5cfcc1fcc8',
  '01dd903b4b2892ba22934a58451d5f47c79f9f79ac9e8e6590d980c6a6a1b181',
  'da43335958da9e287696594920ee943099a7699a6211f301fa0b090c6cd767fe',
  '6d2793b201a0d774447d24dddf3e023c914bf890f534fad9bd8227cb94825b79',
];

const ID = '00000000-0000-4000-8000-000000000001';

it('never changes a migration that someone has already run', () => {
  // Databases out there have run these, and will not run them again. A change goes into a new migration.
  expect(MIGRATIONS.slice(0, RELEASED.length).map((m) => createHash('sha256').update(m).digest('hex'))).toEqual(RELEASED);
});

it('keeps people apart in every table a request can reach', async () => {
  const t = await openTest();
  try {
    const { rows } = await t.service.db.admin.query<{ name: string; guarded: boolean; owned: boolean }>(
      `select c.relname as name, c.relrowsecurity and exists (select 1 from pg_policy p where p.polrelid = c.oid) as guarded,
              exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'user_id') as owned
         from pg_class c where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace
          and has_table_privilege('agent_memory_app', c.oid, 'select, insert, update, delete') order by 1`);
    expect(rows.map((r) => r.name)).toEqual(['audit', 'events', 'fact_sources', 'facts', 'model_usage', 'tombstones']);
    expect(rows.filter((r) => !r.guarded || !r.owned)).toEqual([]);
  } finally { await t.close(); }
});

it('keeps what somebody had here before people came from Agent Access', async () => {
  const folder = join(mkdtempSync(join(tmpdir(), 'am-db-')), 'data');
  try {
    const old = await PGlite.create({ dataDir: folder, extensions: { vector } });
    await old.exec(`create table schema_version (version int primary key, at timestamptz not null default now()); insert into schema_version (version) values (1), (2); ${MIGRATIONS[0]} ${MIGRATIONS[1]}
      insert into tenants (id, name) values ('${ID}', 'default'); insert into users (id, tenant_id, name) values ('${ID}', '${ID}', 'Me');
      insert into clients (id, user_id, name, platform, role, channel, write_space, read_spaces)
        select gen_random_uuid(), '${ID}', name, name, role, 'hook', 'personal', '{personal}' from (values ('dashboard', 'owner'), ('command line', 'owner'), ('codex', 'agent'), ('cursor', 'agent')) v(name, role);`);
    await old.close();
    const db = await openDb(folder);
    const connections = new Connections(db);
    expect((await connections.forPerson({ person: 'me', organization: 'home' })).userId).toBe(ID);
    expect((await connections.list(ID)).map((c) => c.platform).sort()).toEqual(['codex', 'cursor']);
    await db.close();
  } finally { rmSync(join(folder, '..'), { recursive: true, force: true }); }
});

it('refuses a folder that another container has open, where the server has the same process number', async () => {
  const folder = join(mkdtempSync(join(tmpdir(), 'am-db-')), 'data');
  const first = await openDb(folder);
  try {
    vi.resetModules();
    const there = await import('../src/core/db.js');
    try {
      await expect(there.openDb(folder).then((db) => db.close())).rejects.toThrow(/already open in another process/);
    } finally { await first.close(); }
    await (await there.openDb(folder)).close();
  } finally { rmSync(join(folder, '..'), { recursive: true, force: true }); }
}, 90_000);

it('refuses a database that a newer version has changed', async () => {
  const folder = join(mkdtempSync(join(tmpdir(), 'am-db-')), 'data');
  try {
    const db = await openDb(folder);
    await db.admin.query('insert into schema_version (version) values ($1)', [MIGRATIONS.length + 1]);
    await db.close();
    await expect(openDb(folder)).rejects.toThrow(/newer than this program/);
  } finally { rmSync(join(folder, '..'), { recursive: true, force: true }); }
});

// Every test that uses `openTest` runs like this on a server. These are the parts that need more than one of something.
const server = process.env.TEST_DATABASE_URL;
describe.runIf(server)('hosted: a login that only owns its database, behind a pooler', () => {
  it('lets several copies start at once, also where another database of the server made the role already', async () => {
    const databases = [await hostedDatabase(server!), await hostedDatabase(server!)];
    try {
      const copies = await Promise.all(databases.flatMap(({ url }) => [url, url, url, url]).map((url) => openDb(url)));
      for (const db of copies) {
        expect((await db.admin.query('select version from schema_version order by 1')).rows).toEqual(MIGRATIONS.map((_, i) => ({ version: i + 1 })));
        expect((await db.admin.query('select rolsuper, rolbypassrls from pg_roles where rolname = current_user')).rows).toEqual([{ rolsuper: false, rolbypassrls: false }]);
        expect(await db.asUser(ID, async (sql) => (await sql.query('select current_user as who, count(*)::int as n from facts')).rows)).toEqual([{ who: 'agent_memory_app', n: 0 }]);
        await db.close();
      }
    } finally { for (const d of databases) await d.close(); }
  });

  it('starts with a second login once that may use the role', async () => {
    const d = await hostedDatabase(server!);
    const login = `${new URL(d.direct).pathname.slice(1)}_login`;
    try {
      await (await openDb(d.url)).close();
      await run(server!, `create role ${login} login createrole password 'test'`, `create database ${login} owner ${login}`);
      const theirs = Object.assign(new URL(d.direct), { pathname: `/${login}`, username: login }).href;
      await run(Object.assign(new URL(server!), { pathname: `/${login}` }).href, 'create extension vector');
      await expect(openDb(theirs)).rejects.toThrow('permission denied to grant role "agent_memory_app"');
      // As docs/self-hosting.md says.
      await run(server!, `grant agent_memory_app to ${login} with admin option`);
      const db = await openDb(theirs);
      expect(await db.asUser(ID, async (sql) => (await sql.query('select current_user as who')).rows)).toEqual([{ who: 'agent_memory_app' }]);
      await db.close();
    } finally {
      await d.close();
      await run(server!, `drop database if exists ${login} with (force)`, `drop role if exists ${login}`);
    }
  });

  it('opens five connections at most, or as many as it is told', async () => {
    const d = await hostedDatabase(server!);
    try {
      for (const pool of [undefined, 2]) {
        const db = await openDb(d.direct, { pool });
        const connections = await Promise.all(Array.from({ length: 12 }, () => db.asUser(ID, async (sql) => (await sql.query<{ pid: number }>('select pg_backend_pid() as pid, pg_sleep(0.05)')).rows[0]!.pid)));
        expect(new Set(connections).size).toBe(pool ?? 5);
        await db.close();
      }
    } finally { await d.close(); }
  });

  it('would be stopped by the pooler of these tests if it needed a session', async () => {
    const d = await hostedDatabase(server!);
    const ask = async (query: string | pg.QueryConfig, options: pg.ClientConfig = {}) => {
      const client = new pg.Client({ connectionString: d.url, ...options });
      client.on('error', () => {});
      try { await client.connect(); return (await client.query<{ a: string }>(query)).rows; } finally { await client.end().catch(() => {}); }
    };
    try {
      expect(await ask({ text: 'select $1::text as a', values: ['yes'] })).toEqual([{ a: 'yes' }]);
      for (const query of ['listen news', `set lock_timeout = '1s'`, 'select pg_advisory_lock(1)', `select set_config('app.user_id', '1', false)`, { name: 'kept', text: 'select 1' }]) {
        await expect(ask(query), JSON.stringify(query)).rejects.toThrow(/pooler refuses/);
      }
      await expect(ask('select 1', { statement_timeout: 1000 })).rejects.toThrow(/unsupported startup parameter/);
    } finally { await d.close(); }
  });
});
