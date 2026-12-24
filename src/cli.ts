#!/usr/bin/env node
/** The command line. Everything here goes through the HTTP API, except running the server and managing its users. */
import { createWriteStream } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';

const HELP = `agent-memory: one memory for all your AI agents

On this computer
  start [--llm <model>] [--embed <model>] [--port <n>]   run the server in the background
  start --rerank on|off     better search with a free model on this computer (fetches about 400 MB once)
  stop                                                    stop it
  status                                                  what is running, connected and stored
  dashboard                                               open it in the browser

Agents
  connect <platform> [--space <name>] [--project] [--dry-run]
  connect <platform> --url <server>                       with a key made in its dashboard
  disconnect <platform> [--project] [--dry-run]
  platforms                                               what can be connected

Your memory
  recall [words]            search, or without words show what agents see first
  remember <sentence>
  import <path or platform> [--from <kind>] [--space <name>] [--dry-run]
  export [file] [--markdown]
  distill                   turn waiting conversations into facts now

A server elsewhere
  login <url>               use that server from this computer
  serve                     run in the foreground, configured by environment variables
  user add <name> | list | new-key <id> | remove <id>     on the server itself

Models: anthropic/<model>, openai/<model>, or "command:claude -p --model haiku" to use a signed-in CLI.
Without a model, everything works except distilling. Documentation: docs/ in the repository.`;

const env = process.env;
const [command = 'help', ...rest] = process.argv.slice(2);

if (command === 'hook') {
  // The one path where speed counts and failure must be silent. Nothing else is loaded for it.
  const { hookMain } = await import('./adapters/hook.js');
  if (rest[1] === 'start' && env.AGENT_MEMORY_DISABLE !== '1') await import('./cli/local.js').then((m) => m.reviveIfDown(env)).catch(() => {});
  await hookMain(rest[0] ?? '', rest[1] ?? '');
} else {
  main().catch((e: Error) => {
    const unreachable = e.name === 'TypeError' && /fetch failed/.test(e.message);
    console.error(unreachable ? 'The memory server is not reachable. Start it with "agent-memory start", or check "agent-memory status".' : e.message);
    process.exitCode = 1;
  });
}

async function main(): Promise<void> {
  const { values: flags, positionals: args } = parseArgs({
    args: rest, allowPositionals: true,
    options: {
      port: { type: 'string' }, llm: { type: 'string' }, embed: { type: 'string' }, rerank: { type: 'string' }, space: { type: 'string' }, url: { type: 'string' }, read: { type: 'string' }, from: { type: 'string' },
      project: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, markdown: { type: 'boolean' }, yes: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (flags.help) return void console.log(HELP);
  const local = await import('./cli/local.js');

  switch (command) {
    case 'help': case '--help': case '-h': return void console.log(HELP);
    case '--version': return void console.log((await import('./version.js')).VERSION);

    case 'serve': {
      const { runServer, settingsFromEnv } = await import('./server/main.js');
      const settings = settingsFromEnv(env, { database: local.dataDir(env), models: local.modelsDir(env) });
      const embedded = settings.database === local.dataDir(env);
      return runServer(settings, async (service) => { if (embedded) await local.ownerReady(env, settings.port, service.accounts); });
    }

    case 'start': {
      const { rerank } = flags;
      if (rerank !== undefined && rerank !== 'on' && rerank !== 'off') throw new Error('Use --rerank on or --rerank off.');
      const { url, reconnect } = await local.start(env, { port: flags.port ? Number(flags.port) : undefined, llm: flags.llm, embed: flags.embed, rerank });
      if (reconnect.length) return void console.log(`Running at ${url}\nThe address changed. Connect your agents again:\n${reconnect.map((p) => `  agent-memory connect ${p}`).join('\n')}`);
      if (rerank === 'on') console.log('The model for better search is fetched in the background. "agent-memory status" says when it is ready.');
      console.log(`Running at ${url}\nNext: agent-memory connect claude-code   (or: agent-memory platforms)`);
      return;
    }
    case 'stop': return void console.log(await local.stop(env) ? 'Stopped.' : 'It was not running.');

    case 'status': {
      const { HOST_IDS } = await import('./adapters/hosts/types.js');
      const config = local.readConfig(env);
      if (!config.url) return void console.log('Not set up. Run "agent-memory start", or "agent-memory login <url>" for a server elsewhere.');
      const up = await local.healthy(config.url);
      console.log(`Server     ${config.url} ${up ? '(running)' : '(not reachable)'}`);
      console.log(`Connected  ${Object.keys(config.connections ?? {}).join(', ') || 'no agents yet'}`);
      const { backlog } = await import('./adapters/spool.js');
      for (const b of backlog(HOST_IDS, env)) console.log(`Waiting    ${b.platform}: ${b.turns} ${b.turns === 1 ? 'turn' : 'turns'} not sent yet${up && b.turns > 5 ? `; if this does not shrink, run "agent-memory connect ${b.platform}" again` : ''}`);
      if (!up) { process.exitCode = 1; return; }
      const s = await (await client()).stats();
      console.log(`Stored     ${s.events} turns in ${s.sessions} conversations, ${s.facts.active} ${s.facts.active === 1 ? 'fact' : 'facts'}${s.facts.disputed ? `, ${s.facts.disputed} to settle in the dashboard` : ''}`);
      for (const p of s.platforms) console.log(`           ${p.platform}: ${p.events} turns, last ${p.lastAt.slice(0, 16).replace('T', ' ')} UTC`);
      console.log(`Distilling ${s.llm.model ? `${s.llm.model}, ${s.pending} turns waiting, ${s.llm.monthInputTokens + s.llm.monthOutputTokens} tokens this month` : 'off (no model set)'}`);
      console.log(`Reranking  ${s.reranker ? (s.reranker.ready ? 'on' : 'on, but not ready yet; see server.log') : 'off'}`);
      if (s.llm.lastError) console.log(`           last problem: ${s.llm.lastError}`);
      return;
    }

    case 'dashboard': {
      const config = local.readConfig(env);
      if (!config.url) throw new Error('Not set up. Run "agent-memory start" first.');
      // The key goes on the terminal, never into the address, where history and logs would keep it.
      console.log(`${config.url}\nSign in with this key: ${config.ownerKey ?? '(the owner key of that server)'}`);
      const opener = process.platform === 'darwin' ? ['open'] : process.platform === 'win32' ? ['cmd', '/c', 'start', ''] : ['xdg-open'];
      spawn(opener[0]!, [...opener.slice(1), config.url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
      return;
    }

    case 'platforms': {
      const { PLATFORMS, connect } = await import('./adapters/connect.js');
      for (const p of PLATFORMS) {
        const r = connect(p, { url: 'http://localhost', token: 'x', dryRun: true });
        console.log(`${p.padEnd(14)} ${r.name.padEnd(34)} ${r.kind === 'hooks' ? 'automatic' : 'through MCP; the model decides when'}`);
      }
      return;
    }

    case 'connect': {
      const { connect } = await import('./adapters/connect.js');
      const { hostFor } = await import('./adapters/hosts/index.js');
      const platform = need(args[0], 'Which platform? See "agent-memory platforms".');
      const config = local.readConfig(env);
      if (flags.url) {
        // A connection made in the dashboard: this computer gets its key and never sees the owner key.
        const url = new URL(flags.url).origin;
        if (config.url && config.url !== url) throw new Error(`This computer uses ${config.url}. Run "agent-memory login ${url}" to change that.`);
        const token = (env.AGENT_MEMORY_TOKEN || await ask('Key for this connection: ')).trim();
        const { MemoryClient } = await import('./client/index.js');
        const { channel } = await new MemoryClient({ url, token }).me();
        // Hooks send whole turns, which the server takes from no other kind of key. It would refuse each one, and nobody would see it.
        if (hostFor(platform) && (channel ?? 'hook') !== 'hook') throw new Error(`This is not a key for ${hostFor(platform)!.name}. Choose ${hostFor(platform)!.name} when you add the connection in the dashboard, and use the key it shows.`);
        return report(connect(platform, { scope: flags.project ? 'project' : 'user', dryRun: flags['dry-run'], url, token }), flags['dry-run']);
      }
      if (!config.url) throw new Error('Run "agent-memory start" first, or "agent-memory login <url>".');
      const where = { scope: flags.project ? 'project' as const : 'user' as const, dryRun: flags['dry-run'] };
      // Check the platform's files before creating anything on the server.
      const known = config.connections?.[platform]?.token;
      connect(platform, { ...where, url: config.url, token: known ?? 'planned', dryRun: true });
      let token = known;
      if (hostFor(platform) && !flags['dry-run']) {
        const c = await client();
        const works = token && await new (await import('./client/index.js')).MemoryClient({ url: config.url, token }).brief().then(() => true, (e: { status?: number }) => { if (e.status === 401) return false; throw e; });
        if (!works) token = (await c.createClient({ name: connect(platform, { url: config.url, token: 'x', dryRun: true }).name, platform, writeSpace: flags.space ?? 'personal', readSpaces: flags.read?.split(',') })).token;
        else if (flags.space || flags.read) console.log('Already connected, so --space and --read were not applied. Change them in the dashboard, or disconnect first.');
      }
      return report(connect(platform, { ...where, url: config.url, token: token ?? 'planned' }), flags['dry-run']);
    }
    case 'disconnect': {
      const { disconnect } = await import('./adapters/connect.js');
      const platform = need(args[0], 'Which platform?');
      const token = local.readConfig(env).connections?.[platform]?.token;
      const result = disconnect(platform, { scope: flags.project ? 'project' : 'user', dryRun: flags['dry-run'] });
      const gone = !flags['dry-run'] && token && !local.readConfig(env).connections?.[platform];
      if (gone) await revoke(token).catch(() => console.log('The server was not reachable, so the token still works. Revoke it in the dashboard.'));
      return report(result, flags['dry-run']);
    }

    case 'recall': {
      const c = await client();
      const text = args.length ? (await c.recall(args.join(' '))).text : (await c.brief()).text;
      return void console.log(text || 'Nothing found.');
    }
    case 'remember': {
      const fact = await (await client()).remember(need(args.join(' '), 'What should be remembered?'));
      return void console.log(`Saved (${fact.id}).`);
    }
    case 'distill': case 'distil': {
      const r = await (await client(600_000)).consolidate();
      return void console.log(`Read ${r.events} turns and wrote ${r.facts} facts.`);
    }

    case 'import': {
      const { importers, detectImporter, newStats } = await import('./importers/index.js');
      const given = need(args[0], 'What should be imported? A file, a folder, or: claude-code, codex.');
      const folders: Record<string, string> = { 'claude-code': join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects'), codex: join(env.CODEX_HOME || join(homedir(), '.codex'), 'sessions') };
      const path = folders[given] ?? given;
      const kind = flags.from ?? (folders[given] ? given : await detectImporter(path));
      const importer = kind ? importers[kind] : undefined;
      if (!kind || !importer) throw new Error(`Cannot tell what this is. Say it with --from: ${Object.keys(importers).join(', ')}.`);
      const c = flags['dry-run'] ? null : await client(60_000);
      const stats = newStats();
      const total = { stored: 0, duplicates: 0, erased: 0, facts: 0 };
      for await (const batch of importer.read(path, { stats })) {
        const r = await c?.import({ platform: kind, space: flags.space, events: batch.events, facts: batch.facts, records: batch.records });
        if (r) for (const k of ['stored', 'duplicates', 'erased', 'facts'] as const) total[k] += r[k];
        if (process.stderr.isTTY) process.stderr.write(`\r${stats.events} turns, ${stats.facts} facts read`);
      }
      if (process.stderr.isTTY) process.stderr.write('\n');
      console.log(`Read ${stats.files} files: ${stats.events} turns, ${stats.facts} facts.`);
      if (c) console.log(`Stored ${total.stored} new turns and ${total.facts} facts; ${total.duplicates} turns were already there${total.erased ? `; ${total.erased} stay erased` : ''}.`);
      for (const [reason, n] of Object.entries(stats.skipped)) console.log(`Skipped ${n}: ${reason}`);
      return;
    }
    case 'export': {
      const config = local.readConfig(env);
      const response = await fetch(`${need(config.url, 'Not set up.')}/v1/export?format=${flags.markdown ? 'markdown' : 'jsonl'}`, { headers: { authorization: `Bearer ${ownerKey(config)}` }, redirect: 'error' });
      if (!response.ok) throw new Error(`The server answered ${response.status}.`);
      const out = args[0] ? createWriteStream(args[0], { mode: 0o600 }) : Writable.toWeb(process.stdout);
      await response.body!.pipeTo(out instanceof Writable ? Writable.toWeb(out) as WritableStream<Uint8Array> : out as WritableStream<Uint8Array>);
      if (args[0]) console.log(`Written to ${args[0]}.`);
      return;
    }

    case 'login': {
      const url = new URL(need(args[0], 'Which server? For example: agent-memory login https://memory.example.com')).origin;
      if (!(await local.healthy(url, 10_000))) throw new Error(`No memory server answers at ${url}.`);
      const key = (env.AGENT_MEMORY_OWNER_KEY || await ask('Owner key: ')).trim();
      const { MemoryClient } = await import('./client/index.js');
      await new MemoryClient({ url, token: key }).stats();
      const { connections, ...config } = local.readConfig(env);
      // Tokens belong to the server that issued them.
      local.saveConfig(env, { ...config, url, ownerKey: key, ...(config.url === url && { connections }) });
      console.log(`This computer now uses ${url}.${config.url !== url && Object.keys(connections ?? {}).length ? ` Connect your agents again: ${Object.keys(connections!).map((p) => `agent-memory connect ${p}`).join('; ')}` : ''}`);
      return;
    }

    case 'user': {
      const { settingsFromEnv } = await import('./server/main.js');
      const { Service } = await import('./core/service.js');
      const { database } = settingsFromEnv(env, { database: local.dataDir(env), models: local.modelsDir(env) });
      if (database === local.dataDir(env)) throw new Error('Users are managed on a server with its own Postgres. Set AGENT_MEMORY_DATABASE_URL.');
      const service = await Service.open({ database });
      try {
        const [action, ...more] = args;
        const { accounts } = service;
        if (action === 'add') {
          const { userId, ownerKey: key } = await accounts.createUser({ name: need(more.join(' '), 'What is their name?') });
          console.log(`User ${userId}\nOwner key, shown only now: ${key}`);
        } else if (action === 'list') for (const u of await accounts.listUsers()) console.log(`${u.id}  ${u.name}`);
        else if (action === 'new-key') console.log(`Owner key, shown only now: ${await accounts.replaceOwnerKey(need(more[0], 'Which user id?'))}`);
        else if (action === 'remove') {
          const user = (await accounts.listUsers()).find((u) => u.id === more[0]);
          if (!user) throw new Error('No such user id. See "agent-memory user list".');
          if (!flags.yes) throw new Error(`This erases everything stored for ${user.name}, for good. Repeat with --yes.`);
          await accounts.deleteUser(user.id);
          console.log('Removed.');
        } else throw new Error('Use: user add <name> | list | new-key <id> | remove <id>');
      } finally { await service.close(); }
      return;
    }
    default: throw new Error(`Unknown command "${command}". See "agent-memory help".`);
  }

  async function client(timeoutMs?: number) {
    const { MemoryClient } = await import('./client/index.js');
    const config = local.readConfig(env);
    return new MemoryClient({ url: need(config.url, 'Not set up. Run "agent-memory start", or "agent-memory login <url>".'), token: ownerKey(config), timeoutMs });
  }
  /** End the token this computer used, found by what it can say about itself. */
  async function revoke(token: string): Promise<void> {
    const { MemoryClient } = await import('./client/index.js');
    const config = local.readConfig(env);
    const me = await fetch(`${config.url}/v1/me`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.json() as Promise<{ clientId: string }> : null));
    if (me) await new MemoryClient({ url: config.url!, token: ownerKey(config) }).revokeClient(me.clientId);
  }
}

function need<T>(value: T | undefined, message: string): T & {} {
  if (value === undefined || value === null || value === '') throw new Error(message);
  return value;
}
const ownerKey = (config: { ownerKey?: string }): string => need(env.AGENT_MEMORY_OWNER_KEY || config.ownerKey, 'No owner key here. Run "agent-memory login <url>".');

/** Reads a secret without showing it. */
async function ask(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) return text(process.stdin);
  process.stderr.write(prompt);
  const rl = createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, done) => done() }), terminal: true });
  const answer = await rl.question('');
  rl.close();
  process.stderr.write('\n');
  return answer;
}

function report(r: import('./adapters/connect.js').ConnectResult, dryRun = false): void {
  console.log(dryRun ? `${r.name}: this would change` : `${r.name}: ${r.kind === 'hooks' ? 'done' : 'follow these steps'}`);
  for (const c of r.changes) console.log(`  ${c.action} ${c.path} (${c.entries.join(', ')})`);
  if (r.mcpUrl) console.log(`  Address: ${r.mcpUrl}`);
  r.nextSteps.forEach((s, i) => console.log(`${i + 1}. ${s}`));
  if (r.instructions) console.log(`\nInstructions to paste:\n${r.instructions}`);
}
