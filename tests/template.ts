/** An empty embedded database, made once and copied by each test. Making one takes seconds, and opening a copy a tenth of that. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { Database } from '@agent-kit/database/effect';
import { Effect } from 'effect';
import { databaseAt } from '../src/core/db.js';
import { MIGRATIONS } from '../src/core/schema.js';

const modules = fileURLToPath(new URL('../node_modules', import.meta.url));
const madeWith = createHash('sha256').update(readFileSync(join(modules, '@electric-sql/pglite/package.json'))).update(MIGRATIONS.join('\n')).digest('hex').slice(0, 16);
export const TEMPLATE = join(modules, '.cache/agent-memory', `${madeWith}.tar`);

/** Vitest runs this before the tests. */
export default async function setup(): Promise<void> {
  if (existsSync(TEMPLATE)) return;
  const folder = mkdtempSync(join(tmpdir(), 'am-template-'));
  try {
    const data = join(folder, 'data');
    await Effect.runPromise(Database.pipe(Effect.provide(databaseAt(data))));
    const db = await PGlite.create({ dataDir: data, extensions: { vector } });
    const copy = await db.dumpDataDir('none');
    await db.close();
    mkdirSync(dirname(TEMPLATE), { recursive: true });
    // Two runs may do this at once.
    const mine = `${TEMPLATE}.${process.pid}`;
    writeFileSync(mine, new Uint8Array(await copy.arrayBuffer()));
    renameSync(mine, TEMPLATE);
  } finally { rmSync(folder, { recursive: true, force: true }); }
}
