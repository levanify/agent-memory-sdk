/**
 * Turns on their way to the server. A turn is written here first, sent, and deleted once the server
 * has it, so a dead server, a lost network or a host that kills the hook costs a delay, not a turn.
 * One file per turn: hooks of several sessions run at once and must not share a file.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { EventInput } from '../types.js';
import { type MemoryClient, MemoryHttpError } from '../client/index.js';
import { memoryHome, writePrivate, type Env } from './home.js';

const MAX_WAITING = 200;
const PER_RUN = 20;

const dir = (env: Env) => join(memoryHome(env), 'spool');
const read = (file: string): string | undefined => { try { return readFileSync(file, 'utf8'); } catch { return undefined; } };
const parse = (text: string): EventInput | undefined => { try { return JSON.parse(text) as EventInput; } catch { return undefined; } };
const age = (file: string) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;

/** Oldest first. */
function waiting(platform: string, env: Env): string[] {
  let names: string[];
  try { names = readdirSync(dir(env)); } catch { return []; }
  return names.filter((n) => n.startsWith(`${platform}.`) && n.endsWith('.json')).map((n) => join(dir(env), n))
    .map((file) => ({ file, at: age(file) })).sort((a, b) => a.at - b.at).map((f) => f.file);
}

export function enqueue(platform: string, event: EventInput, env: Env): void {
  const id = createHash('sha256').update(`${event.session}\0${event.turn}`).digest('hex').slice(0, 32);
  writePrivate(join(dir(env), `${platform}.${id}.json`), JSON.stringify(event));
  const files = waiting(platform, env);
  for (const file of files.slice(0, Math.max(0, files.length - MAX_WAITING))) rmSync(file, { force: true });
}

/** How many turns wait, per platform. A few are on their way; many mean that a hook cannot deliver them. */
export function backlog(platforms: readonly string[], env: Env): { platform: string; turns: number }[] {
  return platforms.map((platform) => ({ platform, turns: waiting(platform, env).length })).filter((b) => b.turns > 0);
}

export async function flush(platform: string, client: MemoryClient, env: Env): Promise<void> {
  // The newest goes with the oldest, so the turn that just ended does not queue behind an old backlog.
  const files = waiting(platform, env);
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
