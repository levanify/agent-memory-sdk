/** The HTTP face: who is calling, what they sent, and which engine call answers it. No rules live here. */
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { AccessError, type People } from '@agent-access/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { matchedRoutes } from 'hono/route';
import { Schema } from 'effect';
import { dropping } from '@agent-kit/product/effect/schema';
import { type Connecting, type Me, BriefQuery, ClientChange, EventInput, FactChange, FactInput, FactsQuery, ImportInput, MemoryError, Page, RecallQuery, SessionsQuery } from '../types.js';
import { readOrThrow } from '../input.js';
import { forLog, forPerson, SORRY } from '../core/problem.js';
import type { Service } from '../core/service.js';
import { VERSION } from '../version.js';
import { callers, type Found } from './callers.js';
import { UNTOLD } from './doing.js';
import { mcpServer } from './mcp.js';

export interface HttpOptions {
  service: Service;
  /** Public address without a trailing slash, for example https://memory.example.com. */
  origin: string;
  webDir: string;
  /** Who people and agents are. The same as the service was opened with, and made for `origin` and `{origin}/mcp`. */
  people: People;
  log?: ((message: string) => void) | undefined;
}

const STATUS = { invalid: 400, unauthorized: 401, forbidden: 403, not_found: 404, conflict: 409 } as const;
const MB = 1024 * 1024;
/** Fewer than the database pool, so that one user cannot hold all of it. */
const MAX_AT_ONCE = 4;
const MAX_WAITING = 60;

type Env = { Variables: Found };

const Name = Schema.String.check(Schema.isMinCodePoints(1));
const SessionRef = dropping({ ...Page, platform: Name, session: Name });
const Turns = dropping({ events: Schema.Array(EventInput).check(Schema.isMinLength(1), Schema.isMaxLength(100)) });
type Readable = Schema.ConstraintDecoder<unknown>;

export async function createApp(o: HttpOptions): Promise<Hono<Env>> {
  const { service, people, log = () => {} } = o;
  const { connections } = service;
  const caller = callers(people, service);
  const secure = o.origin.startsWith('https://');
  const app = new Hono<Env>();

  app.onError((e, c) => {
    if (e instanceof MemoryError) return c.json({ error: { code: e.code, message: e.message } }, STATUS[e.code]);
    if (e instanceof AccessError) return c.json({ error: { code: e.code, message: e.message } }, e.status);
    if (e instanceof HTTPException) return c.json({ error: { code: 'invalid', message: e.message || 'Bad request' } }, e.status);
    // The pattern of the address, because an address can hold what somebody typed.
    log(`${c.req.method} ${matchedRoutes(c).findLast((r) => !r.path.includes('*'))?.path ?? '(other)'} failed: ${forLog(e)}`);
    return c.json({ error: { code: 'internal', message: SORRY } }, 500);
  });
  app.use(bodyLimit({ maxSize: 8 * MB }), async (c, next) => {
    await next();
    c.res.headers.set('x-content-type-options', 'nosniff');
    // The pages for signing in have a policy of their own, which their form needs.
    if (!c.res.headers.has('referrer-policy')) c.res.headers.set('referrer-policy', 'no-referrer');
    if (secure) c.res.headers.set('strict-transport-security', 'max-age=31536000');
  });

  app.get('/healthz', async (c) => {
    await service.db.admin.query('select 1');
    return c.json({ ok: true, version: VERSION });
  });

  // -- signing in and out, and where agents learn how to

  app.use(async (c, next) => await people.handle(c.req.raw) ?? next());

  // -- everything else is for somebody

  const sameOrigin = (c: Context) => {
    if (c.req.header('origin') !== o.origin && c.req.header('sec-fetch-site') !== 'same-origin') throw new MemoryError('forbidden', 'This request came from another site.');
  };
  app.use('/v1/*', async (c, next) => {
    c.header('cache-control', 'no-store');
    const agent = c.req.header('authorization') !== undefined;
    const found = agent ? await caller.agent(c.req.raw) : await caller.person(c.req.raw, c.req.query('organization'));
    if (found instanceof Response || !found) {
      const how = found?.headers.get('www-authenticate');
      return c.json({ error: { code: 'unauthorized', message: 'Sign in, or send the key of an agent.' } }, 401, how ? { 'www-authenticate': how } : {});
    }
    if (!agent && !['GET', 'HEAD'].includes(c.req.method)) sameOrigin(c);
    c.set('who', found.who);
    c.set('identity', found.identity);
    c.set('whose', found.whose);
    c.set('act', found.act);
    await inTurn(found.who.userId, next);
    return undefined;
  });
  /** One user's burst may fill a queue of its own, not the database connections everyone shares. */
  const lanes = new Map<string, { running: number; waiting: (() => void)[] }>();
  async function inTurn<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const lane = lanes.get(userId) ?? { running: 0, waiting: [] };
    lanes.set(userId, lane);
    if (lane.waiting.length >= MAX_WAITING) throw new HTTPException(429, { message: 'Too many requests at once. Try again in a moment.' });
    // Whoever finishes hands the place on, so `running` changes only when nobody is waiting.
    if (lane.running >= MAX_AT_ONCE) await new Promise<void>((go) => { lane.waiting.push(go); });
    else lane.running++;
    try { return await work(); } finally {
      const next = lane.waiting.shift();
      if (next) next();
      else if (--lane.running === 0) lanes.delete(userId);
    }
  }
  const owner = (c: Context<Env>) => {
    if (c.var.who.role !== 'owner') throw new MemoryError('forbidden', 'Only the user can do this, from the dashboard or the command line.');
    return c.var.who;
  };
  const query = <S extends Readable>(c: Context, schema: S): S['Type'] => readOrThrow(schema)(c.req.query());
  const body = async <S extends Readable>(c: Context, schema: S): Promise<S['Type']> => readOrThrow(schema)(await c.req.json().catch(() => { throw new MemoryError('invalid', 'The body must be JSON.'); }));

  app.get('/v1/me', (c) => {
    const { who: { role, channel, scopes, clientId, platform }, identity, whose } = c.var;
    return c.json({
      name: identity.person.name, person: identity.person.id, role, channel, scopes: [...scopes], clientId, platform, organization: whose.organization,
      organizations: people.kind === 'me' ? null : identity.organizations.map(({ id, name }) => ({ id, name })),
    } satisfies Me);
  });
  app.get('/v1/connecting', async (c) => { owner(c); return c.json(await people.connecting(c.var.identity) satisfies Connecting); });
  app.post('/v1/events', (c) => c.var.act(UNTOLD, async (m) => c.json(await m.ingest((await body(c, Turns)).events))));
  app.get('/v1/brief', (c) => c.var.act('recall', async (m) => c.json(await m.brief(query(c, BriefQuery)))));
  app.post('/v1/recall', (c) => c.var.act('recall', async (m) => c.json(await m.recall(await body(c, RecallQuery)))));
  app.get('/v1/items/:id', (c) => c.var.act('recall', async (m) => c.json(await m.open(c.req.param('id')))));

  app.get('/v1/facts', (c) => c.var.act('recall', async (m) => c.json(await m.facts(query(c, FactsQuery)))));
  app.post('/v1/facts', (c) => c.var.act('remember', async (m) => c.json({ fact: await m.remember(await body(c, FactInput)) })));
  app.post('/v1/facts/:id/archive', (c) => c.var.act('forget', async (m) => c.json({ fact: await m.archive(c.req.param('id')) })));
  app.patch('/v1/facts/:id', (c) => c.var.act(UNTOLD, async (m) => c.json({ fact: await m.revise(c.req.param('id'), await body(c, FactChange)) })));
  app.delete('/v1/facts/:id', (c) => c.var.act(UNTOLD, async (m) => c.json(await m.eraseFact(c.req.param('id'), c.req.query('sources') === 'true'))));

  app.get('/v1/sessions', (c) => c.var.act('recall', async (m) => c.json(await m.sessions(query(c, SessionsQuery)))));
  app.get('/v1/sessions/events', (c) => c.var.act('recall', async (m) => { const r = query(c, SessionRef); return c.json({ events: await m.session(r.platform, r.session, r) }); }));
  app.delete('/v1/sessions', (c) => c.var.act(UNTOLD, async (m) => c.json(await m.eraseEvents(query(c, SessionRef)))));
  app.delete('/v1/events/:id', (c) => c.var.act(UNTOLD, async (m) => c.json(await m.eraseEvents({ ids: [c.req.param('id')] }))));

  app.get('/v1/clients', async (c) => c.json({ clients: await connections.list(owner(c).userId) }));
  app.patch('/v1/clients/:id', async (c) => c.json({ client: await connections.update(owner(c).userId, c.req.param('id'), await body(c, ClientChange)) }));

  app.get('/v1/stats', async (c) => c.json(await service.stats(owner(c).userId)));
  app.post('/v1/consolidate', async (c) => {
    const { userId } = owner(c);
    if (!service.canDistil) throw new MemoryError('invalid', 'No model is set up. Set AGENT_MEMORY_LLM; until then memory keeps and finds every turn, but writes no facts of its own.');
    const r = await service.distil(userId).catch((e: Error) => {
      // Usually the model or its settings, and the user is the one who can fix those.
      log(`distilling failed for user ${userId}: ${forLog(e)}`);
      throw new MemoryError('conflict', forPerson(e));
    });
    if (!r) throw new MemoryError('conflict', 'Already being distilled. Try again in a minute.');
    return c.json(r);
  });

  app.get('/v1/export', (c) => c.var.act(UNTOLD, async (m) => {
    owner(c);
    const day = new Date().toISOString().slice(0, 10);
    if (c.req.query('format') === 'markdown') {
      return c.body(await m.exportMarkdown(), 200, { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="memory-${day}.md"` });
    }
    const lines = m.exportLines()[Symbol.asyncIterator]();
    const encoder = new TextEncoder();
    // Before the answer has begun, a failure can still be answered like any other.
    let first: IteratorResult<string> | undefined = await lines.next();
    const stream = new ReadableStream<Uint8Array>({
      async pull(s) {
        try {
          const n = first ?? await lines.next();
          first = undefined;
          if (n.done) s.close(); else s.enqueue(encoder.encode(n.value));
        } catch (e) {
          log(`GET /v1/export failed: ${forLog(e)}`);
          // The web server prints this one itself.
          s.error(new Error(SORRY));
        }
      },
      async cancel() { await lines.return?.(); },
    });
    return c.body(stream, 200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'content-disposition': `attachment; filename="memory-${day}.jsonl"` });
  }));
  app.post('/v1/import', (c) => c.var.act(UNTOLD, async (m) => {
    owner(c);
    const b = await body(c, ImportInput);
    const from = { platform: b.platform, space: b.space };
    const result = b.events.length ? await m.ingest(b.events, from) : { stored: 0, duplicates: 0, erased: 0 };
    const back = b.records.length ? await m.restore(b.records) : null;
    if (back) for (const k of ['stored', 'duplicates', 'erased'] as const) result[k] += back[k];
    let facts = back?.facts ?? 0;
    for (const f of b.facts) {
      try { await m.remember(f, from); facts++; } catch (e) {
        if (!(e instanceof MemoryError && e.code === 'conflict')) throw e;
        result.erased++;
      }
    }
    return c.json({ ...result, facts });
  }));
  app.all('/v1/*', () => { throw new MemoryError('not_found', 'No such address.'); });

  // -- MCP, for agents and chat apps

  app.all('/mcp', async (c) => {
    const found = await caller.agent(c.req.raw);
    if (found instanceof Response) return found;
    const { who, act } = found;
    const mcp = createMcpHandler(() => mcpServer(act, who.scopes, log), { onerror: (e) => log(`mcp: ${forLog(e)}`) });
    return inTurn(who.userId, () => mcp.fetch(c.req.raw));
  });

  // -- the dashboard: a fixed set of files, read once, so no request path ever reaches the disk

  const files = await loadWeb(o.webDir);
  app.get('/*', (c) => {
    const f = files.get(c.req.path === '/' ? '/index.html' : c.req.path);
    if (!f) return c.text('Not found', 404);
    return c.body(f.body, 200, {
      'content-type': f.type, 'cache-control': 'no-cache',
      'content-security-policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    });
  });
  return app;
}

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

async function loadWeb(dir: string): Promise<Map<string, { body: Uint8Array<ArrayBuffer>; type: string }>> {
  const files = new Map<string, { body: Uint8Array<ArrayBuffer>; type: string }>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    const name = `/${relative(dir, path).split(sep).join('/')}`;
    const type = TYPES[extname(entry.name)];
    if (entry.isFile() && type && !name.startsWith('/dev/')) files.set(name, { body: new Uint8Array(await readFile(path)), type });
  }
  return files;
}
