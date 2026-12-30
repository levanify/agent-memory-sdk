/** Rules that hold the design together and that neither the compiler nor the linter sees. The message says what to do instead. */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const root = new URL('../', import.meta.url);
const code = (folder: string) => readdirSync(new URL(folder, root), { recursive: true, encoding: 'utf8' }).filter((f) => /\.(ts|js)$/.test(f))
  .map((f) => ({ file: `${folder}${f}`, text: readFileSync(new URL(`${folder}${f}`, root), 'utf8') }));
const having = (folder: string, pattern: RegExp) => code(folder).filter((f) => pattern.test(f.text)).map((f) => f.file).sort();

it('each table has few places that write to it', () => {
  const writers: Record<string, string[]> = {};
  for (const { file, text } of code('src/')) {
    if (file === 'src/core/schema.ts') continue;
    for (const [, table] of text.matchAll(/\b(?:insert\s+into|delete\s+from|update)\s+([a-z_]+)(?=\s+(?:[a-z]\s+)?(?:set|where|using)\b|\s*\()/g)) writers[table!] = [...new Set([...writers[table!] ?? [], file])].sort();
  }
  // transfer.ts puts back what was exported, as it was. Everything else that is new goes through the engine and facts.ts.
  expect(writers, 'Call the owner of the table instead of writing to it. Trust, secrets and what was erased are looked after there.').toEqual({
    audit: ['src/core/engine.ts'],
    clients: ['src/core/connections.ts'], users: ['src/core/connections.ts'],
    distilling: ['src/core/distill.ts'], model_usage: ['src/core/distill.ts'],
    events: ['src/core/distill.ts', 'src/core/engine.ts', 'src/core/muting.ts', 'src/core/transfer.ts'],
    facts: ['src/core/distill.ts', 'src/core/engine.ts', 'src/core/facts.ts', 'src/core/muting.ts', 'src/core/transfer.ts'],
    fact_sources: ['src/core/facts.ts', 'src/core/transfer.ts'],
    schema_version: ['src/core/db.ts'],
    tombstones: ['src/core/gone.ts'],
  });
});

it('few places use the connection that sees everybody', () => {
  expect(having('src/', /\.admin\b/), 'Use db.asUser(): the database then shows it one memory only.')
    .toEqual(['src/core/connections.ts', 'src/core/distill.ts', 'src/core/engine.ts', 'src/core/service.ts', 'src/server/http.ts']);
});

it('nobody reaches a memory without saying what they do', () => {
  expect(having('src/server/', /\.memory\(/), 'Use act() from callers.ts, with the name of the tool. It tells Agent Access what an agent did.').toEqual(['src/server/callers.ts']);
});

it('the server logs nothing that others wrote', () => {
  const lines = [...code('src/core/'), ...code('src/server/')].flatMap(({ file, text }) => text.split('\n').filter((line) => /(?:\blog\(|console\.).*\.(?:message|stack)\b/.test(line)).map(() => file));
  // These run before there is a memory to read: starting the server, and fetching the model of the reranker.
  expect(lines, 'Log forLog(e) from core/problem.ts. The message of an error can hold words of a memory.').toEqual(['src/core/cross-encoder-process.ts', 'src/core/cross-encoder.ts', 'src/core/cross-encoder.ts', 'src/server/main.ts']);
});

it('settings are read in few places', () => {
  expect(having('src/', /process\.env/), 'Add the setting to settingsFromEnv() in src/server/main.ts and pass it in.')
    .toEqual(['src/adapters/connect.ts', 'src/adapters/hook.ts', 'src/cli.ts', 'src/core/cross-encoder.ts', 'src/core/db.ts', 'src/core/models.ts']);
});

it('the dashboard never turns text into markup', () => {
  expect(having('web/', /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/), 'Use h() from web/js/dom.js: what somebody remembered is always text.').toEqual([]);
});
