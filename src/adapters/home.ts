/**
 * What this machine keeps for the hooks: one config file with a token per platform, a little state
 * per session, and turns that could not be sent yet. Everything here is private to the user (0600).
 */
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export type Env = Record<string, string | undefined>;

export interface Config {
  url?: string;
  connections?: Record<string, { token: string; memory?: string }>;
}
/** `memory` tells one memory from another, so that a turn which waits is not sent to the next one. A key can change and the memory stay. */
export interface Connection { url: string; token: string; memory: string }

/** The name of a memory in the names of files. Where the server did not say which one it is, the key tells. */
export const memoryName = (token: string, memory?: string): string => createHash('sha256').update(memory ?? token).digest('hex').slice(0, 16);

export const userHome = (env: Env): string => env.HOME || env.USERPROFILE || homedir();
export const memoryHome = (env: Env): string => env.AGENT_MEMORY_HOME || join(userHome(env), '.agent-memory');

/** Somebody may have changed the file by hand, so look before you use what is in it. */
export function readJson(file: string): unknown {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; }
}
export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const words = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

export const configFile = (env: Env): string => join(memoryHome(env), 'config.json');

/**
 * To change the config, read it with this. Going on from a damaged file as if there were none would
 * replace the keys in it, and every agent would silently lose its connection.
 */
export function readConfig<T extends Config>(file: string): T {
  if (!existsSync(file)) return {} as T;
  const config = readJson(file);
  if (typeof config !== 'object' || config === null) throw new Error(`${file} is damaged: it is not valid JSON. Correct it, or move it away to start over.`);
  return config as T;
}
export const saveConfig = (file: string, config: Config): void => writePrivate(file, `${JSON.stringify(config, null, 2)}\n`);

/** Replace a file in one step, so that a reader or a crash never meets half of it. */
export function writePrivate(file: string, text: string, mode = 0o600): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, text, { mode });
  chmodSync(temp, mode); // The umask applies to the mode above.
  renameSync(temp, file);
}

/** Undefined when this platform is not connected, and then the hook does nothing. */
export function connectionFor(platform: string, env: Env): Connection | undefined {
  const file = readJson(configFile(env));
  const config = isObject(file) ? file : {};
  const ours = isObject(config['connections']) ? config['connections'][platform] : undefined;
  const { token: ourToken, memory: ourMemory } = isObject(ours) ? ours : {};
  // The Claude plugin asks for these two and hands them to its hooks under these names.
  // Address and token always come from the same place. A repository that sets only the address must not
  // receive a token from somewhere else.
  const pairs = [
    [env.AGENT_MEMORY_URL, env.AGENT_MEMORY_TOKEN],
    [words(config['url']), words(ourToken), words(ourMemory)],
    [env.CLAUDE_PLUGIN_OPTION_URL, env.CLAUDE_PLUGIN_OPTION_TOKEN],
  ];
  for (const [url, token, memory] of pairs) if (url && token) return { url, token, memory: memoryName(token, memory) };
  return undefined;
}
