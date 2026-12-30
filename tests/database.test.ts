import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { expect, it } from 'vitest';
import { Connections } from '../src/core/connections.js';
import { openDb } from '../src/core/db.js';
import { MIGRATIONS } from '../src/core/schema.js';
import { openTest } from './helpers.js';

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

it('refuses a database that a newer version has changed', async () => {
  const folder = join(mkdtempSync(join(tmpdir(), 'am-db-')), 'data');
  try {
    const db = await openDb(folder);
    await db.admin.query('insert into schema_version (version) values ($1)', [MIGRATIONS.length + 1]);
    await db.close();
    await expect(openDb(folder)).rejects.toThrow(/newer than this program/);
  } finally { rmSync(join(folder, '..'), { recursive: true, force: true }); }
});
