/** A folder that an earlier version left behind opens with everything in it, and is still only its owner's. One case for each version of the tables. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { expect, it } from 'vitest';
import { openDb } from '../src/core/db.js';
import { MIGRATIONS } from '../src/core/schema.js';

const [ADA, EVE] = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'];
const CODEX = '00000000-0000-4000-8000-0000000000c1';

/** What a person has: a turn that was read and one that waits, a fact in use and the one it replaced, and what they erased. */
const memoryOf = (user: string, word: string) => `
  insert into events (user_id, id, source_key, space, project, client_id, platform, session, at, received_at, trust, user_text, assistant_text, text_hash, terms, length, embedding, embedding_model, distilled_at, sealed) values
    ('${user}', 'e_1', 'k1', 'personal', 'atlas', '${CODEX}', 'codex', 's', '2025-03-01T10:00:00.123Z', '2025-03-01T10:00:01Z', 2, 'The ${word} is – "quoted" 日本', E'two\\nlines', 'h1', to_tsvector('simple', '${word}'), 4, '[1,0.5]', 'small', '2025-03-02', false),
    ('${user}', 'e_2', 'k2', 'work', null, null, 'chatgpt', 's2', '2025-04-01', '2025-04-01', 0, '', 'waits', 'h2', to_tsvector('simple', 'waits'), 1, null, null, null, true);
  insert into facts (user_id, id, text, kind, status, space, project, trust, client_id, platform, distilled_by, since, until, replaced_by, disputes, text_hash, terms, length, created_at, reviewed_at) values
    ('${user}', 'f_1', 'The ${word} opens in May', 'project', 'superseded', 'personal', 'atlas', 2, '${CODEX}', 'codex', 'small', '2025-03-01', '2025-05-01', 'f_2', null, 'fh1', to_tsvector('simple', '${word}'), 5, '2025-03-02', '2025-03-02'),
    ('${user}', 'f_2', 'The ${word} opens in June', 'project', 'active', 'personal', 'atlas', 4, null, 'agent-memory', null, '2025-05-01', null, null, null, 'fh2', to_tsvector('simple', '${word}'), 5, '2025-05-01', null);
  insert into fact_sources values ('${user}', 'f_1', 'e_1');
  insert into tombstones (user_id, source_key, text_hash, at, erased_at) values ('${user}', 'gone', 'h9', '2025-01-01', '2025-01-02');
  insert into audit values ('${user}', '2025-03-03', '${CODEX}', 'recall', 1, '{e_1}');
  insert into model_usage values ('${user}', '2025-03-01', 3, 12345678901, 7);
  insert into distilling (user_id, failures, retry_at) values ('${user}', 2, '2025-03-05');`;

const before3 = `
  insert into tenants (id, name) values ('${ADA}', 'default');
  insert into users (id, tenant_id, name) values ('${ADA}', '${ADA}', 'Ada'), ('${EVE}', '${ADA}', 'Eve');
  insert into clients (id, user_id, name, platform, role, channel, write_space, read_spaces, muted_at) values ('${CODEX}', '${ADA}', 'Codex', 'codex', 'agent', 'hook', 'work', '{work,personal}', '2025-06-01');`;
const since3 = `
  insert into users (id, person, organization) values ('${ADA}', '${ADA}', null), ('${EVE}', '${EVE}', null);
  insert into clients (id, user_id, name, platform, write_space, read_spaces, muted_at, agent) values ('${CODEX}', '${ADA}', 'Codex', 'codex', 'work', '{work,personal}', '2025-06-01', '${CODEX}');`;

const TABLES = ['events', 'facts', 'fact_sources', 'tombstones', 'audit', 'model_usage', 'distilling'];
/** Every row as Postgres writes it, so that a day, a number beyond 2^53 or a vector that came back differently is seen. */
const all = async (sql: { query: (q: string) => Promise<{ rows: unknown[] }> }) => Object.fromEntries(await Promise.all(
  [...TABLES, 'clients'].map(async (table) => [table, (await sql.query(`select to_jsonb(t) as row from ${table} t order by to_jsonb(t)::text`)).rows.map((r) => (r as { row: Record<string, unknown> }).row)] as const)));

it.each(MIGRATIONS.map((_, i) => i + 1))('version %i', async (version) => {
  const folder = join(mkdtempSync(join(tmpdir(), 'am-old-')), 'data');
  try {
    const old = await PGlite.create({ dataDir: folder, extensions: { vector } });
    await old.exec('create table schema_version (version int primary key, at timestamptz not null default now())');
    for (const [i, step] of MIGRATIONS.slice(0, version).entries()) await old.exec(`${step}; insert into schema_version (version) values (${i + 1})`);
    await old.exec(`${version < 3 ? before3 : since3} ${memoryOf(ADA, 'ocelot')} ${memoryOf(EVE, 'walrus')}`);
    const had = await all(old);
    await old.close();

    // The second time it finds a database of today.
    for (const _ of ['once', 'again']) {
      const db = await openDb(folder);
      try {
        const has = await all(db.admin);
        for (const [table, rows] of Object.entries(had)) {
          expect(has[table], table).toHaveLength(rows.length);
          for (const [i, row] of rows.entries()) {
            const { role: _r, channel: _c, revoked_at: _v, ...kept } = row; // Agent Access has these since version 3.
            expect(has[table]![i], `${table} ${i}`).toMatchObject(kept);
          }
        }
        expect((await db.admin.query<{ version: number }>('select version from schema_version order by 1')).rows.map((r) => r.version)).toEqual(MIGRATIONS.map((_, i) => i + 1));
        const seen = await db.asUser(EVE, async (sql) => JSON.stringify([await sql.query('select * from facts'), await sql.query('select * from events'), await sql.query('select * from audit')].map((r) => r.rows)));
        expect(seen).toContain('walrus');
        expect(seen).not.toMatch(new RegExp(`ocelot|${ADA}`));
      } finally { await db.close(); }
    }
  } finally { rmSync(join(folder, '..'), { recursive: true, force: true }); }
});
