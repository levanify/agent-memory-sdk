/** The server on this computer: started in the background, one per user, with its files under ~/.agent-memory. */
import { spawn, type ChildProcess } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { configFile, memoryHome, readConfig as readConfigFile, saveConfig as saveConfigFile, type Config, type Env } from '../adapters/home.js';
import type { Accounts } from '../core/accounts.js';
import { alive, holderOf, lockFile } from '../core/lock.js';

const DEFAULT_PORT = 7490;

/**
 * What the server on this computer is started with, and the variable each becomes. All of it is kept in
 * the config file, because a hook may start the server again from an app that knows none of these: one
 * that lost the address of a local model would send conversations to a public one. Keys are not kept.
 */
const SETTINGS = {
  llm: 'AGENT_MEMORY_LLM', embed: 'AGENT_MEMORY_EMBED', rerank: 'AGENT_MEMORY_RERANK',
  models: 'AGENT_MEMORY_MODELS', monthlyTokens: 'AGENT_MEMORY_MONTHLY_TOKENS',
  openaiUrl: 'OPENAI_BASE_URL', openaiEmbedUrl: 'OPENAI_EMBED_BASE_URL', anthropicUrl: 'ANTHROPIC_BASE_URL',
} as const;
type Setting = keyof typeof SETTINGS;
type Settings = Partial<Record<Setting, string>>;
const NAMES = Object.keys(SETTINGS) as Setting[];
/** `start` has options for these. */
const OPTIONS = ['llm', 'embed', 'rerank'] as const satisfies Setting[];
export type StartOptions = Pick<Settings, (typeof OPTIONS)[number]> & { port?: number };

const pick = (names: readonly Setting[], value: (name: Setting) => string | undefined): Settings =>
  Object.fromEntries(names.flatMap((n) => { const v = value(n); return v === undefined ? [] : [[n, v]]; }));
/** Empty and "off" both mean not set. */
const without = (value: string | undefined): string | undefined => (value === 'off' ? undefined : value || undefined);
const sameSettings = (a: Settings, b: Settings): boolean => NAMES.every((n) => without(a[n]) === without(b[n]));

export interface LocalConfig extends Config {
  /** Key of the server at `url`, which may be this one or another. */
  ownerKey?: string;
  /** The server on this computer. It keeps its own key, so that using another server for a while does not lock you out. */
  local?: Settings & { port: number; ownerKey?: string; /** Told to stop, so hooks leave it alone. */ stopped?: boolean };
}

export const readConfig = (env: Env): LocalConfig => readConfigFile<LocalConfig>(configFile(env));
export const saveConfig = (env: Env, config: LocalConfig): void => saveConfigFile(configFile(env), config);
export const dataDir = (env: Env) => join(memoryHome(env), 'data');
export const modelsDir = (env: Env) => join(memoryHome(env), 'models');
export const logFile = (env: Env) => join(memoryHome(env), 'server.log');
/** Not "localhost": that may mean ::1, where another program could be listening on the same port. */
const urlOf = (port: number) => `http://127.0.0.1:${port}`;

export async function healthy(url: string, timeoutMs = 1500): Promise<boolean> {
  try {
    const r = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(timeoutMs) });
    return r.ok && typeof (await r.json() as { version?: unknown }).version === 'string';
  } catch { return false; }
}

/** Harmless to call twice: the second copy finds the port or the database taken and leaves. */
function launch(env: Env, local: NonNullable<LocalConfig['local']>): ChildProcess {
  mkdirSync(memoryHome(env), { recursive: true, mode: 0o700 });
  const log = openSync(logFile(env), 'a', 0o600);
  const child = spawn(process.execPath, [process.argv[1]!, 'serve'], {
    detached: true, stdio: ['ignore', log, log],
    env: {
      ...env, AGENT_MEMORY_DATABASE_URL: '', AGENT_MEMORY_ORIGIN: '', HOST: '127.0.0.1', PORT: String(local.port),
      // Also those that are not set. The app around a hook may have an address of its own for a model, which is not where this memory goes.
      ...Object.fromEntries(NAMES.map((n) => [SETTINGS[n], without(local[n]) ?? ''])),
    },
  });
  child.unref();
  closeSync(log);
  return child;
}

/** `reconnect`: agents that were set up for another address and need `connect` again. */
export async function start(env: Env, { port, ...options }: StartOptions): Promise<{ url: string; reconnect: string[] }> {
  const before = readConfig(env);
  const saved: Settings = before.local ?? {};
  const given: Settings = options;
  // A folder is meant from here, and a hook may start the server from anywhere.
  const now = (n: Setting) => (n === 'models' && env[SETTINGS[n]] ? resolve(env[SETTINGS[n]]!) : env[SETTINGS[n]]);
  // An option counts until another one is given. The rest follows the environment, whenever it says something.
  const asked: Settings = { ...pick(OPTIONS, now), ...pick(NAMES, (n) => saved[n]), ...pick(NAMES.filter((n) => !OPTIONS.some((o) => o === n)), now), ...pick(OPTIONS, (n) => given[n]) };
  const wanted = { port: port ?? before.local?.port ?? DEFAULT_PORT, ...pick(NAMES, (n) => without(asked[n])) };
  const url = urlOf(wanted.port);
  const file = lockFile(dataDir(env));
  let pid = holderOf(file);
  /** Whatever a hook starts has the settings in the config file. */
  const same = () => { const { local } = readConfig(env); return local?.port === wanted.port && sameSettings(local, wanted); };
  const other = 'Already running with other settings. Run "agent-memory stop" first.';
  if (pid && !same()) throw new Error(other);
  const ours = { ended: 0 };
  if (!pid) {
    const child = launch(env, wanted);
    pid = child.pid;
    child.once('exit', () => { ours.ended = Date.now(); });
  }
  // The first start creates the database, which can take a while on a busy computer.
  const until = Date.now() + 120_000;
  while (!(holderOf(file) === pid && await healthy(url, 2000))) {
    if (ours.ended) {
      // A hook may have started one a moment before, which has the port already and the database soon. That one will do, if it is the same.
      const holder = holderOf(file);
      if (holder !== undefined && readConfig(env).local && !same()) throw new Error(other);
      const problem = lastLine(logFile(env));
      const beaten = /in use|already open/.test(problem) && Date.now() < ours.ended + 20_000;
      if (!beaten && holder === undefined) throw new Error(`The server did not start: ${problem}`);
      pid = holder ?? pid;
    }
    if (Date.now() > until) throw new Error(`The server did not start: ${lastLine(logFile(env))}`);
    await new Promise((r) => setTimeout(r, 200));
  }
  const after = readConfig(env);
  const ownerKey = after.local?.ownerKey;
  // Tokens belong to the server that issued them. This one may have moved to another port, which is no other server.
  const own = before.url === undefined || (before.local && before.url === urlOf(before.local.port));
  saveConfig(env, { url, ownerKey, local: { ...wanted, ownerKey }, ...(own && { connections: after.connections }) });
  return { url, reconnect: before.url === undefined || before.url === url ? [] : Object.keys(before.connections ?? {}) };
}

/** Stops the process that has the database open, however it was started and whatever it is doing. */
export async function stop(env: Env): Promise<boolean> {
  const config = readConfig(env);
  if (config.local) saveConfig(env, { ...config, local: { ...config.local, stopped: true } });
  const pid = holderOf(lockFile(dataDir(env)));
  if (!pid) return false;
  process.kill(pid, 'SIGTERM');
  for (let i = 0; i < 120 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100));
  if (alive(pid)) throw new Error(`The server (process ${pid}) is still busy stopping.`);
  return true;
}

/** Before the server on this computer answers: there is one user, and it is you, and your key is in the config file. */
export async function ownerReady(env: Env, port: number, accounts: Accounts): Promise<void> {
  const config = readConfig(env);
  const [me] = await accounts.listUsers();
  let key = config.local?.ownerKey;
  if (!me) key = (await accounts.createUser({ name: 'Me' })).ownerKey;
  else if (!key || !(await accounts.principal(key))) key = await accounts.replaceOwnerKey(me.id);
  const url = urlOf(port);
  if (key !== config.local?.ownerKey) {
    saveConfig(env, { ...config, local: { stopped: true, ...config.local, port, ownerKey: key }, ...((!config.url || config.url === url) && { url, ownerKey: key }) });
  }
}

/** Called by hooks: after a restart of the computer, the first agent to open brings memory back. */
export async function reviveIfDown(env: Env): Promise<void> {
  const { url, local } = readConfig(env);
  if (local && !local.stopped && url === urlOf(local.port) && !(await healthy(url, 800))) launch(env, local);
}

function lastLine(file: string): string {
  try { return readFileSync(file, 'utf8').trimEnd().split('\n').at(-1) || 'no message'; } catch { return 'no message'; }
}
