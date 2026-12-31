#!/usr/bin/env node
/** The command line. Everything here goes through the HTTP API, except running the server. */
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
  connect <platform> --url <server>                       with a key from that server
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
      project: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, markdown: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (flags.help) return void console.log(HELP);
  const local = await import('./cli/local.js');

  switch (command) {
    case 'help': case '--help': case '-h': return void console.log(HELP);
    case '--version': return void console.log((await import('./version.js')).VERSION);

    case 'serve': {
      const { runServer } = await import('./server/main.js');
      let key: string | undefined;
      return runServer(env, { database: local.dataDir(env), models: local.modelsDir(env), ownerKey: () => key = local.ownerKey(env) }, (settings) => {
        if (!key) return;
        console.error(`Open ${settings.origin} and sign in with this key: ${key}`);
        if (settings.database === local.dataDir(env)) local.useThis(env, settings.port);
      });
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
      const { IMPORTERS } = await import('./importers/names.js');
      const { memoryHome } = await import('./adapters/home.js');
      const count = (n: number) => `${n} ${n === 1 ? 'turn' : 'turns'}`;
      for (const b of backlog(HOST_IDS, env)) {
        if (b.turns) console.log(`Waiting    ${b.platform}: ${count(b.turns)} not sent yet${up && b.turns > 5 ? `; if this does not shrink, run "agent-memory connect ${b.platform}" again` : ''}`);
        if (b.held) console.log(`           ${b.platform}: ${count(b.held)} kept back, because ${b.held === 1 ? 'it was' : 'they were'} meant for another memory. Connect that one again to send ${b.held === 1 ? 'it' : 'them'}.`);
        // Connecting again cannot help these: nothing says where they belong.
        if (b.old) console.log(`           ${b.platform}: ${count(b.old)} from before version 0.9 cannot be sent. ${IMPORTERS.some((name) => name === b.platform) ? `Run "agent-memory import ${b.platform}" to get those conversations, then delete the files` : 'The files are'} ${b.platform}.<id>.json in ${join(memoryHome(env), 'spool')}.`);
      }
      if (!up) { process.exitCode = 1; return; }
      if (!local.ownerKeyInUse(env)) return void console.log(`Stored     sign in at ${config.url} to see it`);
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
      const key = local.ownerKeyInUse(env);
      console.log(key ? `${config.url}\nSign in with this key: ${key}` : config.url);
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
      const { MemoryClient } = await import('./client/index.js');
      const where = { scope: flags.project ? 'project' as const : 'user' as const, dryRun: flags['dry-run'] };
      if (flags.url) {
        // This computer gets the key of one agent, and never sees what signs the user in.
        const url = new URL(flags.url).origin;
        if (config.url && config.url !== url) throw new Error(`This computer uses ${config.url}. Run "agent-memory login ${url}" to change that.`);
        if (flags.space || flags.read) throw new Error('An agent cannot choose its own spaces. Connect it, then set them in the dashboard of that server.');
        const token = (env.AGENT_MEMORY_TOKEN || await ask('Key for this agent: ')).trim();
        const me = await new MemoryClient({ url, token, platform }).me();
        if (hostFor(platform)) {
          // Hooks send whole turns, which the server takes only with a key. It would refuse each one, and nobody would see it.
          if (me.channel !== 'hook' || !me.scopes.includes('write')) throw new Error(`This cannot save what you do in ${hostFor(platform)!.name}. Make a key that may read and change memory, on the page that the dashboard links under Connections.`);
          if (me.platform !== platform) throw new Error(`This key is in use for ${me.platform}. Give each agent a key of its own, so that you can tell apart what they wrote.`);
        }
        // Somebody alone on a server has one key and one memory, and the key tells it.
        const memory = me.person && me.organizations ? `${url} ${me.person} ${me.organization ?? ''}` : undefined;
        return report(connect(platform, { ...where, url, token, memory }), flags['dry-run']);
      }
      if (!config.url) throw new Error('Run "agent-memory start" first, or "agent-memory login <url>".');
      // Check the platform's files before asking the server for anything.
      const planned = connect(platform, { ...where, url: config.url, token: config.connections?.[platform]?.token ?? 'planned', dryRun: true });
      if (flags['dry-run']) return report(planned, true);
      const c = await client();
      const token = need((await c.connecting()).key, 'This server gives each agent a key of its own. Use --url.');
      if (!hostFor(platform)) {
        report(planned);
        return void console.log(`\nThis server is yours alone, so an app cannot sign in to it. One that takes a key instead gets this one, as a bearer token:\n${token}\nFor apps that insist on signing in, run the server with Agent Access (docs/self-hosting.md).`);
      }
      const result = connect(platform, { ...where, url: config.url, token });
      const { clientId } = await new MemoryClient({ url: config.url, token, platform }).me();
      const known = (await c.clients()).find((x) => x.id === clientId)!;
      const readSpaces = flags.read?.split(',') ?? (flags.space ? [flags.space] : undefined);
      await c.updateClient(clientId, { ...(known.name === platform && { name: result.name }), writeSpace: flags.space, readSpaces });
      return report(result);
    }
    case 'disconnect': {
      const { disconnect } = await import('./adapters/connect.js');
      const platform = need(args[0], 'Which platform?');
      report(disconnect(platform, { scope: flags.project ? 'project' : 'user', dryRun: flags['dry-run'] }), flags['dry-run']);
      if (!local.ownerKeyInUse(env)) console.log('Its key still works. To end it, remove the agent on the page that the dashboard links under Connections.');
      return;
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
      const [{ importers, detectImporter, IMPORTERS, newStats }, { Effect, Stream }] = await Promise.all([import('./importers/index.js'), import('effect')]);
      const given = need(args[0], 'What should be imported? A file, a folder, or: claude-code, codex.');
      const folders: Record<string, string> = { 'claude-code': join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects'), codex: join(env.CODEX_HOME || join(homedir(), '.codex'), 'sessions') };
      const path = folders[given] ?? given;
      const kind = flags.from ?? (folders[given] ? given : await Effect.runPromise(detectImporter(path)));
      const name = IMPORTERS.find((each) => each === kind);
      if (!name) throw new Error(`Cannot tell what this is. Say it with --from: ${IMPORTERS.join(', ')}.`);
      const c = flags['dry-run'] ? null : await client(60_000);
      const stats = newStats();
      const total = { stored: 0, duplicates: 0, erased: 0, facts: 0 };
      for await (const batch of Stream.toAsyncIterable(importers[name].read(path, { stats }))) {
        const r = await c?.import({ platform: name, space: flags.space, events: batch.events, facts: batch.facts, records: batch.records });
        if (r) for (const k of ['stored', 'duplicates', 'erased', 'facts'] as const) total[k] += r[k];
        if (process.stderr.isTTY) process.stderr.write(`\r${stats.events} turns, ${stats.facts} facts read`);
      }
      if (process.stderr.isTTY) process.stderr.write('\n');
      console.log(`Read ${stats.files} files: ${stats.events} turns, ${stats.facts} facts.`);
      if (c) console.log(`Stored ${total.stored} new turns and ${total.facts} facts; ${total.duplicates} turns were already there${total.erased ? `; ${total.erased} stay erased or forgotten` : ''}.`);
      for (const [reason, n] of Object.entries(stats.skipped)) console.log(`Skipped ${n}: ${reason}`);
      return;
    }
    case 'export': {
      const response = await (await client(600_000)).exportStream(flags.markdown ? 'markdown' : 'jsonl');
      const out = args[0] ? createWriteStream(args[0], { mode: 0o600 }) : Writable.toWeb(process.stdout);
      await response.pipeTo(out instanceof Writable ? Writable.toWeb(out) as WritableStream<Uint8Array> : out as WritableStream<Uint8Array>);
      if (args[0]) console.log(`Written to ${args[0]}.`);
      return;
    }

    case 'login': {
      const url = new URL(need(args[0], 'Which server? For example: agent-memory login https://memory.example.com')).origin;
      if (!(await local.healthy(url, 10_000))) throw new Error(`No memory server answers at ${url}.`);
      // A server that one person has to themselves asks for its key. Any other sends people to where they sign in.
      const { status } = await fetch(`${url}/access/signin`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
      const key = status === 200 ? (env.AGENT_MEMORY_OWNER_KEY || await ask('Owner key: ')).trim() : undefined;
      if (key) await (await import('./client/index.js')).signIn({ url, ownerKey: key });
      const { connections, ownerKey: _, ...config } = local.readConfig(env);
      // Tokens belong to the server that issued them.
      local.saveConfig(env, { ...config, url, ...(key && { ownerKey: key }), ...(config.url === url && { connections }) });
      console.log(`This computer now uses ${url}.${config.url !== url && Object.keys(connections ?? {}).length ? ` Connect your agents again: ${Object.keys(connections!).join(', ')}.` : ''}`);
      if (!key) console.log(`Everyone signs in to it, so each agent needs a key from there: agent-memory connect <platform> --url ${url}`);
      return;
    }

    default: throw new Error(`Unknown command "${command}". See "agent-memory help".`);
  }

  /** Acts as the user, with the owner key. */
  async function client(timeoutMs?: number) {
    const url = need(local.readConfig(env).url, 'Not set up. Run "agent-memory start", or "agent-memory login <url>".');
    const ownerKey = need(local.ownerKeyInUse(env), `This needs you in person, and you sign in to ${url} in the browser. Use the dashboard there.`);
    return (await import('./client/index.js')).signIn({ url, ownerKey, timeoutMs });
  }
}

function need<T>(value: T | undefined, message: string): T & {} {
  if (value === undefined || value === null || value === '') throw new Error(message);
  return value;
}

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
