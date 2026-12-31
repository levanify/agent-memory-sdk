/** One process per embedded database: a second one on the same folder loses what either of them writes. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

interface Holder { pid: number; command: string | undefined }
const held = new Set<string>();

export const lockFile = (folder: string): string => `${folder.replace(/[\\/]+$/, '')}.lock`;

/** What a process runs as. Process numbers are reused, so a number alone does not say who it is. Undefined where `ps` cannot tell. */
function commandOf(pid: number): string | undefined {
  try { return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined; } catch { return undefined; }
}
export function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** The process that has the database open, if there is one. */
export function holderOf(file: string): number | undefined {
  let h: Holder;
  try { h = JSON.parse(readFileSync(file, 'utf8')) as Holder; } catch { return undefined; }
  if (!Number.isInteger(h.pid) || h.pid <= 0) return undefined;
  if (h.pid === process.pid) return held.has(file) ? h.pid : undefined;
  if (!alive(h.pid)) return undefined;
  const now = commandOf(h.pid);
  return h.command && now && h.command !== now ? undefined : h.pid;
}

/**
 * SQLite locks the file with the operating system. So it ends with its process, however that ends, and holds between containers
 * that share a volume. Process numbers do not: the server of each container has the same one. The file stays, because without it
 * two processes could lock two files of one name.
 */
function exclusive(file: string): () => void {
  const lock = new DatabaseSync(file);
  try { lock.exec('begin exclusive'); } catch (e) {
    lock.close();
    if ((e as { errcode?: number }).errcode !== 5) throw e; // 5 is SQLITE_BUSY
    throw new Error('This memory is already open in another process. Run "agent-memory stop" first.', { cause: e });
  }
  return () => lock.close();
}

export function lock(file: string): () => void {
  const free = exclusive(`${file}.db`);
  try {
    const unmark = mark(file);
    return () => { unmark(); free(); };
  } catch (e) { free(); throw e; }
}
/** For the database package, which makes everything else around the folder. */
export async function hold(folder: string): Promise<() => void> {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return lock(lockFile(folder));
}

/** Says which process it is, for `agent-memory stop`. It was the only lock until 0.9.0, which can still be running. */
function mark(file: string): () => void {
  const mine = JSON.stringify({ pid: process.pid, command: commandOf(process.pid) } satisfies Holder);
  for (let i = 0; ; i++) {
    try { writeFileSync(file, mine, { flag: 'wx', mode: 0o600 }); break; } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || i > 2) throw e;
      const pid = holderOf(file);
      if (pid) throw new Error(`This memory is already open in another process (${pid}). Run "agent-memory stop" first.`);
      rmSync(file, { force: true }); // Left behind by a process that was killed.
    }
  }
  held.add(file);
  const unlock = () => { if (held.delete(file)) rmSync(file, { force: true }); };
  process.once('exit', unlock);
  return () => { process.off('exit', unlock); unlock(); };
}
