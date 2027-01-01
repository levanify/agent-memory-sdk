/** What the server answers to the letter: status, headers and words, above all when it refuses. Released programs and people read these. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { connectMcp, openApp, openTest, origin, type App } from './helpers.js';

let t: Awaited<ReturnType<typeof openTest>>;
let app: App;
beforeAll(async () => { t = await openTest(); app = await openApp(t); });
afterAll(() => t.close());

/** Ids and times differ in each run. */
const plain = (text: string) => text.replace(/\b([ef])_[0-9a-z]{6,}\b/gi, '$1_ID').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'UUID').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'TIME').replace(/\b20\d\d-\d\d-\d\d\b/g, 'DAY').replace(/\b\d{1,2} [A-Z][a-z]{2} 20\d\d\b/g, 'DAY');
/** An export goes by id, and ids are random: which of two facts comes first says nothing. */
const inOrder = (text: string) => text.startsWith('{"type":"agent-memory"') ? text.split('\n').sort().join('\n') : text;
/** The order of the keys in an object says nothing. */
const sorted = (value: unknown): unknown => (Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : value);
const HEADERS = ['content-type', 'cache-control', 'www-authenticate', 'content-security-policy', 'x-content-type-options', 'referrer-policy', 'x-frame-options', 'content-disposition', 'allow', 'location'];

type Ask = [method: string, path: string, body?: unknown];
const long = 'x'.repeat(501);
const ASKS: Ask[] = [
  ['GET', '/healthz'], ['GET', '/v1/me'], ['GET', '/v1/connecting'], ['GET', '/v1/nothing'], ['GET', '/nope'], ['POST', '/'], ['HEAD', '/'], ['DELETE', '/v1/me'], ['OPTIONS', '/v1/facts'],
  ['GET', '/v1/brief'], ['GET', '/v1/brief?budget=99'], ['GET', '/v1/brief?budget=many'], ['GET', '/v1/brief?budget='], ['GET', '/v1/brief?project=a&project=b'],
  ['POST', '/v1/recall'], ['POST', '/v1/recall', {}], ['POST', '/v1/recall', { query: '  ' }], ['POST', '/v1/recall', { query: 7 }], ['POST', '/v1/recall', { query: 'nothing here', extra: 1 }],
  ['POST', '/v1/recall', { query: 'x', limit: 51, budget: 1, mode: 'fast' }], ['POST', '/v1/recall', { query: 'x', limit: '3' }], ['POST', '/v1/recall', null], ['POST', '/v1/recall', []],
  ['GET', '/v1/items/f_none'], ['GET', '/v1/items/e_none'], ['GET', '/v1/items/other'],
  ['GET', '/v1/facts'], ['GET', '/v1/facts?limit=0'], ['GET', '/v1/facts?limit=501'], ['GET', '/v1/facts?status=gone'], ['GET', '/v1/facts?limit=1.5&offset=-1'], ['GET', '/v1/facts?kind=secret'],
  ['GET', '/v1/sessions'], ['GET', '/v1/sessions?limit=x'], ['GET', '/v1/sessions/events'], ['GET', '/v1/sessions/events?platform=codex&session=none'],
  ['POST', '/v1/events', {}], ['POST', '/v1/events', { events: [] }], ['POST', '/v1/events', { events: [{ session: 's', turn: '1' }] }], ['POST', '/v1/events', { events: [{ session: '', turn: 1, user: 'x' }] }],
  ['POST', '/v1/events', { events: [{ session: 's', turn: '1', user: 'x', at: 'yesterday' }] }], ['POST', '/v1/events', { events: [{ session: 's', turn: '1', user: 'x', space: 'No such space!' }] }], ['POST', '/v1/events', { events: [{ session: 's', turn: '1', user: 'Counted once', unknown: true }] }],
  ['POST', '/v1/facts', {}], ['POST', '/v1/facts', { text: '' }], ['POST', '/v1/facts', { text: long }], ['POST', '/v1/facts', { text: 'x', kind: 'secret' }], ['POST', '/v1/facts', { text: 'x', space: 'other' }], ['POST', '/v1/facts', { text: 'x', replaces: ['f_none'] }], ['POST', '/v1/facts', { text: 'Likes tea', kind: 'preference' }],
  ['POST', '/v1/facts/f_none/archive'], ['PATCH', '/v1/facts/f_none', { text: 'x' }], ['PATCH', '/v1/facts/f_none', { text: 'x', status: 'archived' }], ['PATCH', '/v1/facts/f_none', {}], ['PATCH', '/v1/facts/f_none', { status: 'superseded' }],
  ['DELETE', '/v1/facts/f_none'], ['DELETE', '/v1/facts/f_none?sources=maybe'], ['DELETE', '/v1/events/e_none'], ['DELETE', '/v1/sessions'], ['DELETE', '/v1/sessions?platform=codex&session=none'],
  ['GET', '/v1/clients'], ['PATCH', '/v1/clients/none', { muted: true }], ['PATCH', '/v1/clients/00000000-0000-4000-8000-000000000009', { muted: true }], ['PATCH', '/v1/clients/none', { muted: 'yes' }],
  ['GET', '/v1/stats'], ['POST', '/v1/consolidate'], ['GET', '/v1/export?format=xml'], ['GET', '/v1/export'], ['GET', '/v1/export?format=markdown'],
  ['POST', '/v1/import', {}], ['POST', '/v1/import', { platform: 'chatgpt', events: [{}] }], ['POST', '/v1/import', { records: [{ type: 'other' }] }], ['POST', '/v1/import', { platform: 'chatgpt' }],
];

async function answered(who: Record<string, string>) {
  const out: Record<string, unknown> = {};
  for (const [method, path, body] of ASKS) {
    const r = await app.send(path, { method, headers: { origin, ...who, ...(body !== undefined && { 'content-type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const headers = Object.fromEntries(HEADERS.flatMap((h) => { const v = r.headers.get(h); return v === null ? [] : [[h, plain(v)]]; }));
    out[`${method} ${path}${body === undefined ? '' : ` ${JSON.stringify(body).slice(0, 120)}`}`] = [r.status, headers, inOrder(plain(await r.text())).slice(0, 1500)];
  }
  return out;
}

it('to nobody, to the person, and to their agent', async () => {
  const p = await t.person();
  const agent = await p.connect('codex');
  const reader = await p.connect('chatgpt', { channel: 'mcp', scopes: ['read'] });
  const all = { nobody: await answered({}), person: await answered({ cookie: p.cookie }), agent: await answered({ authorization: `Bearer ${agent.token}` }), 'an app that may only read': await answered({ authorization: `Bearer ${reader.token}` }) };
  await expect(`${JSON.stringify(all, null, 1)}\n`).toMatchFileSnapshot('fixtures/answers-http.json');
  expect(app.logs).toEqual([]);
});

it('to a chat that calls the tools', async () => {
  const p = await t.person();
  const calls: [string, Record<string, unknown>][] = [
    ['recall', {}], ['recall', { query: 'nothing here' }], ['recall', { query: 7 }], ['recall', { query: 'x'.repeat(5000) }], ['recall', { id: 'f_none' }], ['recall', { id: 'e_none' }], ['recall', { id: 'other' }], ['recall', { query: 'x', id: 'f_none' }], ['recall', { unknown: 1 }],
    ['remember', {}], ['remember', { text: '' }], ['remember', { text: long }], ['remember', { text: 'x', kind: 'secret' }], ['remember', { text: 'x', replaces: ['f_none'] }], ['remember', { text: 'Likes tea', kind: 'preference' }], ['remember', { text: 'Likes tea', kind: 'preference' }],
    ['recall', {}], ['recall', { query: 'tea' }], ['forget', {}], ['forget', { id: 'f_none' }], ['forget', { id: 'e_none' }], ['nothing', {}],
  ];
  const all: Record<string, unknown> = {};
  for (const scopes of [['read', 'write'], ['read'], ['write']] as const) {
    const mcp = await connectMcp(app, (await p.connect('chatgpt', { channel: 'mcp', scopes: [...scopes], name: scopes.join() })).token);
    all[`tools for ${scopes.join(' and ')}`] = (await mcp.listTools()).tools;
    const answers: unknown[] = [];
    for (const [name, args] of calls) answers.push([name, JSON.stringify(args).slice(0, 80), await mcp.callTool({ name, arguments: args }).catch((e: Error) => `throws: ${e.message}`)]);
    all[`answers for ${scopes.join(' and ')}`] = answers;
    all.instructions = mcp.getInstructions();
    await mcp.close();
  }
  await expect(`${plain(JSON.stringify(sorted(all), null, 1))}\n`).toMatchFileSnapshot('fixtures/answers-mcp.json');
});
