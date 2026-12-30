import { randomBytes } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { People } from '@agent-access/client';
import { pretendPeople, type Pretend } from '@agent-access/client/testing';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import pg from 'pg';
import { openDb, type Db } from '../src/core/db.js';
import type { Distiller, Embedder } from '../src/core/models.js';
import { Service, type ServiceOptions } from '../src/core/service.js';
import { callers, SCOPES } from '../src/server/callers.js';
import { createApp } from '../src/server/http.js';
import type { Scope } from '../src/types.js';
import { TEMPLATE } from './template.js';

export const origin = 'http://localhost:7490';

export interface Input { writeSpace?: string; readSpaces?: string[]; channel?: 'hook' | 'mcp'; scopes?: Scope[]; name?: string }

/** Agent Access for a test, with keys that look like its keys next to the tokens of apps that signed in. */
function peopleOf(pretend: Pretend, credits: People['credits']): People {
  return {
    ...pretend, credits,
    agent: (request) => {
      const headers = new Headers(request.headers);
      headers.set('authorization', headers.get('authorization')?.replace('Bearer aak_', 'Bearer ') ?? '');
      return pretend.agent(new Request(request.url, { headers }));
    },
  };
}

/** Runs on embedded Postgres, or on a real server when TEST_DATABASE_URL is set. Each call gets a database of its own. */
export async function openTest({ credits = null, ...options }: Partial<ServiceOptions> & { credits?: People['credits'] } = {}) {
  const url = process.env.TEST_DATABASE_URL;
  let database: string | Db;
  let drop = async () => {};
  if (url) {
    const name = `test_${randomBytes(6).toString('hex')}`;
    const admin = async (sql: string) => { const c = new pg.Client(url); await c.connect(); await c.query(sql).finally(() => c.end()); };
    await admin(`create database ${name}`);
    database = Object.assign(new URL(url), { pathname: `/${name}` }).href;
    drop = () => admin(`drop database ${name} with (force)`);
  } else database = await openDb('memory:', await openAsBlob(TEMPLATE));
  /** Who there is: change it here, and the service sees it. */
  const pretend = pretendPeople({ origin, resource: `${origin}/mcp`, scopes: SCOPES });
  const people = peopleOf(pretend, credits);
  const service = await Service.open({ people, ...options, database });
  const caller = callers(people, service.connections);

  const person = async (name = 'Ada', ...organizations: string[]) => {
    const { id, cookie } = pretend.person(name, ...organizations);
    /** What they have in one organization, or alone. */
    const at = async (organization: string | null) => {
      const { who } = (await caller.person(new Request(origin, { headers: { cookie } }), organization ?? undefined))!;
      return {
        userId: who.userId,
        owner: service.memory(who),
        connect: async (platform: string, { channel = 'hook', scopes, name: called = platform, writeSpace, readSpaces }: Input = {}) => {
          const allowed = pretend.allow(id, { name: called, organization, ...(scopes && { scopes }) });
          const token = channel === 'hook' ? `aak_${allowed}` : allowed;
          const again = async () => {
            const found = await caller.agent(new Request(origin, { headers: { authorization: `Bearer ${token}`, 'agent-memory-platform': platform } }));
            if (found instanceof Response) throw new Error(`The agent was sent to sign in (${found.status}).`);
            return found.who;
          };
          const { clientId } = await again();
          const client = await service.connections.update(who.userId, clientId, { writeSpace, readSpaces: readSpaces ?? (writeSpace ? [writeSpace] : undefined) });
          return { client, token, memory: service.memory(await again()), again: async () => service.memory(await again()) };
        },
      };
    };
    return { id, cookie, at, ...await at(null) };
  };
  return { service, people, pretend, person, close: async () => { await service.close(); await drop(); } };
}

/** The server over HTTP, without a port. */
export async function openApp({ service, people }: Pick<Awaited<ReturnType<typeof openTest>>, 'service' | 'people'>) {
  const logs: string[] = [];
  const app = await createApp({ service, people, origin, webDir: fileURLToPath(new URL('../web', import.meta.url)), log: (line) => logs.push(line) });
  return {
    app, logs,
    send: async (path: string, init?: RequestInit): Promise<Response> => app.request(`${origin}${path}`, init),
    /** For a client that takes the place of `fetch`. */
    fetch: (async (url: string | URL | Request, init?: RequestInit) => app.request(url instanceof URL ? url.href : url, init)) as typeof fetch,
  };
}
export type App = Awaited<ReturnType<typeof openApp>>;

export async function connectMcp(app: App, token: string, headers: Record<string, string> = {}): Promise<Client> {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { fetch: app.fetch, requestInit: { headers: { authorization: `Bearer ${token}`, ...headers } } }));
  return client;
}

export type Answered = { facts?: object[]; outdated?: object[]; said_again?: number[] };
export const fact = (text: string, turns: number[], more: object = {}) => ({ text, kind: 'note', only_this_project: false, quote: '', turns, since: null, replaces: [], ...more });

/** A model that answers from a script and keeps what it was asked. */
export function scripted(...answers: (Answered | Error | ((prompt: string) => Answered | Promise<Answered>))[]): Distiller & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    name: 'scripted', prompts,
    complete: async ({ user }) => {
      prompts.push(user);
      const next = answers.shift() ?? {};
      if (next instanceof Error) throw next;
      const answer = typeof next === 'function' ? await next(user) : next;
      return { json: { facts: [], outdated: [], said_again: [], ...answer }, inputTokens: 1000, outputTokens: 100 };
    },
  };
}

/** Meaning as a bag of topics, enough to show that search by meaning finds what words cannot. */
export const topics: Embedder = {
  name: 'topics',
  embed: async (texts) => texts.map((t) => [/dog|puppy|pet|labrador/i, /car|vehicle|drive/i, /food|lunch|pizza/i].map((r) => (r.test(t) ? 1 : 0.01))),
};
