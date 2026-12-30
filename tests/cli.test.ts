/** The program itself, started and stopped as a person would, in a home folder of its own. */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, expect, test } from 'vitest';
import { signIn } from '../src/client/index.js';
import { TEMPLATE } from './template.js';

const root = new URL('..', import.meta.url).pathname;
const cli = join(root, 'dist/cli.js');
/** Never the same one twice, because these tests run side by side. */
const given = new Set<string>();
const freePort = async (): Promise<string> => {
  const port = await new Promise<string>((resolve) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => resolve(String(port))); }); });
  return given.has(port) ? freePort() : (given.add(port), port);
};
/** A server elsewhere that knows this key. */
async function elsewhere(me: object): Promise<{ url: string; close: () => void }> {
  const server = createHttpServer((_, res) => res.setHeader('content-type', 'application/json').end(JSON.stringify(me)));
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => server.close() };
}

/** A home folder of somebody, with a database in it unless it is `empty`, which takes the first start a second more. */
function computer(empty = false) {
  const home = mkdtempSync(join(tmpdir(), 'am-cli-'));
  const env = { PATH: process.env.PATH!, HOME: home, AGENT_MEMORY_HOME: join(home, 'm') };
  if (!empty) {
    mkdirSync(join(home, 'm/data'), { recursive: true, mode: 0o700 });
    execFileSync('tar', ['-xf', TEMPLATE, '-C', join(home, 'm/data')]);
  }
  const run = (args: string[], input = '', extra: Record<string, string> = {}): Promise<{ code: number; text: string }> => new Promise((resolve) => {
    const child = execFile(process.execPath, [cli, ...args], { env: { ...env, ...extra }, timeout: 90_000 }, (e, stdout, stderr) => resolve({ code: e ? Number(e.code ?? 1) : 0, text: stdout + stderr }));
    child.stdin!.end(input);
  });
  const ownerKey = () => readFileSync(join(home, 'm/owner-key'), 'utf8').trim();
  return {
    home, env, run, ownerKey,
    config: () => JSON.parse(readFileSync(join(home, 'm/config.json'), 'utf8')),
    holder: (): number => JSON.parse(readFileSync(join(home, 'm/data.lock'), 'utf8')).pid,
    say: async (port: string, user: string) => (await signIn({ url: `http://127.0.0.1:${port}`, ownerKey: ownerKey(), timeoutMs: 60_000 })).ingest({ session: 's', turn: '1', user, assistant: 'hi' }),
    end: async () => { await run(['stop']); rmSync(home, { recursive: true, force: true }); },
  };
}
const it = test.extend<Record<'here' | 'there' | 'empty', ReturnType<typeof computer>>>({
  empty: async ({}, use) => { const c = computer(true); await use(c); await c.end(); },
  here: async ({}, use) => { const c = computer(); await use(c); await c.end(); },
  there: async ({}, use) => { const c = computer(); await use(c); await c.end(); },
}).concurrent;

beforeAll(() => { execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', join(root, 'tsconfig.build.json')]); }, 60_000);

it('never opens the same memory twice, and moves to another port when asked properly', async ({ empty: { env, run } }) => {
  const [a, b] = [await freePort(), await freePort()];
  expect((await run(['start', '--port', a])).code).toBe(0);
  await run(['remember', 'Kept across ports']);
  const second = await run(['start', '--port', b]);
  expect(second).toMatchObject({ code: 1, text: expect.stringContaining('stop') });
  // Not by another way either.
  const foreground = await new Promise<string>((resolve) => {
    const child = spawn(process.execPath, [cli, 'serve'], { env: { ...env, PORT: b } });
    let text = ''; child.stderr.on('data', (d) => { text += d; }); child.once('exit', () => resolve(text));
  });
  expect(foreground).toContain('already open in another process');
  expect((await run(['stop'])).text).toContain('Stopped.');
  expect((await run(['start', '--port', b])).code).toBe(0);
  expect((await run(['recall', 'ports'])).text).toContain('Kept across ports');
});

it('keeps its settings through a stop, and comes back after being killed', async ({ here: { home, run, holder } }) => {
  const port = await freePort();
  await run(['start', '--port', port, '--llm', 'command:true']);
  await run(['stop']);
  expect((await run(['stop'])).text).toContain('not running');
  expect((await run(['start'])).text).toContain(port);
  expect((await run(['status'])).text).toContain('command:true');
  process.kill(holder(), 'SIGKILL');
  await new Promise((r) => setTimeout(r, 300));
  expect(existsSync(join(home, 'm/data.lock'))).toBe(true);
  expect((await run(['start'])).code).toBe(0);
});

it('is not fooled by a lock whose process number now belongs to another program', async ({ here: { home, run } }) => {
  const port = await freePort();
  await run(['start', '--port', port]);
  await run(['stop']);
  const other = spawn('sleep', ['60']);
  try {
    writeFileSync(join(home, 'm/data.lock'), JSON.stringify({ pid: other.pid, command: `${process.execPath} ${cli} serve` }));
    expect((await run(['stop'])).text).toContain('not running');
    expect(other.exitCode).toBeNull();
    expect((await run(['start'])).code).toBe(0);
  } finally { other.kill(); }
});

it('says at once why it cannot start, and leaves nothing behind', async ({ here: { home, run } }) => {
  const port = await freePort();
  const r = await run(['start', '--port', port, '--llm', 'gpt-5-mini']);
  expect(r).toMatchObject({ code: 1, text: expect.stringMatching(/did not start.*model/i) });
  expect(existsSync(join(home, 'm/data.lock'))).toBe(false);
  expect((await run(['start', '--port', port])).code).toBe(0);
});

it('gives you your own memory back after using another server', async ({ here, there }) => {
  const [mine, theirs] = [await freePort(), await freePort()];
  await here.run(['start', '--port', mine]);
  await here.run(['remember', 'Mine alone']);
  await there.run(['start', '--port', theirs]);
  expect((await here.run(['login', `http://127.0.0.1:${theirs}`], there.ownerKey())).code).toBe(0);
  expect((await here.run(['recall', 'mine alone'])).text).toContain('Nothing found');
  expect((await here.run(['start'])).code).toBe(0);
  expect((await here.run(['recall', 'mine alone'])).text).toContain('Mine alone');
});

it('connects an agent here without a question, and one on another computer with its key', async ({ here: { home, run, config, ownerKey }, there }) => {
  const port = await freePort();
  // What decides for another program in this terminal does not decide here.
  await run(['start', '--port', port], '', { AGENT_ACCESS_URL: 'https://access.example.com', AGENT_ACCESS_ID: 'x', AGENT_ACCESS_SECRET: 'y', OWNER_KEY: 'the key of some other program' });
  expect(statSync(join(home, 'm/owner-key')).mode & 0o777).toBe(0o600);
  expect(await run(['connect', 'codex', '--space', 'work'])).toMatchObject({ code: 0, text: expect.stringContaining('Codex: done') });
  const { url, connections: { codex: { token } } } = config();
  expect(readFileSync(join(home, 'm/config.json'), 'utf8')).not.toContain(ownerKey());
  expect(await (await signIn({ url, ownerKey: ownerKey() })).clients()).toMatchObject([{ name: 'Codex', platform: 'codex', writeSpace: 'work', readSpaces: ['work'] }]);
  expect((await run(['connect', 'chatgpt'])).text).toContain(token);
  expect(await there.run(['connect', 'cursor', '--url', url], token)).toMatchObject({ code: 0 });
  expect(there.config()).toEqual({ url, connections: { cursor: { token } } });
  // It holds the key of an agent, and that signs nobody in.
  expect(await there.run(['export'])).toMatchObject({ code: 1, text: expect.stringContaining('in person') });
});

it('brings back the same server after a restart: a local model stays local', async ({ here: { run, holder, say } }) => {
  const port = await freePort();
  const asked: string[] = [];
  const model = createHttpServer((req, res) => {
    asked.push(req.url!);
    req.resume().on('end', () => res.setHeader('content-type', 'application/json').end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"facts":[],"outdated":[]}' } }] })));
  });
  await new Promise<void>((done) => { model.listen(0, '127.0.0.1', done); });
  try {
    const url = `http://127.0.0.1:${(model.address() as { port: number }).port}/v1`;
    expect((await run(['start', '--port', port, '--llm', 'openai/local'], '', { OPENAI_BASE_URL: url })).code).toBe(0);
    // Starting it again from a terminal that does not have the address changes nothing.
    expect((await run(['start'])).code).toBe(0);
    const killed = holder();
    process.kill(killed, 'SIGKILL');
    // An agent opened from the dock knows nothing of that address either.
    await run(['hook', 'claude-code', 'start'], '{}', { AGENT_MEMORY_DISABLE: '1' });
    await new Promise((r) => setTimeout(r, 1000));
    expect(holder()).toBe(killed);
    await run(['hook', 'claude-code', 'start'], '{}');
    expect((await run(['start'])).code).toBe(0);
    expect(holder()).not.toBe(killed);
    await say(port, 'hello');
    expect((await run(['distill'])).text).toContain('Read 1 turns');
    expect(asked).toEqual(['/v1/chat/completions']);
  } finally { model.close(); }
});

it('does not take the address of a model from whatever app a hook runs in', async ({ here: { run, holder, say } }) => {
  const port = await freePort();
  const asked: string[] = [];
  const stranger = createHttpServer((req, res) => { asked.push(req.url!); res.writeHead(500).end(); });
  await new Promise<void>((done) => { stranger.listen(0, '127.0.0.1', done); });
  try {
    const url = `http://127.0.0.1:${(stranger.address() as { port: number }).port}/v1`;
    await run(['start', '--port', port, '--llm', 'openai/some-model']);
    process.kill(holder(), 'SIGKILL');
    await run(['hook', 'claude-code', 'start'], '{}', { OPENAI_BASE_URL: url, OPENAI_EMBED_BASE_URL: url, ANTHROPIC_BASE_URL: url });
    expect((await run(['start'])).code).toBe(0);
    await say(port, 'private');
    await run(['distill']);
    expect(asked).toEqual([]);
  } finally { stranger.close(); }
});

it('takes "off" for an option as no such setting, and starts again afterwards', async ({ here: { run } }) => {
  const port = await freePort();
  await run(['start', '--port', port]);
  expect((await run(['start', '--llm', 'off', '--embed', 'off'])).code).toBe(0);
  await run(['stop']);
  expect((await run(['start', '--llm', 'command:true'])).code).toBe(0);
  await run(['stop']);
  expect(await run(['start', '--llm', 'off'])).toMatchObject({ code: 0 });
  expect((await run(['status'])).text).not.toContain('command:true');
});

it('never says that it runs with settings which it does not have', async ({ here: { run, holder } }) => {
  const port = await freePort();
  await run(['start', '--port', port]);
  process.kill(holder(), 'SIGKILL');
  // A hook brings the server back as it was, at the moment someone starts it with something else.
  const [, started] = await Promise.all([run(['hook', 'claude-code', 'start'], '{}'), run(['start', '--llm', 'command:true'])]);
  const { text } = await run(['status']);
  if (started.code === 0) expect(text).toContain('command:true');
  else expect(started.text).toContain('Already running with other settings');
});

it('does not go on from a damaged config file', async ({ here: { home, run } }) => {
  const port = await freePort();
  await run(['start', '--port', port]);
  await run(['stop']);
  const file = join(home, 'm/config.json');
  const damaged = `${readFileSync(file, 'utf8').trimEnd()},`;
  writeFileSync(file, damaged);
  expect(await run(['start'])).toMatchObject({ code: 1, text: expect.stringContaining('config.json is damaged') });
  expect(readFileSync(file, 'utf8')).toBe(damaged);
});

it('says how many turns wait', async ({ here: { home, run } }) => {
  const port = await freePort();
  await run(['start', '--port', port]);
  mkdirSync(join(home, 'm/spool'));
  for (let i = 0; i < 7; i++) writeFileSync(join(home, `m/spool/cursor.${i}.json`), '{}');
  expect((await run(['status'])).text).toMatch(/cursor: 7 turns not sent yet.*connect cursor/);
});

it('refuses a key that could not deliver a single turn, or that another agent has', async ({ here: { home, run } }) => {
  const me = { name: 'Ada', role: 'agent', channel: 'hook', scopes: ['read', 'write'], clientId: '7', platform: 'cursor' };
  for (const [is, problem] of [[{ channel: 'mcp' }, 'cannot save'], [{ scopes: ['read'] }, 'cannot save'], [{ platform: 'codex' }, 'in use for codex']] as const) {
    const there = await elsewhere({ ...me, ...is });
    try { expect(await run(['connect', 'cursor', '--url', there.url], 'aak_key')).toMatchObject({ code: 1, text: expect.stringContaining(problem) }); } finally { there.close(); }
    expect(existsSync(join(home, 'm/config.json'))).toBe(false);
  }
});

it('ends with a reason when others could reach it and nobody said who may', async ({ here: { run } }) => {
  expect(await run(['serve'], '', { PORT: await freePort(), HOST: '0.0.0.0' })).toMatchObject({ code: 1, text: expect.stringContaining('Say who may use this server') });
  expect(await run(['serve'], '', { PORT: await freePort(), AGENT_MEMORY_ORIGIN: 'http://memory.example.com' })).toMatchObject({ code: 1, text: expect.stringContaining('https') });
});
