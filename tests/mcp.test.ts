/** What agents get over MCP, what Agent Kit was promised, and what Agent Access is told. */
import { fileURLToPath } from 'node:url';
import { checkContract } from '@agent-kit/product/check';
import type { Client } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope } from '../src/types.js';
import { connectMcp, openApp, openTest, type App } from './helpers.js';

let t: Awaited<ReturnType<typeof openTest>>;
let app: App;
beforeAll(async () => { t = await openTest(); app = await openApp(t); });
afterAll(() => t.close());

const TRACE = '0c6d5a4e-3f0b-4f6e-9d0a-1f2e3d4c5b6a';
const said = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;
const kitOf = (r: { _meta?: Record<string, unknown> | undefined }) => r._meta?.['kit'];
/** Somebody in an organization, and an agent of theirs that signed in as a chat does. Outside one, nothing is reported. */
async function inOrganization(scopes: Scope[] = ['read', 'write'], headers = {}) {
  const organization = t.pretend.organization('Studio');
  const p = await t.person('Ada', organization);
  const at = await p.at(organization);
  const { token, client } = await at.connect('chatgpt', { channel: 'mcp', scopes });
  t.pretend.actions.length = 0;
  return { ...at, person: p.id, organization, connection: client, token, cookie: p.cookie, mcp: await connectMcp(app, token, headers) };
}

it('three tools share one memory with everything else', async () => {
  const p = await t.person();
  const claude = await p.connect('claude-code');
  await claude.memory.ingest([{ session: 's', turn: '1', user: 'The Heron release slips to 9 June', assistant: 'Noted.' }]);
  const c = await connectMcp(app, (await p.connect('chatgpt', { channel: 'mcp' })).token);
  expect((await c.listTools()).tools.map((x) => x.name)).toEqual(['recall', 'remember', 'forget']);
  expect(c.getInstructions()!.slice(0, 512)).toContain('call recall with no arguments');
  const found = said(await c.callTool({ name: 'recall', arguments: { query: 'heron release' } }));
  expect(found).toContain('9 June');
  const id = found.match(/e_\w+/)![0];
  expect(said(await c.callTool({ name: 'recall', arguments: { id } }))).toContain('>> ');
  const result = await c.callTool({ name: 'remember', arguments: { text: 'Prefers metric units', kind: 'preference' } });
  const fact = said(result).match(/f_\w+/)![0];
  expect(result.structuredContent).toEqual({ version: 1, personal: true, id: fact, status: 'active' });
  expect((await claude.memory.brief()).text).toContain('metric units');
  // Whoever sees everything can also open or forget one of them.
  const brief = await c.callTool({ name: 'recall', arguments: {} });
  expect(brief.structuredContent).toEqual({ version: 1, personal: true, ids: expect.arrayContaining([fact]) });
  expect(said(brief)).toContain(`- [${fact}] Prefers metric units`);
  expect(said(await c.callTool({ name: 'forget', arguments: { id: fact } }))).toContain('Forgotten');
  expect((await claude.memory.brief()).text).not.toContain('metric units');
  await c.close();
});

it('an agent without a token is sent to sign in', async () => {
  const r = await app.send('/mcp', { method: 'POST', body: '{}' });
  expect(r.status).toBe(401);
  expect(r.headers.get('www-authenticate')).toMatch(/^Bearer/);
});

it('released tools stay as they are, or raise their actionVersion', async () => {
  const { mcp } = await inOrganization();
  const { tools } = await mcp.listTools();
  const { resources } = await mcp.listResources();
  checkContract(fileURLToPath(new URL('fixtures/kit-contract.json', import.meta.url)), { tools, resources, personal: true });
  // Kit leaves out a tool that does not say this, and would not tell.
  expect(tools.map(kitOf)).toEqual([{ v: 1, actionVersion: 1, start: 'Open personal memory' }, { v: 1, actionVersion: 1 }, { v: 1, actionVersion: 1 }]);
  await mcp.close();
});

describe('Agent Access is told', () => {
  it('about every call once, how it ended and nothing of the memory', async () => {
    const { mcp, person, organization } = await inOrganization(['read', 'write'], { 'x-kit-trace': TRACE });
    const call = async (name: string, args: object) => { await mcp.callTool({ name, arguments: args as Record<string, unknown> }); };
    const { structuredContent } = await mcp.callTool({ name: 'remember', arguments: { text: 'The vault code is zebedee' } });
    const { id } = structuredContent as { id: string };
    await call('recall', {});
    await call('recall', { query: 'zebedee' });
    await call('recall', { id });
    await call('recall', { id: 'f_nobody' });
    await call('recall', { query: 'zebedee'.repeat(1000) });
    await call('remember', { text: '' });
    await call('remember', { text: 'zebedee', kind: 'zebedee' });
    await call('forget', { id });
    await call('forget', { id: 'e_zebedee' });
    const told = t.pretend.actions;
    expect(told.map((a) => [a.action, a.outcome])).toEqual([
      ['remember', 'ok'], ['recall', 'ok'], ['recall', 'ok'], ['recall', 'ok'], ['recall', 'refused'], ['recall', 'refused'],
      ['remember', 'refused'], ['remember', 'refused'], ['forget', 'ok'], ['forget', 'refused'],
    ]);
    for (const each of told) expect(each).toEqual({ action: each.action, outcome: each.outcome, ms: expect.any(Number), trace: TRACE, person, organization });
    expect(JSON.stringify(told)).not.toMatch(new RegExp(`zebedee|${id}|vault`));
    await mcp.close();
  });

  it('the same about the HTTP API, but not about the turns that hooks send', async () => {
    const { mcp, person, organization, token } = await inOrganization();
    const call = async (method: string, path: string, body?: object): Promise<unknown> =>
      (await app.send(path, { method, headers: { authorization: `Bearer ${token}`, 'x-kit-trace': TRACE }, ...(body && { body: JSON.stringify(body) }) })).json();
    const { fact: { id } } = await call('POST', '/v1/facts', { text: 'The vault code is zebedee' }) as { fact: { id: string } };
    await call('POST', '/v1/events', { events: [{ session: 's', turn: '1', user: 'zebedee', assistant: 'ok' }] });
    await call('GET', '/v1/me');
    await call('GET', '/v1/brief');
    await call('POST', '/v1/recall', { query: 'zebedee' });
    await call('GET', `/v1/items/${id}`);
    await call('GET', '/v1/facts');
    await call('GET', '/v1/sessions');
    await call('GET', '/v1/sessions/events?platform=chatgpt&session=s');
    await call('GET', '/v1/items/f_zebedee');
    await call('POST', '/v1/recall', { query: 7 });
    await call('POST', '/v1/facts', { text: '' });
    await call('POST', `/v1/facts/${id}/archive`);
    const told = t.pretend.actions;
    expect(told.map((a) => [a.action, a.outcome])).toEqual([
      ['remember', 'ok'], ...Array.from({ length: 6 }, () => ['recall', 'ok']), ['recall', 'refused'], ['recall', 'refused'], ['remember', 'refused'], ['forget', 'ok'],
    ]);
    for (const each of told) expect(each).toEqual({ action: each.action, outcome: each.outcome, ms: expect.any(Number), trace: TRACE, person, organization });
    expect(JSON.stringify(told)).not.toMatch(new RegExp(`zebedee|${id}|vault`));
    await mcp.close();
  });

  it('nothing about what the person does in the dashboard', async () => {
    const { mcp, cookie, organization } = await inOrganization();
    expect((await app.send(`/v1/facts?organization=${organization}`, { headers: { cookie } })).status).toBe(200);
    expect(t.pretend.actions).toEqual([]);
    await mcp.close();
  });

  it('when the server failed, too', async () => {
    const { mcp } = await inOrganization();
    const { asUser } = t.service.db;
    t.service.db.asUser = () => Promise.reject(new Error('disk full'));
    try { expect((await mcp.callTool({ name: 'recall', arguments: {} })).isError).toBe(true); } finally { t.service.db.asUser = asUser; }
    expect(t.pretend.actions).toMatchObject([{ action: 'recall', outcome: 'failed' }]);
    await mcp.close();
  });
});

describe('a panel learns from an answer', () => {
  const kitAfter = async (mcp: Client, name: string, args: Record<string, unknown>) => kitOf(await mcp.callTool({ name, arguments: args }));

  it('whether it may offer to change something', async () => {
    const [writer, reader] = [await inOrganization(), await inOrganization(['read'])];
    expect(await kitAfter(writer.mcp, 'recall', {})).toEqual({ writable: true });
    expect(await kitAfter(reader.mcp, 'recall', {})).toEqual({ writable: false });
    expect(await kitAfter(reader.mcp, 'recall', { id: 'f_none' })).toEqual({ writable: false });
    expect((await reader.mcp.listTools()).tools.map((x) => x.name)).toEqual(['recall']);
    await Promise.all([writer.mcp.close(), reader.mcp.close()]);
  });

  it('whether what it shows still stands', async () => {
    const { mcp } = await inOrganization();
    expect(await kitAfter(mcp, 'remember', { text: '' })).toEqual({ writable: true, refused: 'request' });
    // This one may be erased, so its words must go from the screen.
    expect(await kitAfter(mcp, 'recall', { id: 'f_none' })).toEqual({ writable: true });
    await mcp.close();
  });
});

it('an agent that may only write is offered nothing to read, nor to forget what it cannot find', async () => {
  const { mcp } = await inOrganization(['write']);
  expect((await mcp.listTools()).tools.map((x) => x.name)).toEqual(['remember']);
  expect((await mcp.listResources()).resources).toEqual([]);
  expect((await mcp.callTool({ name: 'recall', arguments: {} }).catch((e: Error) => ({ isError: true, content: [{ text: e.message }] }))).isError).toBe(true);
  await mcp.close();
});

it('no tool reaches a memory that the agent was not allowed in', async () => {
  const p = await inOrganization();
  const { id } = await p.owner.remember({ text: 'Collects zebedee figurines' });
  const eve = await t.person('Eve', p.organization);
  const agents = [
    // Of a colleague, and of the same person in what is only hers.
    await (await eve.at(p.organization)).connect('chatgpt', { channel: 'mcp' }), await (await t.person('Eve')).connect('chatgpt', { channel: 'mcp' }),
    // Of the same person, for other work.
    await p.connect('cursor', { channel: 'mcp', writeSpace: 'work' }),
  ];
  for (const { token } of agents) {
    const mcp = await connectMcp(app, token);
    for (const [name, args] of [['recall', {}], ['recall', { query: 'zebedee' }], ['recall', { id }], ['forget', { id }], ['remember', { text: 'Something else', replaces: [id] }]] as const) {
      expect(said(await mcp.callTool({ name, arguments: args })), name).not.toContain('figurines');
    }
    await mcp.close();
  }
  expect(await p.owner.open(id)).toMatchObject({ fact: { status: 'active', text: 'Collects zebedee figurines' } });
  await p.mcp.close();
});
