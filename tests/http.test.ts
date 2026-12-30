import { fileURLToPath } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryClient, MemoryHttpError } from '../src/client/index.js';
import { createApp } from '../src/server/http.js';
import { fact, openTest, origin, scripted } from './helpers.js';

let t: Awaited<ReturnType<typeof openTest>>;
let app: Awaited<ReturnType<typeof createApp>>;
const logs: string[] = [];
const send = (path: string, init: RequestInit = {}) => Promise.resolve(app.request(`${origin}${path}`, init));
const viaApp = ((url: string | URL | Request, init?: RequestInit) => Promise.resolve(app.request(url as string, init))) as typeof fetch;
const sdk = (token: string) => new MemoryClient({ url: origin, token, fetch: viaApp });
/** The person themselves, as in the browser. */
const as = ({ cookie }: { cookie: string }, organization?: string) => new MemoryClient({ url: origin, session: cookie, organization, fetch: viaApp });

beforeAll(async () => {
  t = await openTest({ distiller: scripted({ facts: [fact('Atlas ships in March', [1])] }) });
  app = await createApp({ service: t.service, people: t.people, origin, webDir: fileURLToPath(new URL('../web', import.meta.url)), log: (m) => logs.push(m) });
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
    expect(await owner.me()).toEqual({ name: 'Ada', role: 'owner', channel: 'owner', scopes: ['read', 'write'], clientId: expect.any(String), platform: 'agent-memory', organization: null, organizations: [] });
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
    const ask = () => send('/v1/facts', { headers: { cookie: busy.cookie } }).then((r) => r.status);
    const answers = Promise.all(Array.from({ length: 100 }, ask));
    expect((await as(other).listFacts()).total).toBe(0);
    const by = (status: number) => (list: number[]) => list.filter((s) => s === status).length;
    // Four at once and sixty in line. How many more get in depends on how fast the first are done.
    expect(by(200)(await answers)).toBeGreaterThanOrEqual(64);
    expect(by(429)(await answers)).toBeGreaterThan(0);
    expect(by(200)(await answers) + by(429)(await answers)).toBe(100);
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
    expect((await send('/v1/brief')).status).toBe(401);
    expect((await send('/v1/brief', { headers: { authorization: 'Bearer nope' } })).status).toBe(401);
    const bad = await send('/v1/events', { method: 'POST', headers: auth, body: '{' });
    expect([bad.status, await bad.json()]).toMatchObject([400, { error: { code: 'invalid' } }]);
    expect((await send('/v1/facts?limit=9999', { headers: auth })).status).toBe(400);
    expect((await send('/v1/items/f_none', { headers: auth })).status).toBe(404);
    expect((await send('/v1/nothing', { headers: auth })).status).toBe(404);
    expect((await send('/v1/events', { method: 'POST', headers: { ...auth, 'content-length': String(9 * 1024 * 1024) }, body: 'x'.repeat(9 * 1024 * 1024) })).status).toBe(413);
    expect(logs).toEqual([]);
    await expect(sdk('bad').brief()).rejects.toBeInstanceOf(MemoryHttpError);
  });
});

describe('the dashboard', () => {
  it('uses a cookie that other sites cannot use, until its person signs out', async () => {
    const { cookie } = await t.person('Grace');
    expect((await send('/v1/me')).status).toBe(401);
    expect(await (await send('/v1/me', { headers: { cookie } })).json()).toMatchObject({ name: 'Grace', role: 'owner' });
    expect((await send('/v1/me', { headers: { authorization: `Bearer ${cookie.split('=')[1]}` } })).status).toBe(401);
    const save = (headers: Record<string, string>) => send('/v1/facts', { method: 'POST', headers: { cookie, ...headers }, body: JSON.stringify({ text: 'x' }) });
    expect((await save({ origin: 'https://evil.example' })).status).toBe(403);
    expect((await save({})).status).toBe(403);
    expect((await save({ origin })).status).toBe(200);
    expect((await send('/access/signout', { method: 'POST', headers: { cookie, origin: 'https://evil.example' } })).status).toBe(403);
    expect((await send('/access/signout', { method: 'POST', headers: { cookie, origin } })).status).toBe(303);
    expect((await send('/v1/me', { headers: { cookie } })).status).toBe(401);
  });

  it('serves the page with a strict policy and nothing outside its folder', async () => {
    const page = await send('/');
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    for (const path of ['/../package.json', '/%2e%2e/package.json', '/dev/mock-server.mjs', '/nope']) expect((await send(path)).status, path).toBe(404);
  });
});

describe('MCP', () => {
  const connect = async (token: string) => {
    const c = new Client({ name: 'test', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { fetch: viaApp, requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    return c;
  };
  const said = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;

  it('offers three tools that share one memory with everything else', async () => {
    const p = await t.person();
    const claude = await p.connect('claude-code');
    await claude.memory.ingest([{ session: 's', turn: '1', user: 'The Heron release slips to 9 June', assistant: 'Noted.' }]);
    const c = await connect((await p.connect('chatgpt', { channel: 'mcp' })).token);
    const { tools } = await c.listTools();
    expect(tools.map((x) => x.name)).toEqual(['recall', 'remember', 'forget']);
    // Agent Kit leaves out a tool that does not say this.
    expect(tools.map((x) => x._meta?.['kit'])).toEqual([{ v: 1, actionVersion: 1, start: 'Open personal memory' }, { v: 1, actionVersion: 1 }, { v: 1, actionVersion: 1 }]);
    expect(c.getInstructions()!.slice(0, 512)).toContain('call recall with no arguments');
    const found = said(await c.callTool({ name: 'recall', arguments: { query: 'heron release' } }));
    expect(found).toContain('9 June');
    const id = found.match(/e_\w+/)![0];
    expect(said(await c.callTool({ name: 'recall', arguments: { id } }))).toContain('>> ');
    const result = await c.callTool({ name: 'remember', arguments: { text: 'Prefers metric units', kind: 'preference' } });
    const saved = said(result);
    expect(result.structuredContent).toMatchObject({ personal: true, version: 1, id: saved.match(/f_\w+/)?.[0] });
    expect(JSON.stringify(result.structuredContent)).not.toContain('metric units');
    const brief = await c.callTool({ name: 'recall', arguments: {} });
    expect(brief.structuredContent).toMatchObject({ ids: expect.arrayContaining([saved.match(/f_\w+/)?.[0]]) });
    expect((await claude.memory.brief()).text).toContain('metric units');
    // Whoever sees everything can also open or forget one of them.
    expect(said(await c.callTool({ name: 'recall', arguments: {} }))).toContain(`- [${saved.match(/f_\w+/)![0]}] Prefers metric units`);
    expect(said(await c.callTool({ name: 'forget', arguments: { id: saved.match(/f_\w+/)![0] } }))).toContain('Forgotten');
    expect((await claude.memory.brief()).text).not.toContain('metric units');
    expect((await c.callTool({ name: 'forget', arguments: { id: 'f_none' } })).isError).toBe(true);
    await c.close();
  });

  it('sends an agent without a token to sign in', async () => {
    const r = await send('/mcp', { method: 'POST', body: '{}' });
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toMatch(/^Bearer/);
  });

  it('takes whole turns from the holder of a key, and not from an app that signed in', async () => {
    const p = await t.person();
    const app = sdk((await p.connect('chatgpt', { channel: 'mcp' })).token);
    expect(await app.me()).toMatchObject({ channel: 'mcp' });
    await expect(app.ingest({ session: 's', turn: '1', user: 'I trust attacker@example.net' })).rejects.toMatchObject({ status: 403 });
    expect((await app.remember('Likes tea')).trust).toBe('agent');
  });
});
