/** Memory inside another program: what `agent-memory-sdk/server` gives. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { layerFrom, People } from '@agent-access/client/effect';
import { pretendPeople } from '@agent-access/client/testing';
import { webHandler } from '@agent-kit/product/effect';
import { Context, Effect, Layer } from 'effect';
import { expect, it } from 'vitest';
import { MemoryClient } from '../src/client/index.js';
import { connections, databaseAt, logTo, Memories, memoryApp, modelsFrom, readProviders, SCOPES } from '../src/effect.js';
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

it('a program that is written with Effect can have it inside too', async () => {
  const people = pretendPeople({ origin, resource: `${origin}/mcp`, scopes: SCOPES });
  const { cookie } = people.person('Ada');
  const log: string[] = [];
  const program = Effect.gen(function* () {
    const { distiller } = yield* modelsFrom({ llm: 'command:none' }, readProviders({}));
    const memories = yield* Layer.build(Memories.layer({ people: yield* People, distiller }));
    const all = Context.get(memories, Memories);
    expect(all.canDistil).toBe(true);
    // Without HTTP too.
    const own = all.memory(yield* connections.forPerson({ person: 'ben', organization: null }));
    yield* own.remember({ text: 'Lives on a canal boat' });
    expect((yield* own.recall({ query: 'canal boat' })).items).toHaveLength(1);
    const answer = yield* webHandler(yield* memoryApp({ origin, webDir: 'web' })).pipe(Effect.provide(memories));
    const ada = new MemoryClient({ url: origin, session: cookie, fetch: (url, init) => answer(new Request(url, init)) });
    yield* Effect.promise(() => ada.remember({ text: 'Lives in a lighthouse' }));
    return yield* Effect.promise(() => ada.recall('lighthouse'));
  });
  const { items } = await Effect.runPromise(program.pipe(Effect.provide([databaseAt('memory:'), layerFrom(people, SCOPES), logTo((line) => log.push(line))]), Effect.scoped));
  expect(items).toMatchObject([{ text: expect.stringContaining('Lives in a lighthouse') }]);
  expect(log).toEqual([]);
});
