import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { People } from '@agent-access/client/effect';
import { Effect } from 'effect';
import { peopleOf } from '../src/server/main.js';
import { readSettings } from '../src/settings.js';

const read = (env: Record<string, string> = {}) => Effect.runSync(readSettings(env, { database: '/data', models: '/models' }));
/** Who says who people are. */
const kind = (env: Record<string, string> = {}) => Effect.runPromise(Effect.map(People, (people) => people.kind).pipe(Effect.provide(peopleOf(read(env), () => 'made on this computer'))));
const access = { AGENT_ACCESS_URL: 'https://access.example.com', AGENT_ACCESS_ID: 'memory', AGENT_ACCESS_SECRET: 'x'.repeat(40) };

describe('settings', () => {
  it('need nothing on your own computer', async () => {
    expect(await kind()).toBe('me');
    expect(read()).toMatchObject({ database: '/data', port: 7490, host: '127.0.0.1', origin: 'http://127.0.0.1:7490', monthlyTokenLimit: 5_000_000 });
    expect(read().rerankFolder).toBeUndefined();
  });

  it('have to say who may come in, wherever others could reach it', async () => {
    for (const open of [{ HOST: '0.0.0.0' }, { AGENT_MEMORY_ORIGIN: 'https://memory.example.com' }] as Record<string, string>[]) {
      expect(() => read(open)).toThrow(/AGENT_ACCESS_URL.*OWNER_KEY/);
      expect(await kind({ ...open, ...access })).toBe('access');
      expect(await kind({ ...open, OWNER_KEY: 'a key that is long enough' })).toBe('me');
    }
    await expect(kind({ ...access, OWNER_KEY: 'a key that is long enough' })).rejects.toThrow(/only one/);
    expect(() => read({ ...access, AGENT_MEMORY_ORIGIN: 'http://memory.example.com' })).toThrow(/https/);
  });

  it('are refused when they make no sense, and never guessed at', () => {
    for (const env of [{ PORT: 'http' }, { AGENT_MEMORY_MONTHLY_TOKENS: '1.5' }, { AGENT_MEMORY_DB_POOL: '0' }, { AGENT_MEMORY_DB_POOL: 'many' }, { AGENT_MEMORY_RERANK: 'yes' }, { AGENT_MEMORY_CREDITS: 'free' }] as Record<string, string>[]) {
      expect(() => read(env)).toThrow(new RegExp(Object.keys(env)[0]!));
    }
    expect(read({ AGENT_MEMORY_DB_POOL: '8' }).pool).toBe(8);
    expect(read({ AGENT_MEMORY_MONTHLY_TOKENS: 'none' }).monthlyTokenLimit).toBeNull();
    expect(read({ AGENT_MEMORY_CREDITS: '0/2.5' }).price).toEqual({ input: 0, output: 2.5 });
    expect(read({ AGENT_MEMORY_RERANK: 'on' }).rerankFolder).toBe('/models');
  });

  it('are all documented', () => {
    const files = (dir: string, end: string) => (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(end)).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
    const docs = files('docs', '.md');
    const used = new Set(files('src', '.ts').match(/\b(AGENT_MEMORY|AGENT_ACCESS|HOST_APP|OWNER|OPENAI|ANTHROPIC)_[A-Z_]*[A-Z]\b/g));
    expect([...used].filter((name) => !docs.includes(name))).toEqual([]);
  });
});
