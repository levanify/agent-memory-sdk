/** Who has an embedded database open. The command line and its hooks read this too, so it loads nothing but Node. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/** The locks of this process. */
export const held = new Set<string>();

export const lockFile = (folder: string): string => `${folder.replace(/[\\/]+$/, '')}.lock`;

/** What a process runs as. Process numbers are reused, so a number alone does not say who it is. Undefined where `ps` cannot tell. */
function commandOf(pid: number): string | undefined {
  try { return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined; } catch { return undefined; }
}
export function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** What the file says. The same since the first version. */
export const markOf = (pid: number, command = commandOf(pid)): string => JSON.stringify({ pid, command });
const readIfThere = (file: string): string => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };

/** The process that has the database open, if there is one. */
export function holderOf(file: string): number | undefined {
  const said = readIfThere(file);
  const pid = Number(/^\{"pid":(\d+)(?:,.*)?\}$/s.exec(said)?.[1] ?? 0);
  if (!pid) return undefined;
  if (pid === process.pid) return held.has(file) ? pid : undefined;
  if (!alive(pid)) return undefined;
  const now = commandOf(pid);
  return now && said.includes('"command":"') && said !== markOf(pid, now) ? undefined : pid;
}
