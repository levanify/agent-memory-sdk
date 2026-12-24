import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { settingsFromEnv } from '../src/server/main.js';

const read = (env: Record<string, string> = {}) => settingsFromEnv(env, { database: '/data', models: '/models' });
const oidc = { AGENT_MEMORY_OIDC_ISSUER: 'https://id.example.com', AGENT_MEMORY_OIDC_CLIENT_ID: 'id', AGENT_MEMORY_OIDC_CLIENT_SECRET: 'test' };

describe('settings', () => {
  it('need nothing', () => {
    expect(read()).toMatchObject({ database: '/data', port: 7490, host: '127.0.0.1', origin: 'http://127.0.0.1:7490', monthlyTokenLimit: 5_000_000, openRegistration: false });
    expect(read().rerankFolder).toBeUndefined();
  });

  it('let strangers in only when that was said twice', () => {
    const open = { ...oidc, AGENT_MEMORY_OPEN_REGISTRATION: '1' };
    expect(() => read(open)).toThrow(/OIDC_DOMAINS/);
    expect(() => read({ ...open, AGENT_MEMORY_OIDC_DOMAINS: ' , ' })).toThrow(/OIDC_DOMAINS/);
    expect(read({ ...open, AGENT_MEMORY_OIDC_DOMAINS: 'Example.com' })).toMatchObject({ openRegistration: true, oidc: { allowedDomains: ['example.com'] } });
    expect(read({ ...open, AGENT_MEMORY_OIDC_ANYONE: '1' }).openRegistration).toBe(true);
  });

  it('are refused when they make no sense, and never guessed at', () => {
    for (const env of [{ PORT: 'http' }, { AGENT_MEMORY_MONTHLY_TOKENS: '1.5' }, { AGENT_MEMORY_RERANK: 'yes' }, { AGENT_MEMORY_OIDC_ISSUER: 'https://id.example.com' }] as Record<string, string>[]) {
      expect(() => read(env)).toThrow(new RegExp(Object.keys(env)[0]!.replace('ISSUER', 'CLIENT_ID')));
    }
    expect(read({ AGENT_MEMORY_MONTHLY_TOKENS: 'none' }).monthlyTokenLimit).toBeNull();
    expect(read({ AGENT_MEMORY_RERANK: 'on' }).rerankFolder).toBe('/models');
  });

  it('are all documented', () => {
    const files = (dir: string, end: string) => (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(end)).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
    const docs = files('docs', '.md');
    const used = new Set(files('src', '.ts').match(/\b(AGENT_MEMORY|OPENAI|ANTHROPIC)_[A-Z_]*[A-Z]\b/g));
    expect([...used].filter((name) => !docs.includes(name))).toEqual([]);
  });
});
