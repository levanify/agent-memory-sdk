/** Nothing of a memory gets into the log of the server, into an error or into what Agent Access is told, whatever goes wrong. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Embedder } from '../src/core/models.js';
import type { Db } from '../src/core/db.js';
import { connectMcp, openApp, openTest, origin, type App } from './helpers.js';

/** The words of a memory. A database, a model and a parser all like to repeat what they could not handle. */
const SECRET = 'zebedee-7781';
const repeats = () => Object.assign(new Error(`could not read "My code is ${SECRET}"\n    at "${SECRET}" near the end`), { name: 'DatabaseError', code: '22P02' });

let app: App;
let t: Awaited<ReturnType<typeof openTest>>;
let embed: Embedder['embed'];
beforeEach(async () => {
  embed = async (texts) => texts.map(() => [1, 0]);
  t = await openTest({ distiller: { name: 'model', complete: async () => { throw repeats(); } }, embedder: { name: 'vectors', embed: (texts) => embed(texts) } });
  app = await openApp(t);
});
afterEach(() => t.close());

/** From here on the database fails for whoever asks about their memory. */
const breakDatabase = () => { t.service.db.asUser = (() => Promise.reject(repeats())) satisfies Db['asUser']; };

it('a failing database leaves its kind in the log, and not what it says', async () => {
  const p = await t.person();
  const { token } = await p.connect('codex');
  const mcp = await connectMcp(app, token);
  breakDatabase();
  const answers = [
    await app.send(`/v1/items/${SECRET}`, { headers: { cookie: p.cookie } }).then((r) => r.text()),
    JSON.stringify(await mcp.callTool({ name: 'remember', arguments: { text: `My code is ${SECRET}` } })),
    JSON.stringify(await mcp.callTool({ name: 'recall', arguments: { query: SECRET } })),
  ];
  await mcp.close();
  for (const answer of answers) {
    expect(answer).toContain('Something went wrong on the server.');
    expect(answer).not.toContain(SECRET);
  }
  expect(app.logs).toHaveLength(3);
  for (const line of app.logs) expect(line).toMatch(/failed: DatabaseError 22P02/);
  expect(app.logs[0]).toContain('GET /v1/items/:id');
  expect(app.logs.join()).not.toContain(SECRET);
});

it('a body that is not JSON is not repeated', async () => {
  const p = await t.person();
  const { token } = await p.connect('codex');
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  for (const path of ['/mcp', '/v1/facts']) {
    const response = await app.send(path, { method: 'POST', headers, body: `{"text": ${SECRET}` });
    expect(response.status, path).toBe(400);
    expect(await response.text(), path).not.toContain(SECRET);
  }
  expect(app.logs.join()).not.toContain(SECRET);
});

it('a model that repeats a conversation does so to its person only', async () => {
  const p = await t.person();
  await p.owner.ingest([{ session: 's', turn: '1', user: `My code is ${SECRET}`, assistant: 'ok' }]);
  embed = async () => { throw repeats(); };
  const log: string[] = [];
  const answer = await app.send('/v1/consolidate', { method: 'POST', headers: { cookie: p.cookie, origin } });
  expect(answer.status).toBe(409);
  // As if a day had passed, so that the work in the background takes it up.
  await t.service.db.admin.query(`update events set received_at = now() - interval '2 days'`);
  await t.service.db.admin.query('update distilling set retry_at = null');
  await t.service.tick((line) => log.push(line));
  expect(log).toEqual([expect.stringMatching(/^embedding failed, will retry: vectors failed \(DatabaseError 22P02\)$/), expect.stringMatching(/^distilling failed .* model failed \(DatabaseError 22P02\)$/)]);
  expect(app.logs).toEqual([expect.stringMatching(/^distilling failed .* model failed \(DatabaseError 22P02\)$/)]);
});
