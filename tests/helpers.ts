import { randomBytes } from 'node:crypto';
import pg from 'pg';
import type { Distiller, Embedder } from '../src/core/models.js';
import { Service, type ServiceOptions } from '../src/core/service.js';
import type { ClientInput } from '../src/types.js';

/** Runs on embedded Postgres, or on a real server when TEST_DATABASE_URL is set. Each call gets a database of its own. */
export async function openTest(options: Partial<ServiceOptions> = {}) {
  const url = process.env.TEST_DATABASE_URL;
  let database = 'memory:';
  let drop = async () => {};
  if (url) {
    const name = `test_${randomBytes(6).toString('hex')}`;
    const admin = async (sql: string) => { const c = new pg.Client(url); await c.connect(); await c.query(sql).finally(() => c.end()); };
    await admin(`create database ${name}`);
    database = Object.assign(new URL(url), { pathname: `/${name}` }).href;
    drop = () => admin(`drop database ${name} with (force)`);
  }
  const service = await Service.open({ ...options, database });
  const person = async (name = 'Ada') => {
    const { userId, ownerKey } = await service.accounts.createUser({ name });
    const as = async (token: string) => service.memory((await service.accounts.principal(token))!);
    return {
      userId, ownerKey,
      owner: await as(ownerKey),
      connect: async (platform: string, input: Partial<ClientInput> = {}) => {
        const { client, token } = await service.accounts.addClient(userId, { name: platform, platform, ...input });
        return { client, token, memory: await as(token), again: () => as(token) };
      },
    };
  };
  return { service, person, close: async () => { await service.close(); await drop(); } };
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
