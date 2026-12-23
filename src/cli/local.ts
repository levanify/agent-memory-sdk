/** The server on this computer: started in the background, one per user, with its files under ~/.agent-memory. */
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { memoryHome, readJson, writePrivate, type Config, type Env } from '../adapters/home.js';
import { DEFAULT_PORT } from '../server/main.js';

export interface LocalConfig extends Config {
  ownerKey?: string;
  /** Present while the server here should be running. */
  local?: { port: number; llm?: string; embed?: string };
}
interface Running { pid: number }

const configFile = (env: Env) => join(memoryHome(env), 'config.json');
export const readConfig = (env: Env): LocalConfig => readJson<LocalConfig>(configFile(env)) ?? {};
export const saveConfig = (env: Env, config: LocalConfig): void => writePrivate(configFile(env), `${JSON.stringify(config, null, 2)}\n`);
export const dataDir = (env: Env) => join(memoryHome(env), 'data');
const pidFile = (env: Env) => join(memoryHome(env), 'server.json');
export const logFile = (env: Env) => join(memoryHome(env), 'server.log');

export async function healthy(url: string, timeoutMs = 1500): Promise<boolean> {
  try {
    const r = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(timeoutMs) });
    return r.ok && typeof (await r.json() as { version?: unknown }).version === 'string';
  } catch { return false; }
}

/** Start it if it is not there. Harmless to call twice: the second copy finds the port taken and leaves. */
export function launch(env: Env, config: LocalConfig): void {
  const { port, llm, embed } = config.local!;
  mkdirSync(memoryHome(env), { recursive: true, mode: 0o700 });
  const log = openSync(logFile(env), 'a', 0o600);
  const child = spawn(process.execPath, [process.argv[1]!, 'serve', '--local'], {
    detached: true, stdio: ['ignore', log, log],
    env: { ...env, HOST: '127.0.0.1', PORT: String(port), ...(llm && { AGENT_MEMORY_LLM: llm }), ...(embed && { AGENT_MEMORY_EMBED: embed }) },
  });
  child.unref();
  closeSync(log);
}

export async function start(env: Env, options: { port?: number; llm?: string; embed?: string }): Promise<string> {
  const config = readConfig(env);
  const port = options.port ?? config.local?.port ?? DEFAULT_PORT;
  // Not "localhost": that may mean ::1, where another program could be listening on the same port.
  const url = `http://127.0.0.1:${port}`;
  const local = { port, llm: options.llm ?? config.local?.llm, embed: options.embed ?? config.local?.embed };
  if (await healthy(url)) {
    if (JSON.stringify(local) !== JSON.stringify({ port: config.local?.port, llm: config.local?.llm, embed: config.local?.embed })) throw new Error('Already running with other settings. Run "agent-memory stop" first.');
    return url;
  }
  saveConfig(env, { ...config, url, local });
  launch(env, { ...config, local });
  // The first start creates the database, which takes a few seconds.
  for (let i = 0; i < 120; i++) {
    if (await healthy(url, 60_000) && readConfig(env).ownerKey) return url;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`The server did not start. See ${logFile(env)}.`);
}

export async function stop(env: Env): Promise<boolean> {
  const config = readConfig(env);
  const running = readJson<Running>(pidFile(env));
  const { local, ...rest } = config;
  // Without `local`, the hooks no longer start it again.
  if (local) saveConfig(env, rest);
  if (!running || !local || !(await healthy(`http://127.0.0.1:${local.port}`))) return false;
  process.kill(running.pid, 'SIGTERM');
  for (let i = 0; i < 100 && alive(running.pid); i++) await new Promise((r) => setTimeout(r, 100));
  return !alive(running.pid);
}

export const markRunning = (env: Env): void => {
  writePrivate(pidFile(env), JSON.stringify({ pid: process.pid } satisfies Running));
  process.once('exit', () => rmSync(pidFile(env), { force: true }));
};

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Called by hooks: after a restart of the computer, the first agent to open brings memory back. */
export function reviveIfDown(env: Env): void {
  const config = readConfig(env);
  if (!config.local) return;
  const running = readJson<Running>(pidFile(env));
  if (!running || !alive(running.pid)) launch(env, config);
}
