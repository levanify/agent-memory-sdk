/**
 * Turns on their way to the server. A turn is written here first, sent, and deleted once the server
 * has it, so a dead server, a lost network or a host that kills the hook costs a delay, not a turn.
 * One file per turn: hooks of several sessions run at once and must not share a file. Its name says which memory it is
 * for, because the computer may be connected to another one before the turn could be sent.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { EventInput } from '../types.js';
import { type MemoryClient, MemoryHttpError } from '../client/index.js';
import { connectionFor, isObject, memoryHome, writePrivate, type Env } from './home.js';

const MAX_WAITING = 200;
const PER_RUN = 20;

const dir = (env: Env) => join(memoryHome(env), 'spool');
const read = (file: string): string | undefined => { try { return readFileSync(file, 'utf8'); } catch { return undefined; } };
/** The server checks what is in it, and refuses what it cannot take. */
const isEvent = (value: unknown): value is EventInput => isObject(value);
const parse = (text: string): EventInput | undefined => { try { const value: unknown = JSON.parse(text); return isEvent(value) ? value : undefined; } catch { return undefined; } };
const age = (file: string) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;

/** Oldest first. `whose` begins the name: a platform, or a platform and a memory. */
function waiting(whose: string, env: Env): string[] {
  let names: string[];
  try { names = readdirSync(dir(env)); } catch { return []; }
  return names.filter((n) => n.startsWith(`${whose}.`) && n.endsWith('.json')).map((n) => join(dir(env), n))
    .map((file) => ({ file, at: age(file) })).sort((a, b) => a.at - b.at).map((f) => f.file);
}

export function enqueue(platform: string, memory: string, event: EventInput, env: Env): void {
  const id = createHash('sha256').update(`${event.session}\0${event.turn}`).digest('hex').slice(0, 32);
  writePrivate(join(dir(env), `${platform}.${memory}.${id}.json`), JSON.stringify(event));
  const files = waiting(`${platform}.${memory}`, env);
  for (const file of files.slice(0, Math.max(0, files.length - MAX_WAITING))) rmSync(file, { force: true });
}

/**
 * The same memory has another name now. The old name stays at the end of each file, so that none takes the place of one
 * that is there already; the server keeps the whole of a turn that it gets twice. Doing this again moves what is left.
 */
export function moveWaiting(platform: string, from: string, to: string, env: Env): void {
  if (from === to) return;
  for (const file of waiting(`${platform}.${from}`, env)) {
    const rest = basename(file, '.json').slice(`${platform}.${from}.`.length);
    // A hook may have sent and deleted it meanwhile.
    try { renameSync(file, join(dir(env), `${platform}.${to}.${rest}.${from}.json`)); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  }
}

/**
 * How many turns wait, per platform. A few are on their way; many mean that a hook cannot deliver them. `held` ones are for a
 * memory that is not connected now. `old` ones were written before 0.9 and do not say for which memory they are.
 */
export function backlog(platforms: readonly string[], env: Env): { platform: string; turns: number; held: number; old: number }[] {
  return platforms.map((platform) => {
    const memory = connectionFor(platform, env)?.memory;
    const turns = memory ? waiting(`${platform}.${memory}`, env).length : 0;
    const all = waiting(platform, env);
    const old = all.filter((file) => basename(file).split('.').length === 3).length;
    return { platform, turns, held: all.length - turns - old, old };
  }).filter((b) => b.turns + b.held + b.old > 0);
}

export async function flush(platform: string, memory: string, client: MemoryClient, env: Env): Promise<void> {
  // The newest goes with the oldest, so the turn that just ended does not queue behind an old backlog.
  const files = waiting(`${platform}.${memory}`, env);
  const batch = files.length > PER_RUN ? [...files.slice(0, PER_RUN - 1), files.at(-1)!] : files;
  await Promise.all(batch.map(async (file) => {
    const sent = read(file);
    const event = sent && parse(sent);
    try {
      if (event) await client.ingest(event);
    } catch (error) {
      // A turn the server will never accept must not be sent for ever. Anything else can wait.
      if (!(error instanceof MemoryHttpError && [400, 413, 422].includes(error.status))) return;
    }
    // The turn may have been reported again meanwhile. Then the file holds something new.
    if (read(file) === sent) rmSync(file, { force: true });
  }));
}
