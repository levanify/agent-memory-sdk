/** The server on this computer: started in the background, one per user, with its files under ~/.agent-memory. */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { configFile, isObject, memoryHome, readConfig as readConfigFile, saveConfig as saveConfigFile, type Config, type Env } from '../adapters/home.js';
import { alive, holderOf, lockFile } from '../core/lock-file.js';
import { WHO_DECIDES } from '../server/who-decides.js';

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
type Settings = { [name in Setting]?: string | undefined };
const NAMES = Object.keys(SETTINGS) as Setting[];
/** `start` has options for these. */
const OPTIONS = ['llm', 'embed', 'rerank'] as const satisfies Setting[];
export type StartOptions = Pick<Settings, (typeof OPTIONS)[number]> & { port?: number | undefined };

const pick = (names: readonly Setting[], value: (name: Setting) => string | undefined): Settings =>
  Object.fromEntries(names.flatMap((n) => { const v = value(n); return v === undefined ? [] : [[n, v]]; }));
/** Empty and "off" both mean not set. */
const without = (value: string | undefined): string | undefined => (value === 'off' ? undefined : value || undefined);
const sameSettings = (a: Settings, b: Settings): boolean => NAMES.every((n) => without(a[n]) === without(b[n]));

export interface LocalConfig extends Config {
  /** Of a server elsewhere at `url` that is yours alone. The one on this computer has its key in a file of its own. */
  ownerKey?: string;
  /** The server on this computer. */
  local?: Settings & { port: number; /** Told to stop, so hooks leave it alone. */ stopped?: boolean };
}

export const readConfig = (env: Env): LocalConfig => readConfigFile<LocalConfig>(configFile(env));
export const saveConfig = (env: Env, config: LocalConfig): void => saveConfigFile(configFile(env), config);
export const dataDir = (env: Env) => join(memoryHome(env), 'data');
export const modelsDir = (env: Env) => join(memoryHome(env), 'models');
const keyFile = (env: Env) => join(memoryHome(env), 'owner-key');
export const logFile = (env: Env) => join(memoryHome(env), 'server.log');
/** Not "localhost": that may mean ::1, where another program could be listening on the same port. */
const urlOf = (port: number) => `http://127.0.0.1:${port}`;

export async function healthy(url: string, timeoutMs = 1500): Promise<boolean> {
  try {
    const r = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(timeoutMs) });
    const answer: unknown = await r.json();
    return r.ok && isObject(answer) && typeof answer['version'] === 'string';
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
      // This server is for whoever has its key file. What decides for another program does not decide here.
      ...Object.fromEntries(WHO_DECIDES.map((name) => [name, ''])),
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
  // Tokens belong to the server that issued them. This one may have moved to another port, which is no other server.
  const own = before.url === undefined || (before.local && before.url === urlOf(before.local.port));
  saveConfig(env, { url, local: wanted, ...(own && { connections: after.connections }) });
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

/** The key of whoever uses this computer, made the first time. It is what signs you in, and what your agents' key is made from. */
export function ownerKey(env: Env): string {
  mkdirSync(memoryHome(env), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(keyFile(env), `${randomBytes(24).toString('base64url')}\n`, { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  return readFileSync(keyFile(env), 'utf8').trim();
}

/** The owner key for the server this computer uses. Undefined when people sign in to that one with Agent Access. */
export function ownerKeyInUse(env: Env): string | undefined {
  const { url, local, ownerKey: elsewhere } = readConfig(env);
  return env.AGENT_MEMORY_OWNER_KEY || (local && url === urlOf(local.port) ? ownerKey(env) : elsewhere);
}

/** A server started in the foreground is the one this computer uses, unless it uses one already. */
export function useThis(env: Env, port: number): void {
  const config = readConfig(env);
  if (!config.url) saveConfig(env, { ...config, url: urlOf(port), local: { stopped: true, ...config.local, port } });
}

/** Called by hooks: after a restart of the computer, the first agent to open brings memory back. */
export async function reviveIfDown(env: Env): Promise<void> {
  const { url, local } = readConfig(env);
  if (local && !local.stopped && url === urlOf(local.port) && !(await healthy(url, 800))) launch(env, local);
}

function lastLine(file: string): string {
  try { return readFileSync(file, 'utf8').trimEnd().split('\n').at(-1) || 'no message'; } catch { return 'no message'; }
}
