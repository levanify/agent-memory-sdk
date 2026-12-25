import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { connect, disconnect, PLATFORMS } from '../../src/adapters/connect.js';
import { HOST_IDS, HOSTS, type HostId } from '../../src/adapters/hosts/index.js';
import { VERSION } from '../../src/version.js';
import { snapshot, tempHome } from './helpers.js';

const URL_ = 'https://memory.example.com';
const TOKEN = 'secret-token';
let home: string;
beforeEach(() => { home = tempHome(); });
const put = (file: string, text: string, mode = 0o644) => { mkdirSync(dirname(join(home, file)), { recursive: true }); writeFileSync(join(home, file), text, { mode }); };
const get = (file: string) => readFileSync(join(home, file), 'utf8');
const json = (file: string) => JSON.parse(get(file));
/** Backups stay on purpose, and our own folder keeps the server address. */
const OURS = /\.agent-memory\.bak$|^\.agent-memory/;

/** What someone who already uses each host might have, in their own order and formatting. */
const other = { type: 'command', command: 'say done', timeout: 3 };
const four = (v: unknown) => `${JSON.stringify(v, null, 4)}\n`;
const EXISTING: Record<HostId, Record<string, string>> = {
  'claude-code': {
    '.claude/settings.json': JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [other] }], PreToolUse: [{ matcher: 'Bash', hooks: [other] }] }, env: { A: '1' } }, null, 2), // No newline at the end.
    '.claude.json': four({ numStartups: 5, mcpServers: { linear: { type: 'http', url: 'https://mcp.example.com' } }, projects: {} }),
  },
  codex: {
    '.codex/hooks.json': four({ hooks: { Stop: [{ hooks: [other] }] } }),
    '.codex/config.toml': '# mine\nmodel = "gpt"\n\n[mcp_servers.linear]\nurl = "https://mcp.example.com"\n',
  },
  antigravity: {
    '.gemini/config/hooks.json': four({ mine: { Stop: [other] } }),
    '.gemini/config/mcp_config.json': '{\n\t"mcpServers": {}\n}\n',
  },
  cursor: {
    '.cursor/hooks.json': four({ version: 1, hooks: { stop: [{ command: './mine.sh' }] } }),
    '.cursor/mcp.json': four({ mcpServers: { linear: { url: 'https://mcp.example.com' } } }),
  },
  'gemini-cli': { '.gemini/settings.json': four({ theme: 'dark', hooks: { AfterAgent: [{ hooks: [other] }], AfterTool: [] }, ui: {} }) },
  copilot: { '.copilot/mcp-config.json': four({ mcpServers: { linear: { type: 'http', url: 'https://mcp.example.com' } } }) },
  'muse-code': { '.config/muse/settings.json': four({ schema_version: 1, model: 'm', hooks: { Stop: [{ hooks: [other] }] } }) },
};

describe.each(HOST_IDS)('%s', (host) => {
  it('leaves an empty home as it was', () => {
    const result = connect(host, { url: URL_, token: TOKEN, home });
    expect(result).toMatchObject({ platform: host, kind: 'hooks', backups: [] });
    expect(result.nextSteps.length).toBeGreaterThan(0);
    const text = Object.values(snapshot(home)).join('\n');
    for (const { event } of HOSTS[host].hooks) expect(text).toContain(`hook ${host} ${event}`);
    expect(text).toContain(`${URL_}/mcp`);
    expect(text).toMatch(new RegExp(`Agent-Memory-Platform"?( =|:) ?"${host}"`));
    disconnect(host, { home });
    expect(snapshot(home, /^\.agent-memory/)).toEqual({});
    expect(json('.agent-memory/config.json')).toEqual({ url: URL_, connections: {} });
  });

  it('keeps everything the user had, in order, and gives it back', () => {
    for (const [file, text] of Object.entries(EXISTING[host])) put(file, text);
    const before = snapshot(home);
    connect(host, { url: URL_, token: TOKEN, home });
    for (const [file, text] of Object.entries(before)) {
      expect(get(`${file}.agent-memory.bak`)).toBe(text);
      if (!file.endsWith('.json')) { expect(get(file).startsWith(text)).toBe(true); continue; }
      const [old, now] = [JSON.parse(text), json(file)];
      expect(Object.keys(now).slice(0, Object.keys(old).length)).toEqual(Object.keys(old));
      expect(now).toMatchObject(Object.fromEntries(Object.entries(old).filter(([k]) => k !== 'hooks')));
    }
    expect(JSON.stringify(snapshot(home, OURS))).toContain(host === 'copilot' ? 'linear' : JSON.stringify(before).includes('mine.sh') ? 'mine.sh' : 'say done');
    disconnect(host, { home });
    expect(snapshot(home, OURS)).toEqual(before);
  });

  it('changes nothing the second time, and replaces a new token in place', () => {
    for (const [file, text] of Object.entries(EXISTING[host])) put(file, text);
    connect(host, { url: URL_, token: TOKEN, home });
    const once = snapshot(home);
    expect(connect(host, { url: `${URL_}/`, token: TOKEN, home }).changes).toEqual([]);
    expect(snapshot(home)).toEqual(once);
    connect(host, { url: URL_, token: 'rotated-token', home });
    const text = Object.values(snapshot(home)).join('\n');
    expect(text).not.toContain(TOKEN);
    expect(text.split('hook ' + host + ' stop').length).toBe(2);
    disconnect(host, { home });
    expect(snapshot(home, OURS)).toEqual(Object.fromEntries(Object.entries(EXISTING[host]).sort(([a], [b]) => (a < b ? -1 : 1))));
  });

  it('plans without writing, and never shows the token', () => {
    const before = snapshot(home);
    const plan = connect(host, { url: URL_, token: TOKEN, home, dryRun: true });
    expect(snapshot(home)).toEqual(before);
    expect(JSON.stringify(plan)).not.toContain(TOKEN);
    expect(connect(host, { url: URL_, token: TOKEN, home }).changes).toEqual(plan.changes);
    const undo = disconnect(host, { home, dryRun: true });
    expect(disconnect(host, { home }).changes).toEqual(undo.changes);
  });

  it('puts the token only in files that no one else can read', () => {
    for (const [file, text] of Object.entries(EXISTING[host])) put(file, text);
    connect(host, { url: URL_, token: TOKEN, home });
    for (const [file, text] of Object.entries(snapshot(home))) {
      if (text.includes(TOKEN)) expect([file, statSync(join(home, file)).mode & 0o077]).toEqual([file, 0]);
    }
  });

  it('writes no token into a project', () => {
    const dir = join(home, 'repo');
    mkdirSync(dir);
    connect(host, { url: URL_, token: TOKEN, home, scope: 'project', dir });
    const files = snapshot(dir);
    expect(JSON.stringify(files)).toContain(`hook ${host} stop`);
    expect(JSON.stringify(files)).not.toContain(TOKEN);
    expect(Object.keys(snapshot(home, /^repo/))).toEqual(['.agent-memory/config.json']);
    disconnect(host, { home, scope: 'project', dir });
    expect(snapshot(dir)).toEqual({});
  });
});

it('installs a skill under a name that matches its folder', () => {
  connect('claude-code', { url: URL_, token: TOKEN, home });
  expect(get('.claude/skills/agent-memory/SKILL.md')).toMatch(/^---\nname: agent-memory\n/);
});

it('keeps the shared skill until the last platform that reads it leaves', () => {
  const skill = join(home, '.agents/skills/agent-memory/SKILL.md');
  connect('codex', { url: URL_, token: TOKEN, home });
  connect('cursor', { url: URL_, token: TOKEN, home });
  disconnect('codex', { home });
  expect(existsSync(skill)).toBe(true);
  expect(json('.agent-memory/config.json').connections).toEqual({ cursor: { token: TOKEN } });
  disconnect('cursor', { home });
  expect(existsSync(skill)).toBe(false);
});

it('leaves a skill of the same name that is not ours alone', () => {
  put('.agents/skills/agent-memory/SKILL.md', 'my own');
  connect('codex', { url: URL_, token: TOKEN, home });
  disconnect('codex', { home });
  expect(get('.agents/skills/agent-memory/SKILL.md')).toBe('my own');
});

it('stops before touching anything when a file cannot be merged safely', () => {
  put('.claude/settings.json', '{ "model": "opus" }');
  put('.claude.json', '{\n  // comment\n  "a": 1\n}');
  const before = snapshot(home);
  expect(() => connect('claude-code', { url: URL_, token: TOKEN, home })).toThrow(/\.claude\.json is not a plain JSON object/);
  expect(snapshot(home)).toEqual(before);

  put('.codex/config.toml', '[mcp_servers.agent-memory]\nurl = "https://old.example.com"\n');
  expect(() => connect('codex', { url: URL_, token: TOKEN, home })).toThrow(/already defines mcp_servers/);
  expect(existsSync(join(home, '.codex/hooks.json'))).toBe(false);
});

it('writes through a link into a dotfiles folder', () => {
  put('dotfiles/settings.json', '{}\n');
  mkdirSync(join(home, '.claude'));
  symlinkSync(join(home, 'dotfiles/settings.json'), join(home, '.claude/settings.json'));
  connect('claude-code', { url: URL_, token: TOKEN, home });
  expect(lstatSync(join(home, '.claude/settings.json')).isSymbolicLink()).toBe(true);
  expect(json('dotfiles/settings.json').hooks.Stop).toHaveLength(1);
});

it('gives Muse Code a command that works without a PATH', () => {
  connect('muse-code', { url: URL_, token: TOKEN, home });
  const { command } = json('.config/muse/settings.json').hooks.Stop[0].hooks[0];
  expect(command).toMatch(/^"\/.*" "\/.*cli\.js" hook muse-code stop$/);
});

it('explains platforms without hooks and writes nothing', () => {
  for (const platform of PLATFORMS.filter((p) => !HOST_IDS.includes(p as HostId))) {
    const result = connect(platform, { url: URL_, home });
    expect(result).toMatchObject({ kind: 'mcp', changes: [], mcpUrl: `${URL_}/mcp` });
    expect(result.nextSteps.join('\n')).toContain(`${URL_}/mcp`);
    expect(result.instructions).toContain('recall');
    expect(connect(platform, { url: 'http://localhost:8787', home }).nextSteps[0]).toContain('public https address');
    expect(disconnect(platform, { home }).kind).toBe('mcp');
  }
  expect(snapshot(home)).toEqual({});
});

it('refuses what it cannot use', () => {
  expect(() => connect('friendster', { url: URL_, home })).toThrow(/Unknown platform/);
  expect(() => connect('codex', { url: URL_, home })).toThrow(/needs a token/);
  expect(() => connect('codex', { url: 'memory.example.com', token: TOKEN, home })).toThrow(/not an http/);
});

it('stops at a damaged config file instead of replacing the keys in it', () => {
  const damaged = '{ "url": "http://x", "connections": { "codex": { "token": "t" } }, }';
  put('.agent-memory/config.json', damaged);
  expect(() => connect('claude-code', { home, url: 'http://127.0.0.1:1', token: 'new' })).toThrow(/config\.json is damaged/);
  expect(() => disconnect('codex', { home })).toThrow(/config\.json is damaged/);
  expect(get('.agent-memory/config.json')).toBe(damaged);
});

describe('plugin', () => {
  const plugin = 'plugins/agent-memory';
  const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

  it('has the same skill and hooks as connect', () => {
    expect(readFileSync(`${plugin}/skills/memory/SKILL.md`, 'utf8')).toBe(readFileSync('skills/memory/SKILL.md', 'utf8'));
    for (const [file, host] of [['hooks', 'claude-code'], ['codex', 'codex']] as const) {
      const registered = Object.entries(read(`${plugin}/hooks/${file}.json`).hooks as Record<string, any[]>)
        .map(([on, [group]]) => ({ on, matcher: group.matcher, event: / hook \S+ (\w+) /.exec(group.hooks[0].command)?.[1] }));
      expect(registered).toEqual(HOSTS[host].hooks.map(({ on, event, matcher }) => ({ on, matcher, event })));
    }
  });

  it('has the version of the package, as the program does', () => {
    const { version } = read('package.json');
    expect([VERSION, read(`${plugin}/.claude-plugin/plugin.json`).version, read(`${plugin}/.codex-plugin/plugin.json`).version]).toEqual([version, version, version]);
  });

  it('stays silent when agent-memory is not installed', () => {
    const { command } = read(`${plugin}/hooks/hooks.json`).hooks.Stop[0].hooks[0];
    expect(spawnSync('/bin/sh', ['-c', command], { env: { PATH: '/nonexistent' }, encoding: 'utf8' })).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });
});
