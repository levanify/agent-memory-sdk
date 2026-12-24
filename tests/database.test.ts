import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openDb } from '../src/core/db.js';
import { MIGRATIONS } from '../src/core/schema.js';
import { openTest } from './helpers.js';

/** One per migration that has been released. Add to the end; never change one. */
const RELEASED = [
  '16502758cc2609b3b3443a1b4e1f8c504cccce9f5869ce43868dcb5cfcc1fcc8',
  '01dd903b4b2892ba22934a58451d5f47c79f9f79ac9e8e6590d980c6a6a1b181',
];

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

it('refuses a database that a newer version has changed', async () => {
  const folder = join(mkdtempSync(join(tmpdir(), 'am-db-')), 'data');
  try {
    const db = await openDb(folder);
    await db.admin.query('insert into schema_version (version) values ($1)', [MIGRATIONS.length + 1]);
    await db.close();
    await expect(openDb(folder)).rejects.toThrow(/newer than this program/);
  } finally { rmSync(join(folder, '..'), { recursive: true, force: true }); }
});
