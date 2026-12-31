/** Runs the server until it is told to stop. Settings come from the environment; see docs/self-hosting.md. */
import { serve } from '@hono/node-server';
import { type People, readPeople } from '@agent-access/client';
import { fileURLToPath } from 'node:url';
import { crossEncoder } from '../core/cross-encoder.js';
import { DEFAULT_PRICE } from '../core/distill.js';
import { DEFAULT_MONTHLY_TOKENS, Service } from '../core/service.js';
import { SCOPES } from './callers.js';
import { createApp } from './http.js';
import { WHO_DECIDES } from './who-decides.js';

export interface ServerSettings {
  database: string;
  pool?: number | undefined;
  port: number;
  host: string;
  origin: string;
  llm?: string | undefined;
  embed?: string | undefined;
  /** Where the reranker is kept; unset when it is off. */
  rerankFolder?: string | undefined;
  monthlyTokenLimit: number | null;
  /** Credits for a million model tokens. */
  price: { input: number; output: number };
  people: People;
}

export const DEFAULT_PORT = 7490;

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const isLoopback = (host: string): boolean => LOOPBACK.has(host.replace(/^\[|\]$/g, ''));

/** `ownerKey` gives the key of whoever runs this on their own computer, where nobody else is to be told apart. */
export function settingsFromEnv(env: NodeJS.ProcessEnv, defaults: { database: string; models: string; ownerKey: () => string }): ServerSettings {
  const port = number(env, 'PORT') ?? DEFAULT_PORT;
  const host = env.HOST || '127.0.0.1';
  const origin = new URL(env.AGENT_MEMORY_ORIGIN || `http://127.0.0.1:${port}`);
  const alone = isLoopback(host) && isLoopback(origin.hostname);
  if (origin.protocol !== 'https:' && !isLoopback(origin.hostname)) throw new Error(`AGENT_MEMORY_ORIGIN must start with https://, not "${origin.origin}". Keys and conversations would cross the network in the open.`);
  const whoDecides = WHO_DECIDES.some((name) => env[name]);
  if (!whoDecides && !alone) throw new Error('Say who may use this server: set AGENT_ACCESS_URL, AGENT_ACCESS_ID and AGENT_ACCESS_SECRET for several people, or OWNER_KEY for yourself alone. See docs/self-hosting.md.');
  const limit = env.AGENT_MEMORY_MONTHLY_TOKENS;
  return {
    database: env.AGENT_MEMORY_DATABASE_URL || defaults.database, pool: number(env, 'AGENT_MEMORY_DB_POOL', 1),
    port, host, origin: origin.origin,
    llm: env.AGENT_MEMORY_LLM || undefined, embed: env.AGENT_MEMORY_EMBED || undefined,
    rerankFolder: onOrOff(env, 'AGENT_MEMORY_RERANK') ? env.AGENT_MEMORY_MODELS || defaults.models : undefined,
    monthlyTokenLimit: limit === 'none' ? null : number(env, 'AGENT_MEMORY_MONTHLY_TOKENS') ?? DEFAULT_MONTHLY_TOKENS,
    price: price(env.AGENT_MEMORY_CREDITS),
    people: readPeople(whoDecides ? env : { OWNER_KEY: defaults.ownerKey() }, { project: 'memory', origin: origin.origin, resource: `${origin.origin}/mcp`, scopes: SCOPES }),
  };
}

const log = (message: string) => console.error(`${new Date().toISOString()} ${message}`);

/** `ready` runs once the database is open. */
export async function runServer(s: ServerSettings, ready: () => void = () => {}): Promise<void> {
  // Take the port first: a second copy leaves at once, and callers wait for the database instead of failing.
  let open!: (app: Awaited<ReturnType<typeof createApp>>) => void;
  const app = new Promise<Awaited<ReturnType<typeof createApp>>>((resolve) => { open = resolve; });
  const server = await new Promise<ReturnType<typeof serve>>((resolve, reject) => {
    const x = serve({ fetch: async (request, env) => (await app).fetch(request, env), port: s.port, hostname: s.host }, () => resolve(x));
    x.once('error', (e: NodeJS.ErrnoException) => reject(e.code === 'EADDRINUSE' ? new Error(`Port ${s.port} is in use. Is agent-memory already running?`) : e));
  });
  const service = await Service.open({ database: s.database, pool: s.pool, distiller: s.llm, embedder: s.embed, reranker: s.rerankFolder ? crossEncoder(s.rerankFolder, log) : undefined, monthlyTokenLimit: s.monthlyTokenLimit, price: s.price, people: s.people })
    .then(async (x) => {
      open(await createApp({ service: x, origin: s.origin, webDir: fileURLToPath(new URL('../../web', import.meta.url)), people: s.people, log }));
      return x;
    })
    // The open port would keep the process alive, and whatever watches over it would not start it again.
    .catch((e: Error) => { log(`could not start: ${e.message}`); process.exit(1); });
  service.startWorker(log);
  ready();
  log(`agent-memory is running at ${s.origin} (listening on ${s.host}:${s.port}; distilling: ${s.llm ?? 'off'}; search by meaning: ${s.embed ?? 'built in'}; reranking: ${s.rerankFolder ? 'on' : 'off'}; people: ${{ access: 'Agent Access', me: 'one, with the owner key', host: 'from the host app' }[s.people.kind]})`);

  await new Promise<void>((resolve) => { for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => resolve()); });
  log('stopping');
  server.close();
  if ('closeIdleConnections' in server) server.closeIdleConnections();
  // A model call can take minutes. Its lease runs out by itself, so there is no need to wait for it.
  await Promise.race([Promise.all([service.close(), s.people.recorded()]), new Promise((r) => setTimeout(r, 8000))]);
  process.exit(0);
}

/** Such as "100/500": for a million tokens in, and out. */
function price(value: string | undefined): ServerSettings['price'] {
  if (!value) return DEFAULT_PRICE;
  const [, input, output] = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(value) ?? [];
  if (!input || !output) throw new Error(`AGENT_MEMORY_CREDITS must be two numbers such as 100/500, not "${value}".`);
  return { input: Number(input), output: Number(output) };
}
function onOrOff(env: NodeJS.ProcessEnv, name: string): boolean {
  const value = env[name] || 'off';
  if (value !== 'on' && value !== 'off') throw new Error(`${name} must be "on" or "off", not "${value}".`);
  return value === 'on';
}
function number(env: NodeJS.ProcessEnv, name: string, least = 0): number | undefined {
  if (!env[name]) return undefined;
  const n = Number(env[name]);
  if (!Number.isInteger(n) || n < least) throw new Error(`${name} must be a whole number${least ? ` from ${least}` : ''}, not "${env[name]}".`);
  return n;
}
