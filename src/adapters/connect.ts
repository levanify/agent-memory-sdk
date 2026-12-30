/** Connects an agent platform to memory by editing its config files, and takes exactly that out again. */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply, plan, repositoryOf, type Edit, type FileChange } from './edits.js';
import { configFile, memoryName, readConfig, saveConfig, type Config, type Env } from './home.js';
import { HOOK_EVENTS, HOSTS, hostFor, mcpUrl, type ConnectContext, type Host, type HostId } from './hosts/index.js';
import { moveWaiting } from './spool.js';
import { INSTRUCTIONS_SNIPPET, MCP_ONLY, type McpOnlyId } from './mcp-only.js';

export type { FileChange } from './edits.js';
export type Platform = HostId | McpOnlyId;
export const PLATFORMS = [...Object.keys(HOSTS), ...Object.keys(MCP_ONLY)] as Platform[];

export interface DisconnectOptions {
  /** `project` writes the hooks and the skill into `dir` instead, for one repository. Never the token. */
  scope?: 'user' | 'project' | undefined;
  /** The project folder. Defaults to the current one. */
  dir?: string | undefined;
  /** Report what would change and write nothing. */
  dryRun?: boolean | undefined;
  /** The user's home folder, for tests. */
  home?: string | undefined;
}
export interface ConnectOptions extends DisconnectOptions {
  url: string;
  /** The agent's key. Required for platforms with hooks; the others sign in themselves. */
  token?: string | undefined;
  /** Which memory the key opens, if the server says. Another key of the same memory then gets the turns that wait. */
  memory?: string | undefined;
  /** How to start this program. Defaults to `agent-memory`, found on the PATH. */
  command?: string | undefined;
}

export interface ConnectResult {
  platform: Platform;
  name: string;
  /** `hooks`: captured and recalled automatically. `mcp`: only when the model calls a tool. */
  kind: 'hooks' | 'mcp';
  /** Done, or with dryRun, planned. */
  changes: FileChange[];
  backups: string[];
  nextSteps: string[];
  /** For the user to paste, on platforms that have no files to edit. */
  mcpUrl?: string;
  instructions?: string;
}

export function connect(platform: string, options: ConnectOptions): ConnectResult {
  const url = checkUrl(options.url);
  const host = hostFor(platform);
  if (!host) return manual(platform, url);
  if (!options.token) throw new Error(`Connecting ${host.name} needs a token.`);
  const where = locate(options);
  const context = contextFor(host, options, url, options.token);
  const changes = plan([...host.edits(context), skillFor(host, context)], 'add', isOurs(host.id));
  const config: Config = readConfig(where.config);
  const next: Config = { ...config, url, connections: { ...config.connections, [host.id]: { token: options.token, ...(options.memory !== undefined && { memory: options.memory }) } } };
  const configChanges = JSON.stringify(next) === JSON.stringify(config) ? [] : [configChange(where.config, host.id)];
  let backups: string[] = [];
  if (!options.dryRun) {
    const before = config.connections?.[host.id];
    if (before?.token === options.token && config.url === url) {
      // The same key opens the same memory, so what waits goes along. First, because a second try still finds the old name in
      // the config. And always from the name of the key, under which a hook that began earlier may have written since.
      for (const old of new Set([memoryName(before.token, before.memory), memoryName(before.token)])) moveWaiting(host.id, old, memoryName(options.token, options.memory), where.env);
    }
    if (configChanges.length) saveConfig(where.config, next);
    backups = apply(changes);
  }
  return {
    platform: host.id, name: host.name, kind: 'hooks', backups,
    changes: [...configChanges, ...changes.map(describe)],
    nextSteps: [
      ...changes.filter((c) => c.secret && repositoryOf(c.path)).map((c) => `Careful: ${c.path} now holds a token and is part of the git repository ${repositoryOf(c.path)}. Do not commit it.`),
      ...host.next, ...(context.scope === 'project' ? ['These files are in the repository. Commit them only if everyone who uses it has agent-memory.'] : [])],
  };
}

export function disconnect(platform: string, options: DisconnectOptions = {}): ConnectResult {
  const host = hostFor(platform);
  if (!host) {
    const { name } = mcpOnly(platform);
    return { platform: platform as Platform, name, kind: 'mcp', changes: [], backups: [], nextSteps: [`Remove the agent-memory server in ${name}'s settings, and the lines about it from your custom instructions.`] };
  }
  const where = locate(options);
  const context = contextFor(host, options, 'http://unused', 'unused');
  const edits = host.edits(context);
  const skill = skillFor(host, context);
  // Several platforms read the same skill folder. The last one out removes it.
  const shared = Object.values(HOSTS).some((other) => other !== host && skillFor(other, context).file === skill.file && isConnected(other, context));
  const changes = plan(shared ? edits : [...edits, skill], 'remove', isOurs(host.id));

  const config: Config = readConfig(where.config);
  // After removing it from one project, the token is still needed if the user's own files use it.
  const keepToken = context.scope === 'project' && isConnected(host, contextFor(host, { home: options.home }, 'http://unused', 'unused'));
  const configChanged = !keepToken && config.connections?.[host.id] !== undefined;
  if (!options.dryRun) {
    apply(changes);
    if (configChanged) {
      const { [host.id]: _, ...connections } = config.connections!;
      saveConfig(where.config, { ...config, connections });
    }
  }
  return {
    platform: host.id, name: host.name, kind: 'hooks', backups: [],
    changes: [...changes.map(describe), ...(configChanged ? [configChange(where.config, host.id)] : [])],
    nextSteps: [`Sessions of ${host.name} that are already open keep the hooks until they end.`],
  };
}

function manual(platform: string, url: string): ConnectResult {
  const { name, steps, note } = mcpOnly(platform);
  const mcp = mcpUrl(url);
  return {
    platform: platform as Platform, name, kind: 'mcp', changes: [], backups: [], mcpUrl: mcp, instructions: INSTRUCTIONS_SNIPPET,
    nextSteps: [
      ...(url.startsWith('https://') ? [] : [`${name} runs in the cloud and cannot reach ${url}. Give the server a public https address first.`]),
      ...steps(mcp), `Paste the instructions into ${name}'s custom instructions. It has no hooks, so it uses memory only when the model decides to.`, ...(note ? [note] : []),
    ],
  };
}

function mcpOnly(platform: string) {
  if (!Object.hasOwn(MCP_ONLY, platform)) throw new Error(`Unknown platform "${platform}". Known: ${PLATFORMS.join(', ')}.`);
  return MCP_ONLY[platform as McpOnlyId] as { name: string; steps: (url: string) => string[]; note?: string };
}

function checkUrl(url: string): string {
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) throw new Error(`"${url}" is not an http or https address.`);
  return url.replace(/\/+$/, '');
}

const locate = ({ home }: DisconnectOptions) => ({ config: configFile(envFor(home)), env: envFor(home) });
/** A caller that names a home gets exactly that home, whatever this process's variables say. */
const envFor = (home: string | undefined): Env => (home ? { HOME: home } : process.env);

function contextFor(host: Host, options: DisconnectOptions & { command?: string | undefined }, url: string, token: string): ConnectContext {
  const scope = options.scope ?? 'user';
  const program = options.command ?? (host.bareEnvironment ? `"${process.execPath}" "${fileURLToPath(new URL('../cli.js', import.meta.url))}"` : 'agent-memory');
  return {
    scope, url, token, platform: host.id, env: envFor(options.home),
    root: scope === 'project' ? options.dir ?? process.cwd() : options.home ?? homedir(),
    command: (event) => `${program} hook ${host.id} ${event}`,
  };
}

/** Our hooks are known by the end of their command, whichever way the program is started. */
const isOurs = (id: HostId) => {
  const pattern = new RegExp(` hook ${id} (${HOOK_EVENTS.join('|')})"`);
  return (item: unknown): boolean => pattern.test(String(JSON.stringify(item)));
};

function isConnected(host: Host, context: ConnectContext): boolean {
  try {
    return plan(host.edits({ ...context, command: (event) => `agent-memory hook ${host.id} ${event}` }), 'remove', isOurs(host.id)).length > 0;
  } catch { return true; } // A file we cannot read may still use what we share with it.
}

/** ~/.agents/skills is read by every host here except Claude Code. */
function skillFor(host: Host, c: ConnectContext): Edit & { kind: 'file' } {
  const claude = host.id === 'claude-code';
  const folder = claude && c.env.CLAUDE_CONFIG_DIR && c.scope === 'user' ? c.env.CLAUDE_CONFIG_DIR : join(c.root, claude ? '.claude' : '.agents');
  // A skill's name must be its folder's name, and "memory" alone could be someone else's.
  const text = readFileSync(new URL('../../skills/memory/SKILL.md', import.meta.url), 'utf8').replace(/^name: memory$/m, 'name: agent-memory');
  return { kind: 'file', file: join(folder, 'skills/agent-memory/SKILL.md'), text, mark: 'source: agent-memory-sdk' };
}

const configChange = (path: string, id: string): FileChange => ({ path, action: existsSync(path) ? 'update' : 'create', entries: ['url', `connections.${id}`] });
const describe = ({ path, action, entries }: FileChange): FileChange => ({ path, action, entries });
