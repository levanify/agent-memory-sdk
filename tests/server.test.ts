/** Memory inside another program: what `agent-memory-sdk/server` gives. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pretendPeople } from '@agent-access/client/testing';
import { expect, it } from 'vitest';
import { MemoryClient } from '../src/client/index.js';
import { createApp, Service } from '../src/server/index.js';
import { fact, origin } from './helpers.js';

it('a program can have memory inside, which works in the background and is there after a restart', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'am-inside-'));
  const people = pretendPeople({ origin, resource: `${origin}/mcp`, scopes: ['read', 'write'] });
  const { cookie } = people.person('Ada');
  const distiller = { name: 'model', complete: async () => ({ json: { facts: [fact('Lives in a lighthouse', [1])], outdated: [], said_again: [] }, inputTokens: 1, outputTokens: 1 }) };
  const open = async () => {
    const service = await Service.open({ database: join(folder, 'data'), people, distiller });
    const app = await createApp({ service, people, origin, webDir: 'web' });
    return { service, ada: new MemoryClient({ url: origin, session: cookie, fetch: async (url, init) => app.request(url, init) }) };
  };
  try {
    const first = await open();
    await first.ada.ingest({ session: 's', turn: '1', user: 'I live in a lighthouse', assistant: 'ok' });
    await first.service.db.admin.query(`update events set received_at = now() - interval '2 days'`);
    first.service.startWorker(() => {});
    await expect.poll(async () => (await first.ada.listFacts()).facts.map((f) => f.text), { timeout: 20_000 }).toEqual(['Lives in a lighthouse']);
    await first.service.close();
    const second = await open();
    expect((await second.ada.recall('lighthouse')).items).toHaveLength(2);
    await second.service.close();
  } finally { rmSync(folder, { recursive: true, force: true }); }
});
