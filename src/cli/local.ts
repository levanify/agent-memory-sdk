/** The server on this computer: started in the background, one per user, with its files under ~/.agent-memory. */
import { spawn, type ChildProcess } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { memoryHome, readJson, writePrivate, type Config, type Env } from '../adapters/home.js';
import type { Accounts } from '../core/accounts.js';
import { alive, holderOf, lockFile } from '../core/lock.js';

const DEFAULT_PORT = 7490;

export interface LocalConfig extends Config {
  /** Key of the server at `url`, which may be this one or another. */
  ownerKey?: string;
  /** The server on this computer. It keeps its own key, so that using another server for a while does not lock you out. */
  local?: { port: number; llm?: string; embed?: string; rerank?: 'on' | 'off'; ownerKey?: string; /** Told to stop, so hooks leave it alone. */ stopped?: boolean };
}

const configFile = (env: Env) => join(memoryHome(env), 'config.json');
export const readConfig = (env: Env): LocalConfig => readJson<LocalConfig>(configFile(env)) ?? {};
export const saveConfig = (env: Env, config: LocalConfig): void => writePrivate(configFile(env), `${JSON.stringify(config, null, 2)}\n`);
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
function launch(env: Env, { port, llm, embed, rerank }: NonNullable<LocalConfig['local']>): ChildProcess {
  mkdirSync(memoryHome(env), { recursive: true, mode: 0o700 });
  const log = openSync(logFile(env), 'a', 0o600);
  const child = spawn(process.execPath, [process.argv[1]!, 'serve'], {
    detached: true, stdio: ['ignore', log, log],
    env: { ...env, AGENT_MEMORY_DATABASE_URL: '', AGENT_MEMORY_ORIGIN: '', HOST: '127.0.0.1', PORT: String(port), AGENT_MEMORY_LLM: llm ?? '', AGENT_MEMORY_EMBED: embed ?? '', AGENT_MEMORY_RERANK: rerank ?? '' },
  });
  child.unref();
  closeSync(log);
  return child;
}

/** `reconnect`: agents that were set up for another address and need `connect` again. */
export async function start(env: Env, options: { port?: number; llm?: string; embed?: string; rerank?: 'on' | 'off' }): Promise<{ url: string; reconnect: string[] }> {
  const before = readConfig(env);
  const wanted = { port: options.port ?? before.local?.port ?? DEFAULT_PORT, llm: options.llm ?? before.local?.llm ?? env.AGENT_MEMORY_LLM, embed: options.embed ?? before.local?.embed ?? env.AGENT_MEMORY_EMBED, rerank: options.rerank ?? before.local?.rerank ?? (env.AGENT_MEMORY_RERANK === 'on' ? 'on' : undefined) };
  const url = urlOf(wanted.port);
  const file = lockFile(dataDir(env));
  let pid = holderOf(file);
  const same = before.local && (['port', 'llm', 'embed'] as const).every((k) => (before.local![k] || undefined) === (wanted[k] || undefined)) && (before.local.rerank ?? 'off') === (wanted.rerank ?? 'off');
  if (pid && !same) throw new Error('Already running with other settings. Run "agent-memory stop" first.');
  const started = { ended: false };
  if (!pid) {
    const child = launch(env, wanted);
    pid = child.pid;
    child.once('exit', () => { started.ended = true; });
  }
  // The first start creates the database, which can take a while on a busy computer.
  const until = Date.now() + 120_000;
  while (!(holderOf(file) === pid && await healthy(url, 2000))) {
    if (started.ended || Date.now() > until) throw new Error(`The server did not start: ${lastLine(logFile(env))}`);
    await new Promise((r) => setTimeout(r, 200));
  }
  const now = readConfig(env);
  const ownerKey = now.local?.ownerKey;
  // Tokens belong to the server that issued them. This one may have moved to another port, which is no other server.
  const ours = before.url === undefined || (before.local && before.url === urlOf(before.local.port));
  saveConfig(env, { url, ownerKey, local: { ...wanted, ownerKey }, ...(ours && { connections: now.connections }) });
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
