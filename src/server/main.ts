/** Runs the server until it is told to stop. Settings come from the environment; see docs/self-hosting.md. */
import { serve } from '@hono/node-server';
import { fileURLToPath } from 'node:url';
import { crossEncoder } from '../core/cross-encoder.js';
import { DEFAULT_MONTHLY_TOKENS, Service } from '../core/service.js';
import type { OidcConfig } from './oauth/types.js';
import { createApp } from './http.js';

export interface ServerSettings {
  database: string;
  port: number;
  host: string;
  origin: string;
  llm?: string;
  embed?: string;
  /** Where the reranker is kept; unset when it is off. */
  rerankFolder?: string;
  monthlyTokenLimit: number | null;
  oidc?: OidcConfig;
  openRegistration: boolean;
  addressHeader?: string;
}

export const DEFAULT_PORT = 7490;

export function settingsFromEnv(env: NodeJS.ProcessEnv, defaults: { database: string; models: string }): ServerSettings {
  const port = number(env, 'PORT') ?? DEFAULT_PORT;
  const oidc = env.AGENT_MEMORY_OIDC_ISSUER ? {
    issuer: env.AGENT_MEMORY_OIDC_ISSUER,
    clientId: required(env, 'AGENT_MEMORY_OIDC_CLIENT_ID'),
    clientSecret: required(env, 'AGENT_MEMORY_OIDC_CLIENT_SECRET'),
    allowedDomains: env.AGENT_MEMORY_OIDC_DOMAINS?.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean),
    trustEmail: env.AGENT_MEMORY_OIDC_TRUST_EMAIL === '1',
    label: env.AGENT_MEMORY_OIDC_LABEL,
  } : undefined;
  const limit = env.AGENT_MEMORY_MONTHLY_TOKENS;
  const openRegistration = env.AGENT_MEMORY_OPEN_REGISTRATION === '1';
  // With a public provider such as Google this would let the whole world in, so it has to be said twice.
  if (openRegistration && !oidc?.allowedDomains?.length && env.AGENT_MEMORY_OIDC_ANYONE !== '1') {
    throw new Error('AGENT_MEMORY_OPEN_REGISTRATION=1 needs AGENT_MEMORY_OIDC_DOMAINS, or AGENT_MEMORY_OIDC_ANYONE=1 to let in everyone the provider knows.');
  }
  return {
    database: env.AGENT_MEMORY_DATABASE_URL || defaults.database,
    port, host: env.HOST || '127.0.0.1',
    origin: new URL(env.AGENT_MEMORY_ORIGIN || `http://127.0.0.1:${port}`).origin,
    llm: env.AGENT_MEMORY_LLM || undefined, embed: env.AGENT_MEMORY_EMBED || undefined,
    rerankFolder: onOrOff(env, 'AGENT_MEMORY_RERANK') ? env.AGENT_MEMORY_MODELS || defaults.models : undefined,
    monthlyTokenLimit: limit === 'none' ? null : number(env, 'AGENT_MEMORY_MONTHLY_TOKENS') ?? DEFAULT_MONTHLY_TOKENS,
    oidc, openRegistration, addressHeader: env.AGENT_MEMORY_ADDRESS_HEADER || undefined,
  };
}

const log = (message: string) => console.error(`${new Date().toISOString()} ${message}`);

/** `ready` runs once the database is open and before any request is answered. */
export async function runServer(s: ServerSettings, ready: (service: Service) => Promise<void> = async () => {}): Promise<void> {
  // Take the port first: a second copy leaves at once, and callers wait for the database instead of failing.
  let open!: (app: Awaited<ReturnType<typeof createApp>>) => void;
  const app = new Promise<Awaited<ReturnType<typeof createApp>>>((resolve) => { open = resolve; });
  const server = await new Promise<ReturnType<typeof serve>>((resolve, reject) => {
    const x = serve({ fetch: async (request, env) => (await app).fetch(request, env), port: s.port, hostname: s.host }, () => resolve(x));
    x.once('error', (e: NodeJS.ErrnoException) => reject(e.code === 'EADDRINUSE' ? new Error(`Port ${s.port} is in use. Is agent-memory already running?`) : e));
  });
  const service = await Service.open({ database: s.database, distiller: s.llm, embedder: s.embed, reranker: s.rerankFolder ? crossEncoder(s.rerankFolder, log) : undefined, monthlyTokenLimit: s.monthlyTokenLimit })
    .then(async (x) => {
      await ready(x);
      open(await createApp({ service: x, origin: s.origin, webDir: fileURLToPath(new URL('../../web', import.meta.url)), oidc: s.oidc, openRegistration: s.openRegistration, addressHeader: s.addressHeader, log }));
      return x;
    })
    // The open port would keep the process alive, and whatever watches over it would not start it again.
    .catch((e: Error) => { log(`could not start: ${e.message}`); process.exit(1); });
  service.startWorker(log);
  log(`agent-memory is running at ${s.origin} (listening on ${s.host}:${s.port}; distilling: ${s.llm ?? 'off'}; search by meaning: ${s.embed ?? 'built in'}; reranking: ${s.rerankFolder ? 'on' : 'off'})`);
  if (s.host !== '127.0.0.1' && s.origin.startsWith('http://') && !/\/\/(localhost|127\.)/.test(s.origin)) log('warning: AGENT_MEMORY_ORIGIN is not https. Tokens would cross the network in the clear.');

  await new Promise<void>((resolve) => { for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => resolve()); });
  log('stopping');
  server.close();
  if ('closeIdleConnections' in server) server.closeIdleConnections();
  // A model call can take minutes. Its lease runs out by itself, so there is no need to wait for it.
  await Promise.race([service.close(), new Promise((r) => setTimeout(r, 8000))]);
  process.exit(0);
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  if (!env[name]) throw new Error(`${name} is not set.`);
  return env[name];
}
function onOrOff(env: NodeJS.ProcessEnv, name: string): boolean {
  const value = env[name] || 'off';
  if (value !== 'on' && value !== 'off') throw new Error(`${name} must be "on" or "off", not "${value}".`);
  return value === 'on';
}
function number(env: NodeJS.ProcessEnv, name: string): number | undefined {
  if (!env[name]) return undefined;
  const n = Number(env[name]);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number, not "${env[name]}".`);
  return n;
}
