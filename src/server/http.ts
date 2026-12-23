/** The HTTP face: who is calling, what they sent, and which engine call answers it. No rules live here. */
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { createMcpHandler, type AuthInfo } from '@modelcontextprotocol/server';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { ClientInput, EventInput, FactInput, FactKind, FactStatus, MemoryError, SavedRecord, SpaceName } from '../types.js';
import type { Principal } from '../core/accounts.js';
import type { Memory } from '../core/engine.js';
import type { Service } from '../core/service.js';
import { VERSION } from '../version.js';
import { mcpServer } from './mcp.js';
import { bearerChallenge, createOAuth, type OAuthOptions } from './oauth.js';

export interface HttpOptions {
  service: Service;
  /** Public address without a trailing slash, for example https://memory.example.com. */
  origin: string;
  webDir: string;
  oidc?: OAuthOptions['oidc'];
  /** Let anyone who passes OIDC sign-in get an account. */
  openRegistration?: boolean;
  /** Header in which a trusted proxy gives the caller's address. Unset: use the socket. */
  addressHeader?: string;
  log?: (message: string) => void;
}

const STATUS = { invalid: 400, unauthorized: 401, forbidden: 403, not_found: 404, conflict: 409 } as const;
const COOKIE = 'agent_memory';
const MB = 1024 * 1024;
/** Fewer than the database pool, so that one user cannot hold all of it. */
const MAX_AT_ONCE = 4;
const MAX_WAITING = 60;

type Env = { Variables: { who: Principal & { viaCookie: boolean }; memory: Memory } };

const Page = { limit: z.coerce.number().int().min(1).max(500).optional(), offset: z.coerce.number().int().min(0).optional() };
const FactsQuery = z.object({ status: FactStatus.optional(), kind: FactKind.optional(), space: SpaceName.optional(), project: z.string().optional(), q: z.string().optional(), ...Page });
const SessionsQuery = z.object({ platform: z.string().optional(), space: SpaceName.optional(), ...Page });
const SessionRef = z.object({ platform: z.string().min(1), session: z.string().min(1), ...Page });
const Revision = z.object({ text: z.string().optional(), kind: FactKind.optional(), project: z.string().trim().min(1).max(200).nullable().optional(), status: z.enum(['active', 'archived']).optional() });
const ClientChange = z.object({ name: z.string().trim().min(1).max(80).optional(), writeSpace: SpaceName.optional(), readSpaces: z.array(SpaceName).min(1).max(20).optional(), muted: z.boolean().optional() });
const Import = z.object({ platform: z.string().trim().min(1).max(200), space: SpaceName.optional(), events: z.array(EventInput).max(100).default([]), facts: z.array(FactInput).max(500).default([]), records: z.array(SavedRecord).max(500).default([]) });

export async function createApp(o: HttpOptions): Promise<Hono<Env>> {
  const { service } = o;
  const { accounts } = service;
  const secure = o.origin.startsWith('https://');
  const app = new Hono<Env>();

  app.onError((e, c) => {
    if (e instanceof MemoryError) return c.json({ error: { code: e.code, message: e.message } }, STATUS[e.code]);
    if (e instanceof z.ZodError) return c.json({ error: { code: 'invalid', message: e.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') } }, 400);
    if (e instanceof HTTPException) return c.json({ error: { code: 'invalid', message: e.message || 'Bad request' } }, e.status);
    o.log?.(`${c.req.method} ${c.req.path} failed: ${e.stack ?? e.message}`);
    return c.json({ error: { code: 'internal', message: 'Something went wrong on the server.' } }, 500);
  });
  app.use(bodyLimit({ maxSize: 8 * MB }), async (c, next) => {
    await next();
    c.res.headers.set('x-content-type-options', 'nosniff');
    c.res.headers.set('referrer-policy', 'no-referrer');
    if (secure) c.res.headers.set('strict-transport-security', 'max-age=31536000');
  });

  app.get('/healthz', async (c) => {
    await service.db.admin.query('select 1');
    return c.json({ ok: true, version: VERSION });
  });

  // -- signing in to the dashboard

  const attempts = new Map<string, { n: number; until: number }>();
  const address = (c: Context) => (o.addressHeader && c.req.header(o.addressHeader)?.split(',').at(-1)?.trim())
    || (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress || 'unknown';
  /** Owner keys are 256 random bits, so this is about load, not guessing. */
  const slowDown = (key: string) => {
    const now = Date.now();
    if (attempts.size > 10_000) attempts.clear();
    const a = attempts.get(key);
    if (!a || a.until < now) attempts.set(key, { n: 1, until: now + 60_000 });
    else if (++a.n > 20) throw new HTTPException(429, { message: 'Too many attempts. Wait a minute.' });
  };
  const sameOrigin = (c: Context) => {
    if (c.req.header('origin') !== o.origin && c.req.header('sec-fetch-site') !== 'same-origin') throw new MemoryError('forbidden', 'This request came from another site.');
  };
  app.post('/v1/login', async (c) => {
    sameOrigin(c);
    slowDown(address(c));
    const { key } = z.object({ key: z.string().trim().min(1).max(200) }).parse(await c.req.json());
    const user = await accounts.userByOwnerKey(key);
    if (!user) throw new MemoryError('unauthorized', 'That key is not right.');
    const s = await accounts.ownerSession(user.userId, 'dashboard');
    setCookie(c, COOKIE, s.token, { httpOnly: true, sameSite: 'Strict', secure, path: '/', expires: s.expiresAt });
    return c.json({ name: user.name, role: 'owner' });
  });
  app.post('/v1/logout', async (c) => {
    sameOrigin(c);
    const token = getCookie(c, COOKIE);
    if (token) await accounts.endSession(token);
    deleteCookie(c, COOKIE, { path: '/', secure });
    return c.json({ ok: true });
  });

  // -- everything else needs a token

  app.use('/v1/*', async (c, next) => {
    const header = c.req.header('authorization');
    const bearer = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
    const cookie = bearer ? undefined : getCookie(c, COOKIE);
    const token = bearer ?? cookie;
    const who = token ? await accounts.principal(token) : null;
    // A token a chat app got through OAuth is for the MCP endpoint only, and a dashboard session only for its cookie.
    if (!who || who.kind === 'access' || (who.kind === 'session') !== (cookie !== undefined)) throw new MemoryError('unauthorized', 'Sign in, or send a valid token.');
    if (cookie && !['GET', 'HEAD'].includes(c.req.method)) sameOrigin(c);
    c.set('who', { ...who, viaCookie: cookie !== undefined });
    c.set('memory', service.memory(who));
    c.header('cache-control', 'no-store');
    await inTurn(who.userId, next);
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
  const query = <T extends z.ZodType>(c: Context, schema: T): z.output<T> => schema.parse(c.req.query());
  const body = async <T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> => schema.parse(await c.req.json().catch(() => { throw new MemoryError('invalid', 'The body must be JSON.'); }));

  app.get('/v1/me', async (c) => c.json({ name: await accounts.userName(c.var.who.userId), role: c.var.who.role, clientId: c.var.who.clientId }));
  app.post('/v1/events', async (c) => c.json(await c.var.memory.ingest((await body(c, z.object({ events: z.array(EventInput).min(1).max(100) }))).events)));
  app.get('/v1/brief', async (c) => c.json(await c.var.memory.brief(c.req.query() as never)));
  app.post('/v1/recall', async (c) => c.json(await c.var.memory.recall(await body(c, z.any()))));
  app.get('/v1/items/:id', async (c) => c.json(await c.var.memory.open(c.req.param('id'))));

  app.get('/v1/facts', async (c) => c.json(await c.var.memory.facts(query(c, FactsQuery))));
  app.post('/v1/facts', async (c) => c.json({ fact: await c.var.memory.remember(await body(c, z.any())) }));
  app.post('/v1/facts/:id/archive', async (c) => c.json({ fact: await c.var.memory.archive(c.req.param('id')) }));
  app.patch('/v1/facts/:id', async (c) => c.json({ fact: await c.var.memory.revise(c.req.param('id'), await body(c, Revision)) }));
  app.delete('/v1/facts/:id', async (c) => c.json(await c.var.memory.eraseFact(c.req.param('id'), c.req.query('sources') === 'true')));

  app.get('/v1/sessions', async (c) => c.json(await c.var.memory.sessions(query(c, SessionsQuery))));
  app.get('/v1/sessions/events', async (c) => { const r = query(c, SessionRef); return c.json({ events: await c.var.memory.session(r.platform, r.session, r) }); });
  app.delete('/v1/sessions', async (c) => c.json(await c.var.memory.eraseEvents(query(c, SessionRef))));
  app.delete('/v1/events/:id', async (c) => c.json(await c.var.memory.eraseEvents({ ids: [c.req.param('id')] })));

  app.get('/v1/clients', async (c) => c.json({ clients: await accounts.listClients(owner(c).userId) }));
  app.post('/v1/clients', async (c) => c.json(await accounts.addClient(owner(c).userId, await body(c, ClientInput))));
  app.patch('/v1/clients/:id', async (c) => c.json({ client: await accounts.updateClient(owner(c).userId, c.req.param('id'), await body(c, ClientChange)) }));
  app.delete('/v1/clients/:id', async (c) => c.json({ client: await accounts.updateClient(owner(c).userId, c.req.param('id'), { revoked: true }) }));

  app.get('/v1/stats', async (c) => c.json(await service.stats(owner(c).userId)));
  app.post('/v1/consolidate', async (c) => {
    const { userId } = owner(c);
    if (!service.canDistil) throw new MemoryError('invalid', 'No model is set up. Set AGENT_MEMORY_LLM; until then memory keeps and finds every turn, but writes no facts of its own.');
    const r = await service.distil(userId).catch((e: Error) => { throw new MemoryError('conflict', e.message); });
    if (!r) throw new MemoryError('conflict', 'Already being distilled. Try again in a minute.');
    return c.json(r);
  });

  app.get('/v1/export', async (c) => {
    owner(c);
    const day = new Date().toISOString().slice(0, 10);
    if (c.req.query('format') === 'markdown') {
      return c.body(await c.var.memory.exportMarkdown(), 200, { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="memory-${day}.md"` });
    }
    const lines = c.var.memory.exportLines()[Symbol.asyncIterator]();
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async pull(s) { const n = await lines.next(); if (n.done) s.close(); else s.enqueue(encoder.encode(n.value)); },
      async cancel() { await lines.return?.(); },
    });
    return c.body(stream, 200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'content-disposition': `attachment; filename="memory-${day}.jsonl"` });
  });
  app.post('/v1/import', async (c) => {
    owner(c);
    const b = await body(c, Import);
    const from = { platform: b.platform, space: b.space };
    const result = b.events.length ? await c.var.memory.ingest(b.events, from) : { stored: 0, duplicates: 0, erased: 0 };
    const back = b.records.length ? await c.var.memory.restore(b.records) : null;
    if (back) for (const k of ['stored', 'duplicates', 'erased'] as const) result[k] += back[k];
    let facts = back?.facts ?? 0;
    for (const f of b.facts) {
      try { await c.var.memory.remember(f, from); facts++; } catch (e) {
        if (!(e instanceof MemoryError && e.code === 'conflict')) throw e;
        result.erased++;
      }
    }
    return c.json({ ...result, facts });
  });
  app.all('/v1/*', () => { throw new MemoryError('not_found', 'No such address.'); });

  // -- MCP, for agents and chat apps

  const resource = `${o.origin}/mcp`;
  const mcp = createMcpHandler(({ authInfo }) => mcpServer(service.memory(authInfo!.extra!.who as Principal)), { onerror: (e) => o.log?.(`mcp: ${e.message}`) });
  app.all('/mcp', async (c) => {
    const token = c.req.header('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
    const who = token ? await accounts.principal(token) : null;
    if (!who || (who.resource !== null && who.resource !== resource)) {
      return c.json({ error: { code: 'unauthorized', message: 'Sign in to connect.' } }, 401, { 'www-authenticate': bearerChallenge(o.origin, token ? 'invalid_token' : undefined) });
    }
    const authInfo: AuthInfo = { token: token!, clientId: who.appId ?? who.clientId, scopes: ['memory'], extra: { who } };
    return inTurn(who.userId, () => mcp.fetch(c.req.raw, { authInfo }));
  });

  app.route('/', createOAuth({
    origin: o.origin, oidc: o.oidc, clientAddress: address,
    store: Object.assign(Object.create(accounts) as typeof accounts, {
      userByIdentity: (id: Parameters<typeof accounts.userByIdentity>[0]) => accounts.userByIdentity(id, o.openRegistration ?? false),
    }),
  }));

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
