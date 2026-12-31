import { openAsBlob } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { People as PeopleOfPromises } from '@agent-access/client';
import { pretendPeople, type Pretend } from '@agent-access/client/testing';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { Database } from '@agent-kit/database/effect';
import { Effect, Layer } from 'effect';
import { databaseAt } from '../src/core/db.js';
import type { Distiller, Embedder } from '../src/core/models.js';
import type { Memories } from '../src/core/service.js';
import { enterAgent, enterPerson, SCOPES } from '../src/server/callers.js';
import { createApp, Service, type ServiceOptions } from '../src/runtime.js';
import { layerFrom, type People } from '@agent-access/client/effect';
import type { Scope } from '../src/types.js';
import { hostedDatabase } from './pooler.js';
import { TEMPLATE } from './template.js';

export const origin = 'http://localhost:7490';

export interface Input { writeSpace?: string; readSpaces?: string[]; channel?: 'hook' | 'mcp'; scopes?: Scope[]; name?: string }

/** Agent Access for a test, with keys that look like its keys next to the tokens of apps that signed in. */
function peopleOf(pretend: Pretend, credits: PeopleOfPromises['credits']): PeopleOfPromises {
  return {
    ...pretend, credits,
    agent: (request) => {
      const headers = new Headers(request.headers);
      headers.set('authorization', headers.get('authorization')?.replace('Bearer aak_', 'Bearer ') ?? '');
      return pretend.agent(new Request(request.url, { headers }));
    },
  };
}

/** Runs on embedded Postgres, or on a real server when TEST_DATABASE_URL is set, as the hosted service uses one. Each call gets a database of its own. */
export async function openTest({ credits = null, ...options }: Partial<ServiceOptions> & { credits?: PeopleOfPromises['credits'] } = {}) {
  const url = process.env.TEST_DATABASE_URL;
  let drop = async () => {};
  let opened: ReturnType<typeof databaseAt>;
  if (url) { const hosted = await hostedDatabase(url); drop = hosted.close; opened = databaseAt(hosted.url); }
  else opened = databaseAt('memory:', { start: await openAsBlob(TEMPLATE) });
  /** Set it, and the database fails with what this gives, or stands still until its promise ends. `null` and it works again. */
  const trouble: { inMemory: ((userId: string | undefined) => unknown) | null; everywhere: (() => unknown) | null } = { inMemory: null, everywhere: null };
  const database = Layer.effect(Database, Effect.map(Database, (db) => {
    const unless = <A, E, R>(trouble: () => unknown, work: Effect.Effect<A, E, R>) => Effect.flatMap(Effect.promise(async () => trouble()), (wrong) => (wrong ? Effect.die(wrong) : work));
    return {
      ...db, query: (text, values) => unless(() => trouble.everywhere?.(), db.query(text, values)),
      transaction: (work, options) => unless(() => trouble.inMemory?.(options?.as?.settings['app.user_id']), db.transaction(work, options)),
    } satisfies Database['Service'];
  })).pipe(Layer.provide(opened));
  /** Who there is: change it here, and the service sees it. */
  const pretend = pretendPeople({ origin, resource: `${origin}/mcp`, scopes: SCOPES });
  const people = peopleOf(pretend, credits);
  const service = await Service.open({ people, ...options, database });
  /** Whoever sent it, as the server finds out. */
  const enter = <A, E>(work: Effect.Effect<A, E, Memories | Database | People>) => service.bridge.run(work.pipe(Effect.provide(layerFrom(people, SCOPES))));

  const person = async (name = 'Ada', ...organizations: string[]) => {
    const { id, cookie } = pretend.person(name, ...organizations);
    /** What they have in one organization, or alone. */
    const at = async (organization: string | null) => {
      const { who } = await enter(enterPerson(new Request(origin, { headers: { cookie } }), organization ?? undefined));
      return {
        userId: who.userId,
        owner: service.memory(who),
        connect: async (platform: string, { channel = 'hook', scopes, name: called = platform, writeSpace, readSpaces }: Input = {}) => {
          const allowed = pretend.allow(id, { name: called, organization, ...(scopes && { scopes }) });
          const token = channel === 'hook' ? `aak_${allowed}` : allowed;
          const again = async () => {
            const { who } = await enter(enterAgent(new Request(origin, { headers: { authorization: `Bearer ${token}`, 'agent-memory-platform': platform } })).pipe(
              Effect.catchTag('Respond', ({ response }) => Effect.die(new Error(`The agent was sent to sign in (${response.status}).`)))));
            return who;
          };
          const { clientId } = await again();
          const client = await service.connections.update(who.userId, clientId, { writeSpace, readSpaces: readSpaces ?? (writeSpace ? [writeSpace] : undefined) });
          return { client, token, memory: service.memory(await again()), again: async () => service.memory(await again()) };
        },
      };
    };
    return { id, cookie, at, ...await at(null) };
  };
  return { service, people, pretend, person, trouble, close: async () => { await service.close(); await drop(); } };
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
