/** Everything the HTTP API and the client library can do: by everyone who may and may not, twice, and in a memory of some age. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryClient } from '../src/client/index.js';
import type { Client, EventRecord, Fact, Scope } from '../src/types.js';
import { fact, openApp, openTest, origin, type App } from './helpers.js';

/** Nobody but Ada and her agents may ever get this word. */
const SECRET = 'zebedee';

/** Ada's memory, and herself with it. */
interface World { ada: MemoryClient; event: EventRecord; fact: Fact; hidden: Fact; codex: Client }
interface Example {
  /** The route behind it. */
  endpoint: string;
  /** What an agent has to be allowed. `person` is for nobody but the person. */
  needs: 'nothing' | 'read' | 'write' | 'person';
  call: (client: MemoryClient, world: World) => Promise<unknown>;
  /** What Ada gets for it. */
  gives: (world: World) => unknown;
  /** What is in her memory afterwards that was not there before. Left out: nothing has changed. */
  then?: (world: World) => Promise<void>;
  /** The second time there is nothing left to do it to. */
  once?: true;
}

const receipt = (events: number, facts: number) => ({ events, facts, requeued: expect.any(Number), readBy: expect.any(Array) });
const lines = (text: string) => text.trim().split('\n').slice(1).map((line) => JSON.parse(line) as Record<string, unknown>);

/** The compiler asks for an example of every method, so nothing new stays without one. */
const EXAMPLES: Record<keyof MemoryClient, Example> = {
  me: { endpoint: 'GET /v1/me', needs: 'nothing', call: (c) => c.me(), gives: () => expect.objectContaining({ name: 'Ada', role: 'owner', scopes: ['read', 'write'], organization: null }) },
  connecting: { endpoint: 'GET /v1/connecting', needs: 'person', call: (c) => c.connecting(), gives: () => ({ address: `${origin}/mcp`, page: expect.stringContaining('https://'), key: null }) },

  brief: { endpoint: 'GET /v1/brief', needs: 'read', call: (c) => c.brief({ project: 'atlas' }), gives: (w) => expect.objectContaining({ text: expect.stringContaining(w.fact.text), ids: expect.arrayContaining([w.fact.id]) }) },
  recall: { endpoint: 'POST /v1/recall', needs: 'read', call: (c) => c.recall('zebedee drums'), gives: (w) => expect.objectContaining({ items: expect.arrayContaining([expect.objectContaining({ id: w.fact.id }), expect.objectContaining({ id: w.event.id })]) }) },
  get: { endpoint: 'GET /v1/items/:id', needs: 'read', call: (c, w) => c.get(w.event.id), gives: (w) => expect.objectContaining({ type: 'event', event: w.event, after: [expect.objectContaining({ user: 'And the second question' })] }) },
  listFacts: { endpoint: 'GET /v1/facts', needs: 'read', call: (c) => c.listFacts({ status: 'active' }), gives: (w) => ({ facts: [w.fact], total: 1 }) },
  sessions: { endpoint: 'GET /v1/sessions', needs: 'read', call: (c) => c.sessions(), gives: () => ({ total: 2, sessions: expect.arrayContaining([expect.objectContaining({ platform: 'codex', session: 's', turns: 2 })]) }) },
  sessionEvents: { endpoint: 'GET /v1/sessions/events', needs: 'read', call: (c) => c.sessionEvents('codex', 's'), gives: (w) => [w.event, expect.objectContaining({ user: 'And the second question' })] },

  ingest: {
    endpoint: 'POST /v1/events', needs: 'write', call: (c) => c.ingest({ session: 'n', turn: '1', user: 'New words', assistant: 'ok' }), gives: () => ({ stored: 1, duplicates: 0, erased: 0 }),
    then: async ({ ada }) => expect((await ada.recall('new words')).items).toMatchObject([{ text: expect.stringContaining('New words') }]),
  },
  remember: {
    endpoint: 'POST /v1/facts', needs: 'write', call: (c) => c.remember({ text: 'Has two cats', kind: 'profile' }), gives: () => expect.objectContaining({ text: 'Has two cats', kind: 'profile', status: 'active', trust: 'confirmed' }),
    then: async ({ ada }) => expect((await ada.listFacts({ q: 'cats' })).facts).toMatchObject([{ text: 'Has two cats' }]),
  },
  archive: {
    endpoint: 'POST /v1/facts/:id/archive', needs: 'write', once: true, call: (c, w) => c.archive(w.fact.id), gives: (w) => expect.objectContaining({ id: w.fact.id, status: 'archived' }),
    then: async ({ ada, fact: { id } }) => expect((await ada.recall('zebedee')).items.map((i) => i.id)).not.toContain(id),
  },

  updateFact: {
    endpoint: 'PATCH /v1/facts/:id', needs: 'person', call: (c, w) => c.updateFact(w.hidden.id, { status: 'active' }), gives: (w) => expect.objectContaining({ id: w.hidden.id, status: 'active', trust: 'confirmed' }),
    then: async ({ ada, hidden }) => expect((await ada.listFacts()).facts.map((f) => f.id)).toContain(hidden.id),
  },
  eraseFact: {
    endpoint: 'DELETE /v1/facts/:id', needs: 'person', once: true, call: (c, w) => c.eraseFact(w.fact.id), gives: () => receipt(0, 1),
    then: async ({ ada, fact: { id } }) => { await expect(ada.get(id)).rejects.toMatchObject({ status: 404 }); },
  },
  eraseEvent: {
    endpoint: 'DELETE /v1/events/:id', needs: 'person', once: true, call: (c, w) => c.eraseEvent(w.event.id), gives: () => receipt(1, 0),
    then: async ({ ada, event: { id } }) => { await expect(ada.get(id)).rejects.toMatchObject({ status: 404 }); },
  },
  eraseSession: {
    endpoint: 'DELETE /v1/sessions', needs: 'person', once: true, call: (c) => c.eraseSession('codex', 's'), gives: () => receipt(2, 0),
    then: async ({ ada }) => expect((await ada.sessions()).sessions).toMatchObject([{ session: 'old' }]),
  },
  clients: { endpoint: 'GET /v1/clients', needs: 'person', call: (c) => c.clients(), gives: (w) => expect.arrayContaining([expect.objectContaining({ id: w.codex.id, name: 'codex' })]) },
  updateClient: {
    endpoint: 'PATCH /v1/clients/:id', needs: 'person', call: (c, w) => c.updateClient(w.codex.id, { muted: true }), gives: (w) => expect.objectContaining({ id: w.codex.id, mutedAt: expect.any(String) }),
    then: async ({ ada }) => expect((await ada.listFacts()).total).toBe(0),
  },
  stats: { endpoint: 'GET /v1/stats', needs: 'person', call: (c) => c.stats(), gives: () => expect.objectContaining({ events: 3, facts: expect.objectContaining({ active: 1 }), llm: expect.objectContaining({ model: 'small-model' }) }) },
  consolidate: {
    endpoint: 'POST /v1/consolidate', needs: 'person', call: (c) => c.consolidate(), gives: () => ({ events: 3, facts: 1 }),
    then: async ({ ada }) => expect((await ada.listFacts({ q: 'lighthouse' })).facts).toMatchObject([{ text: 'Lives in a lighthouse' }]),
  },
  export: { endpoint: 'GET /v1/export', needs: 'person', call: async (c) => lines(await c.export()), gives: (w) => expect.arrayContaining([expect.objectContaining({ id: w.event.id }), expect.objectContaining({ id: w.fact.id }), expect.objectContaining({ id: w.hidden.id })]) },
  exportStream: { endpoint: 'GET /v1/export', needs: 'person', call: async (c) => new Response(await c.exportStream('markdown')).text(), gives: (w) => expect.stringContaining(`- ${w.fact.text}`) },
  import: {
    endpoint: 'POST /v1/import', needs: 'person', call: (c) => c.import({ platform: 'chatgpt', events: [{ session: 'i', turn: '1', user: 'Words from elsewhere' }], facts: [{ text: 'Plays the oboe' }] }), gives: () => ({ stored: 1, duplicates: 0, erased: 0, facts: 1 }),
    then: async ({ ada }) => { expect([(await ada.listFacts({ q: 'oboe' })).total, (await ada.sessions({ platform: 'chatgpt' })).total]).toEqual([1, 1]); },
  },
};
type Action = keyof typeof EXAMPLES;
const actions = Object.keys(EXAMPLES) as Action[];

let t: Awaited<ReturnType<typeof openTest>>;
let app: App;
beforeAll(async () => {
  t = await openTest({ distiller: { name: 'small-model', complete: async () => ({ json: { facts: [fact('Lives in a lighthouse', [1])], outdated: [], said_again: [] }, inputTokens: 10, outputTokens: 1 }) } });
  app = await openApp(t);
});
afterAll(() => t.close());

const client = (options: { token?: string; session?: string; organization?: string }) => new MemoryClient({ url: origin, fetch: app.fetch, ...options });

/** Ada has used it for a while: old turns, a fact in use and one that she forgot. */
async function world() {
  const organization = t.pretend.organization('Studio');
  const p = await t.person('Ada', organization);
  const ada = client({ session: p.cookie });
  const codex = await p.connect('codex');
  const agent = client({ token: codex.token });
  await agent.ingest([{ session: 'old', turn: '1', user: 'An older matter', assistant: 'ok', at: '2024-03-01T10:00:00Z' },
    { session: 's', turn: '1', user: `The drums of ${SECRET}`, assistant: 'ok' }, { session: 's', turn: '2', user: 'And the second question', assistant: 'ok' }]);
  const [event] = await ada.sessionEvents('codex', 's');
  const used = await agent.remember({ text: `Plays ${SECRET} drums`, kind: 'preference' });
  const hidden = await agent.archive((await agent.remember(`Once met ${SECRET}`)).id);
  return { p, organization, ada, agent, w: { ada, event: event!, fact: used, hidden, codex: (await ada.clients())[0]! } satisfies World };
}
/** All there is, apart from when an agent last came and when something was last said again. */
async function everything(ada: MemoryClient): Promise<unknown> {
  return [lines(await ada.export()).map(({ saidAt: _, ...line }) => line), (await ada.clients()).map(({ lastSeenAt: _, ...c }) => c)];
}

const AGENTS = {
  'reads and writes': { scopes: ['read', 'write'], may: ['nothing', 'read', 'write'] }, 'may only read': { scopes: ['read'], may: ['nothing', 'read'] }, 'may only write': { scopes: ['write'], may: ['nothing', 'write'] },
} satisfies Record<string, { scopes: Scope[]; may: Example['needs'][] }>;

describe.each(actions)('%s', (action) => {
  const { needs, call, gives, then, once } = EXAMPLES[action];

  it('does what it says for the person, and nothing more the second time', async () => {
    const { ada, w } = await world();
    const before = await everything(ada);
    expect(await call(ada, w)).toEqual(gives(w));
    if (then) await then(w);
    const after = await everything(ada);
    if (then) expect(after).not.toEqual(before);
    else expect(after).toEqual(before);
    if (once) await expect(call(ada, w)).rejects.toMatchObject({ status: 404 });
    else await call(ada, w);
    expect(await everything(ada)).toEqual(after);
  });

  it('is there for an agent that was allowed it, and refuses any other', async () => {
    const { p, ada, w } = await world();
    const agents = await Promise.all(Object.entries(AGENTS).map(async ([name, { scopes, may }]) => ({ name, may: may.includes(needs as never), agent: client({ token: (await p.connect('cursor', { scopes: [...scopes] })).token }) })));
    const before = await everything(ada);
    for (const { name, agent } of agents.filter((a) => !a.may)) await expect(call(agent, w), name).rejects.toMatchObject({ status: 403 });
    expect(await everything(ada)).toEqual(before);
    const [first, second] = agents.filter((a) => a.may);
    if (first) await call(first.agent, w);
    if (second && !once) await call(second.agent, w);
  });

  it('gives and changes nothing of it for anybody else', async () => {
    const { p, organization, ada, w } = await world();
    const eve = await t.person('Eve', organization);
    const strangers = [
      client({ session: eve.cookie }), client({ session: eve.cookie, organization }), client({ token: (await eve.connect('codex')).token }),
      // Ada herself, in the memory that she has in her organization.
      client({ session: p.cookie, organization }), client({ token: (await (await p.at(organization)).connect('codex')).token }),
    ];
    const before = await everything(ada);
    for (const stranger of strangers) expect(JSON.stringify(await call(stranger, w).catch((e: Error) => e.message))).not.toContain(SECRET);
    await expect(call(client({}), w)).rejects.toMatchObject({ status: 401 });
    expect(await everything(ada)).toEqual(before);
  });
});

it('every address of the API has a method in the client library', () => {
  const served = app.app.routes.filter((r) => r.path.startsWith('/v1/') && r.method !== 'ALL').map((r) => `${r.method} ${r.path}`);
  expect([...new Set(served)].sort()).toEqual([...new Set(actions.map((a) => EXAMPLES[a].endpoint))].sort());
});
it('every method uses the address that it is listed with', async () => {
  const { w } = await world();
  for (const action of actions) {
    const asked: string[] = [];
    const watched = new MemoryClient({ url: origin, fetch: async (url, init) => { asked.push(`${init!.method!} ${new URL(url as string).pathname}`); return new Response('{}'); } });
    await EXAMPLES[action].call(watched, w).catch(() => {});
    const [method, path] = EXAMPLES[action].endpoint.split(' ');
    expect(asked, action).toEqual([expect.stringMatching(new RegExp(`^${method!} ${path!.replace(':id', '[^/]+')}$`))]);
  }
});
