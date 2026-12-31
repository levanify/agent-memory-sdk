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
    tombstones: ['src/core/gone.ts'],
  });
});

it('few places see everybody', () => {
  // `query` does not compile outside of asUser().
  expect(having('src/', /\badmin\.query\b/), 'Use query() inside asUser(): the database then shows it one memory only.')
    .toEqual(['src/core/connections.ts', 'src/core/db.ts', 'src/core/distill.ts', 'src/core/muting.ts', 'src/core/service.ts', 'src/server/api.ts']);
  expect(having('src/', /@agent-kit\/database/), 'Use core/db.ts.').toEqual(['src/core/db.ts', 'src/core/distill.ts', 'src/core/engine.ts', 'src/core/service.ts', 'src/runtime.ts']);
});

it('nobody reaches a memory without saying what they do', () => {
  expect(having('src/server/', /\.memory\(/), 'Use act() from callers.ts, with the name of the tool. It tells Agent Access what an agent did.').toEqual(['src/server/callers.ts']);
});

it('the server logs nothing that others wrote', () => {
  const files = [...code('src/core/'), ...code('src/server/'), ...code('src/').filter(({ file }) => file.split('/').length === 2)];
  // Everything goes through logTo(), which writes our own words, and of an error no more than forLog() allows. The reranker is a process of its own.
  expect(files.filter(({ text }) => /console\.|process\.std(?:out|err)|Logger\./.test(text)).map(({ file }) => file).sort(), 'Use Effect.log, and give it the cause of what failed: logTo() in core/problem.ts leaves out what it says.')
    .toEqual(['src/cli.ts', 'src/core/cross-encoder-process.ts', 'src/core/problem.ts', 'src/server/main.ts']);
  // A program that has memory inside may have a logger of its own, which writes a cause as it is.
  expect(code('src/').filter(({ file, text }) => file !== 'src/core/problem.ts' && /Effect\.log\w*\([^;]*\bcause\)/.test(text)).map(({ file }) => file), 'Use logFailure() from core/problem.ts.').toEqual([]);
  // These run before there is a memory to read: starting the server.
  expect(files.flatMap(({ file, text }) => text.split('\n').filter((line) => /Effect\.log\w*\(.*(?:\.(?:message|stack|theirs)|String\(\w+\))/.test(line)).map(() => file)), 'The message of an error can hold words of a memory.').toEqual(['src/server/main.ts']);
});

it('settings are read in few places', () => {
  expect(having('src/', /process\.env/), 'Add the setting to src/settings.ts and pass it in.')
    .toEqual(['src/adapters/connect.ts', 'src/adapters/hook.ts', 'src/cli.ts', 'src/settings.ts']);
});

it('the dashboard never turns text into markup', () => {
  expect(having('web/', /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/), 'Use h() from web/js/markup.ts: what somebody remembered is always text.').toEqual([]);
  expect(having('web/', /\b(?:createElement|setAttribute|DOMParser|createContextualFragment|srcdoc)\b/), 'Return markup from h(). Only draw.ts makes elements of it.').toEqual(['web/js/draw.ts']);
});

it('the model of the dashboard needs no browser', () => {
  const pure = code('web/js/').filter(({ file }) => !/\/(?:api|app|draw|perform)\.ts$/.test(file));
  expect(pure.length).toBeGreaterThan(10);
  expect(pure.filter(({ text }) => /\b(?:document|window|location|history|localStorage|navigator)\.[a-z]|\b(?:fetch|setTimeout)\(/.test(text)).map(({ file }) => file), 'Return a command from update(), and carry it out in app.ts or perform.ts.').toEqual([]);
});
