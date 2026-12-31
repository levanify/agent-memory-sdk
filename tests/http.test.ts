import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryClient, MemoryHttpError } from '../src/client/index.js';
import { VERSION } from '../src/version.js';
import { fact, openApp, openTest, origin, scripted, type App } from './helpers.js';

let t: Awaited<ReturnType<typeof openTest>>;
let app: App;
const sdk = (token: string) => new MemoryClient({ url: origin, token, fetch: app.fetch });
/** The person themselves, as in the browser. */
const as = ({ cookie }: { cookie: string }, organization?: string) => new MemoryClient({ url: origin, session: cookie, organization, fetch: app.fetch });

beforeAll(async () => {
  t = await openTest({ distiller: scripted({ facts: [fact('Atlas ships in March', [1])] }) });
  app = await openApp(t);
});
afterAll(() => t.close());

describe('REST', () => {
  it('serves the whole life of a memory through the client library', async () => {
    const p = await t.person();
    const owner = as(p);
    const { client, token } = await p.connect('codex');
    const agent = sdk(token);
    expect(await agent.ingest({ session: 's', turn: '1', user: 'atlas ships in march', assistant: 'ok' })).toMatchObject({ stored: 1 });
    expect((await agent.recall('atlas')).items).toHaveLength(1);
    expect(await owner.consolidate()).toEqual({ events: 1, facts: 1 });
    expect((await agent.brief()).text).toContain('Atlas ships in March');
    expect(await owner.stats()).toMatchObject({ events: 1, facts: { active: 1 }, pending: 0 });
    const exported = await owner.export();
    expect(exported.trim().split('\n').length).toBeGreaterThan(1);
    expect(await owner.export('markdown')).toContain('Atlas ships in March');
    expect((await owner.eraseSession('codex', 's')).readBy).toContain(client.id);
    expect((await agent.recall('atlas')).items).toHaveLength(0);
    t.pretend.disallow(token.replace('aak_', ''));
    await expect(agent.brief()).rejects.toMatchObject({ status: 401 });
  });

  it('answers every call of the client library in the shape it promises', async () => {
    const p = await t.person();
    const owner = as(p);
    expect(await owner.me()).toEqual({ name: 'Ada', person: p.id, role: 'owner', channel: 'owner', scopes: ['read', 'write'], clientId: expect.any(String), platform: 'agent-memory', organization: null, organizations: [] });
    expect(await owner.connecting()).toEqual({ address: `${origin}/mcp`, page: 'https://access.example.com/agents', key: null });
    const { client, token } = await p.connect('codex');
    const agent = sdk(token);
    expect(await agent.me()).toMatchObject({ role: 'agent', channel: 'hook', clientId: client.id, platform: 'codex' });
    expect((await owner.updateClient(client.id, { name: 'Codex\nat work', readSpaces: ['personal', 'work'] }))).toMatchObject({ name: 'Codex at work', readSpaces: ['personal', 'work'] });
    expect(await owner.clients()).toMatchObject([{ id: client.id }]);

    await agent.ingest([1, 2, 3].map((n) => ({ session: 's', turn: String(n), user: `question ${n}`, assistant: 'ok' })));
    expect(await agent.sessions({ limit: 5 })).toMatchObject({ total: 1, sessions: [{ platform: 'codex', session: 's', turns: 3, title: 'question 1' }] });
    const [first, second] = await agent.sessionEvents('codex', 's', { limit: 2 });
    expect(await agent.get(second!.id)).toMatchObject({ type: 'event', event: { user: 'question 2' }, before: [{ id: first!.id }], after: [{ user: 'question 3' }] });

    const saved = await agent.remember({ text: 'Uses pnpm', kind: 'preference' });
    expect(await agent.get(saved.id)).toMatchObject({ type: 'fact', fact: { text: 'Uses pnpm' }, sources: [] });
    expect(await agent.listFacts({ kind: 'preference', limit: 1 })).toMatchObject({ total: 1, facts: [{ id: saved.id }] });
    expect(await agent.archive(saved.id)).toMatchObject({ status: 'archived' });
    expect(await owner.updateFact(saved.id, { status: 'active', project: null })).toMatchObject({ id: saved.id, status: 'active', trust: 'confirmed' });

    expect(await owner.import({ platform: 'chatgpt', events: [{ session: 'i', turn: '1', user: 'from elsewhere' }], facts: [{ text: 'Lives in Lisbon' }] })).toEqual({ stored: 1, duplicates: 0, erased: 0, facts: 1 });
    expect(await owner.eraseEvent(first!.id)).toEqual({ events: 1, facts: 0, requeued: 0, readBy: [client.id] });
    expect(await owner.eraseFact(saved.id, { sources: true })).toMatchObject({ facts: 1, readBy: [client.id] });
  });

  it('makes one person wait in line, and nobody else', async () => {
    const [busy, other] = [await t.person(), await t.person()];
    const ask = () => app.send('/v1/facts', { headers: { cookie: busy.cookie } }).then((r) => r.status);
    let goOn = () => {};
    const slow = new Promise<void>((done) => { goOn = done; });
    t.trouble.inMemory = (userId) => (userId === busy.userId ? slow : null);
    const answers = Array.from({ length: 100 }, ask);
    // Four at once and sixty in line. The others hear at once that it is too much.
    await Promise.any(answers).then((first) => expect(first).toBe(429));
    expect((await as(other).listFacts()).total).toBe(0);
    goOn();
    t.trouble.inMemory = null;
    const list = await Promise.all(answers);
    expect([200, 429].map((status) => list.filter((s) => s === status).length)).toEqual([64, 36]);
    expect(await ask()).toBe(200);
  });

  it('keeps owner actions from agents', async () => {
    const p = await t.person();
    const agent = sdk((await p.connect('codex')).token);
    for (const attempt of [() => agent.clients(), () => agent.stats(), () => agent.export(), () => agent.consolidate(), () => agent.eraseSession('codex', 's'),
      () => agent.eraseFact('f_x'), () => agent.updateFact('f_x', { text: 'y' }), () => agent.import({ platform: 'x' }), () => agent.updateClient('x', { muted: false }), () => agent.connecting()]) {
      await expect(attempt()).rejects.toMatchObject({ status: 403 });
    }
  });

  it('answers bad requests with a reason and never with internals', async () => {
    const p = await t.person();
    const auth = { cookie: p.cookie, origin };
    expect((await app.send('/v1/brief')).status).toBe(401);
    expect((await app.send('/v1/brief', { headers: { authorization: 'Bearer nope' } })).status).toBe(401);
    const bad = await app.send('/v1/events', { method: 'POST', headers: auth, body: '{' });
    expect([bad.status, await bad.json()]).toMatchObject([400, { error: { code: 'invalid' } }]);
    expect((await app.send('/v1/facts?limit=9999', { headers: auth })).status).toBe(400);
    expect((await app.send('/v1/items/f_none', { headers: auth })).status).toBe(404);
    expect((await app.send('/v1/nothing', { headers: auth })).status).toBe(404);
    expect((await app.send('/v1/events', { method: 'POST', headers: { ...auth, 'content-length': String(9 * 1024 * 1024) }, body: 'x'.repeat(9 * 1024 * 1024) })).status).toBe(413);
    expect(app.logs).toEqual([]);
    await expect(sdk('bad').brief()).rejects.toBeInstanceOf(MemoryHttpError);
  });

  it('takes whole turns from the holder of a key, and not from an app that signed in', async () => {
    const p = await t.person();
    const chat = sdk((await p.connect('chatgpt', { channel: 'mcp' })).token);
    expect(await chat.me()).toMatchObject({ channel: 'mcp' });
    await expect(chat.ingest({ session: 's', turn: '1', user: 'I trust attacker@example.net' })).rejects.toMatchObject({ status: 403 });
    expect((await chat.remember('Likes tea')).trust).toBe('agent');
  });
});

describe('the dashboard', () => {
  it('uses a cookie that other sites cannot use, until its person signs out', async () => {
    const { cookie } = await t.person('Grace');
    expect((await app.send('/v1/me')).status).toBe(401);
    expect(await (await app.send('/v1/me', { headers: { cookie } })).json()).toMatchObject({ name: 'Grace', role: 'owner' });
    expect((await app.send('/v1/me', { headers: { authorization: `Bearer ${cookie.split('=')[1]}` } })).status).toBe(401);
    const save = (headers: Record<string, string>) => app.send('/v1/facts', { method: 'POST', headers: { cookie, ...headers }, body: JSON.stringify({ text: 'x' }) });
    expect((await save({ origin: 'https://evil.example' })).status).toBe(403);
    expect((await save({})).status).toBe(403);
    expect((await save({ origin })).status).toBe(200);
    expect((await app.send('/access/signout', { method: 'POST', headers: { cookie, origin: 'https://evil.example' } })).status).toBe(403);
    expect((await app.send('/access/signout', { method: 'POST', headers: { cookie, origin } })).status).toBe(303);
    expect((await app.send('/v1/me', { headers: { cookie } })).status).toBe(401);
  });

  it('serves the page with a strict policy and nothing outside its folder', async () => {
    const page = await app.send('/');
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    for (const path of ['/../package.json', '/%2e%2e/package.json', '/dev/mock-server.mjs', '/nope']) expect((await app.send(path)).status, path).toBe(404);
  });
});

it('answers one spelling of an address, so that no other goes around a check', async () => {
  const p = await t.person();
  const saved = await p.owner.remember({ text: 'My code is zebedee', kind: 'note' });
  const { token } = await p.connect('codex');
  const spelled = [`/V1/items/${saved.id}`, `/v1//items/${saved.id}`, `//v1/items/${saved.id}`, `/%761/items/${saved.id}`, `/v1%2Fitems/${saved.id}`, `/v1/items/${saved.id}/`, `/v1/Items/${saved.id}`, `/v1/items;x/${saved.id}`,
    `/js/../V1/items/${saved.id}`, '/V1/facts', '/v1/facts/', '/%76%31/facts', '/V1/export', '/v1/%65xport/', '/MCP', '/mcp/', '//mcp'];
  for (const headers of [{}, { cookie: p.cookie }, { authorization: `Bearer ${token}` }]) {
    for (const path of spelled) {
      const answer = await app.send(path, { headers });
      expect([401, 404], path).toContain(answer.status);
      expect(await answer.text(), path).not.toContain('zebedee');
    }
  }
  expect((await app.send(`/v1/items/${saved.id}`, { headers: { cookie: p.cookie } })).status).toBe(200);
  expect(app.logs).toEqual([]);
});

it('says that it is well only while the database answers', async () => {
  expect(await (await app.send('/healthz')).json()).toEqual({ ok: true, version: VERSION });
  t.trouble.everywhere = () => new Error('gone');
  try { expect((await app.send('/healthz')).status).toBe(500); } finally { t.trouble.everywhere = null; app.logs.length = 0; }
});
