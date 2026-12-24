import { fileURLToPath } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryClient, MemoryHttpError } from '../src/client/index.js';
import { createApp } from '../src/server/http.js';
import { approve, authorizeUrl, Browser, CALLBACK, pkce, register, token as exchange } from './oauth/helpers.js';
import { fact, openTest, scripted } from './helpers.js';
import type { Hono } from 'hono';

const origin = 'http://localhost:7490';
let t: Awaited<ReturnType<typeof openTest>>;
let app: Awaited<ReturnType<typeof createApp>>;
const logs: string[] = [];
const send = (path: string, init: RequestInit = {}) => Promise.resolve(app.request(`${origin}${path}`, init));
const viaApp = ((url: string | URL | Request, init?: RequestInit) => Promise.resolve(app.request(url as string, init))) as typeof fetch;
const sdk = (token: string) => new MemoryClient({ url: origin, token, fetch: viaApp });

beforeAll(async () => {
  t = await openTest({ distiller: scripted({ facts: [fact('Atlas ships in March', [1])] }) });
  app = await createApp({ service: t.service, origin, webDir: fileURLToPath(new URL('../web', import.meta.url)), log: (m) => logs.push(m) });
});
afterAll(() => t.close());

describe('REST', () => {
  it('serves the whole life of a memory through the client library', async () => {
    const p = await t.person();
    const owner = sdk(p.ownerKey);
    const { client, token } = await owner.createClient({ name: 'Codex', platform: 'codex' });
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
    await owner.revokeClient(client.id);
    await expect(agent.brief()).rejects.toMatchObject({ status: 401 });
  });

  it('answers every call of the client library in the shape it promises', async () => {
    const p = await t.person();
    const owner = sdk(p.ownerKey);
    expect(await owner.me()).toEqual({ name: 'Ada', role: 'owner', channel: 'owner', clientId: expect.any(String) });
    const { client, token } = await owner.createClient({ name: 'Codex', platform: 'codex' });
    const agent = sdk(token);
    expect(await agent.me()).toMatchObject({ role: 'agent', channel: 'hook', clientId: client.id });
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
    expect(await owner.revokeClient(client.id)).toMatchObject({ revokedAt: expect.any(String) });
  });

  it('makes one person wait in line, and nobody else', async () => {
    const [busy, other] = [await t.person(), await t.person()];
    const ask = () => send('/v1/facts', { headers: { authorization: `Bearer ${busy.ownerKey}` } }).then((r) => r.status);
    const answers = Promise.all(Array.from({ length: 100 }, ask));
    expect((await sdk(other.ownerKey).listFacts()).total).toBe(0);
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
      () => agent.eraseFact('f_x'), () => agent.updateFact('f_x', { text: 'y' }), () => agent.import({ platform: 'x' }), () => agent.createClient({ name: 'x', platform: 'x' })]) {
      await expect(attempt()).rejects.toMatchObject({ status: 403 });
    }
  });

  it('answers bad requests with a reason and never with internals', async () => {
    const p = await t.person();
    const auth = { authorization: `Bearer ${p.ownerKey}` };
    expect((await send('/v1/brief')).status).toBe(401);
    expect((await send('/v1/brief', { headers: { authorization: 'Bearer nope' } })).status).toBe(401);
    const bad = await send('/v1/events', { method: 'POST', headers: auth, body: '{' });
    expect([bad.status, await bad.json()]).toMatchObject([400, { error: { code: 'invalid' } }]);
    expect((await send('/v1/login', { method: 'POST', headers: { origin }, body: '{' })).status).toBe(400);
    expect((await send('/v1/facts?limit=9999', { headers: auth })).status).toBe(400);
    expect((await send('/v1/items/f_none', { headers: auth })).status).toBe(404);
    expect((await send('/v1/nothing', { headers: auth })).status).toBe(404);
    expect((await send('/v1/events', { method: 'POST', headers: { ...auth, 'content-length': String(9 * 1024 * 1024) }, body: 'x'.repeat(9 * 1024 * 1024) })).status).toBe(413);
    expect(logs).toEqual([]);
    await expect(sdk('bad').brief()).rejects.toBeInstanceOf(MemoryHttpError);
  });
});

describe('dashboard sign-in', () => {
  it('uses a cookie that other sites cannot use', async () => {
    const p = await t.person('Grace');
    const login = (headers: Record<string, string>, key = p.ownerKey) => send('/v1/login', { method: 'POST', headers, body: JSON.stringify({ key }) });
    expect((await login({ origin: 'https://evil.example' })).status).toBe(403);
    expect((await login({ origin }, 'am_owner_wrong')).status).toBe(401);
    const ok = await login({ origin });
    const set = ok.headers.get('set-cookie')!;
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/SameSite=Strict/i);
    const cookie = set.split(';')[0]!;
    expect(await (await send('/v1/me', { headers: { cookie } })).json()).toMatchObject({ name: 'Grace', role: 'owner' });
    expect((await send('/v1/me', { headers: { authorization: `Bearer ${cookie.split('=')[1]}` } })).status).toBe(401);
    const save = (headers: Record<string, string>) => send('/v1/facts', { method: 'POST', headers: { cookie, ...headers }, body: JSON.stringify({ text: 'x' }) });
    expect((await save({ origin: 'https://evil.example' })).status).toBe(403);
    expect((await save({})).status).toBe(403);
    expect((await save({ origin })).status).toBe(200);
    await send('/v1/logout', { method: 'POST', headers: { cookie, origin } });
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
    expect((await c.listTools()).tools.map((x) => x.name)).toEqual(['recall', 'remember', 'forget']);
    expect(c.getInstructions()!.slice(0, 512)).toContain('call recall with no arguments');
    const found = said(await c.callTool({ name: 'recall', arguments: { query: 'heron release' } }));
    expect(found).toContain('9 June');
    const id = found.match(/e_\w+/)![0];
    expect(said(await c.callTool({ name: 'recall', arguments: { id } }))).toContain('>> ');
    const saved = said(await c.callTool({ name: 'remember', arguments: { text: 'Prefers metric units', kind: 'preference' } }));
    expect((await claude.memory.brief()).text).toContain('metric units');
    expect(said(await c.callTool({ name: 'forget', arguments: { id: saved.match(/f_\w+/)![0] } }))).toContain('Forgotten');
    expect((await claude.memory.brief()).text).not.toContain('metric units');
    expect((await c.callTool({ name: 'forget', arguments: { id: 'f_none' } })).isError).toBe(true);
    await c.close();
  });

  it('tells a client without a token where to sign in', async () => {
    const r = await send('/mcp', { method: 'POST', body: '{}' });
    expect(r.status).toBe(401);
    expect(r.headers.get('www-authenticate')).toContain('/.well-known/oauth-protected-resource');
  });

  it('keeps tokens issued for MCP out of the REST API', async () => {
    const p = await t.person();
    const { clientId } = await t.service.accounts.createConnection({ userId: p.userId, name: 'ChatGPT', platform: 'chatgpt', writeSpace: 'personal', readSpaces: ['personal'] });
    const good = await t.service.accounts.issueTokens({ connectionId: clientId, appId: 'app', resource: `${origin}/mcp` });
    const other = await t.service.accounts.issueTokens({ connectionId: clientId, appId: 'app', resource: 'https://other.example/mcp' });
    await (await connect(good.accessToken)).close();
    await expect(connect(other.accessToken)).rejects.toThrow();
    expect((await send('/v1/brief', { headers: { authorization: `Bearer ${good.accessToken}` } })).status).toBe(401);
    const { token: session } = await t.service.accounts.ownerSession(p.userId, 'dashboard');
    await expect(connect(session)).rejects.toThrow();
  });

  it('is reached by a chat app that signs in, until its refresh token turns up twice', async () => {
    const p = await t.person();
    const web = app as unknown as Hono;
    const { body: client } = await register(web);
    const { verifier, challenge } = pkce();
    const browser = new Browser(web, origin);
    const back = await approve(browser, authorizeUrl(client.client_id, challenge, { resource: `${origin}/mcp` }), { write: 'personal' }, p.ownerKey);
    const first = await exchange(web, { grant_type: 'authorization_code', client_id: client.client_id, code: back.searchParams.get('code')!, code_verifier: verifier, redirect_uri: CALLBACK });
    expect(first.status).toBe(200);
    await (await connect(first.body.access_token)).close();
    const refresh = (token: string) => exchange(web, { grant_type: 'refresh_token', client_id: client.client_id, refresh_token: token });
    const second = await refresh(first.body.refresh_token);
    await (await connect(second.body.access_token)).close();
    // Someone else has a copy. Both lose access, and the person signs in again.
    expect((await refresh(first.body.refresh_token)).status).toBe(400);
    await expect(connect(second.body.access_token)).rejects.toThrow();
    expect((await refresh(second.body.refresh_token)).status).toBe(400);
  });

  it('and the dashboard are closed to whoever has an owner key that was replaced', async () => {
    const p = await t.person();
    const { token: session } = await t.service.accounts.ownerSession(p.userId, 'dashboard');
    const fresh = await t.service.accounts.replaceOwnerKey(p.userId);
    await expect(sdk(p.ownerKey).me()).rejects.toMatchObject({ status: 401 });
    expect((await send('/v1/me', { headers: { cookie: `agent_memory=${session}` } })).status).toBe(401);
    expect((await sdk(fresh).me()).role).toBe('owner');
  });
});
