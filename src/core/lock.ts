/** One process per embedded database: a second one on the same folder loses what either of them writes. */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Result, Schema } from 'effect';
import { held, holderOf, lockFile, markOf } from './lock-file.js';

/** The folder is somebody else's now, or it cannot be written. */
class NotLocked extends Schema.TaggedError<NotLocked, { readonly brand: unique symbol }>()('NotLocked', { message: Schema.String }) {}
type Release = () => void;
const inUse = (pid?: number) => new NotLocked({ message: `This memory is already open in another process${pid ? ` (${pid})` : ''}. Run "agent-memory stop" first.` });
const hasCode = (e: unknown, field: 'code' | 'errcode', code: string | number) => e instanceof Error && Object.entries(e).some(([name, value]) => name === field && value === code);
const failed = (e: unknown) => (hasCode(e, 'errcode', 5) ? inUse() : new NotLocked({ message: e instanceof Error ? e.message : String(e) })); // 5 is SQLITE_BUSY
const attempt = <A>(work: () => A) => Result.try({ try: work, catch: (e) => e });

/**
 * SQLite locks the file with the operating system. So it ends with its process, however that ends, and holds between containers
 * that share a volume. Process numbers do not: the server of each container has the same one. The file stays, because without it
 * two processes could lock two files of one name.
 */
const exclusive = (file: string): Result.Result<Release, NotLocked> => Result.mapError(Result.flatMap(attempt(() => new DatabaseSync(file)), (lock) => {
  const taken = attempt(() => lock.exec('begin exclusive'));
  if (Result.isFailure(taken)) lock.close();
  return Result.map(taken, () => () => lock.close());
}), failed);

/** Says which process it is, for `agent-memory stop`. It was the only lock until 0.9.0, which can still be running. */
function mark(file: string, tries = 3): Result.Result<Release, NotLocked> {
  const written = attempt(() => writeFileSync(file, markOf(process.pid), { flag: 'wx', mode: 0o600 }));
  if (Result.isFailure(written)) {
    if (!hasCode(written.failure, 'code', 'EEXIST') || tries === 0) return Result.fail(failed(written.failure));
    const pid = holderOf(file);
    if (pid) return Result.fail(inUse(pid));
    rmSync(file, { force: true }); // Left behind by a process that was killed.
    return mark(file, tries - 1);
  }
  held.add(file);
  const unlock = () => { if (held.delete(file)) rmSync(file, { force: true }); };
  process.once('exit', unlock);
  return Result.succeed(() => { process.off('exit', unlock); unlock(); });
}

const lock = (file: string) => Result.flatMap(exclusive(`${file}.db`), (free) => {
  const marked = mark(file);
  if (Result.isFailure(marked)) free();
  return Result.map(marked, (unmark) => () => { unmark(); free(); });
});

/** For the database package, which makes everything else around the folder, and which takes a promise. */
export const hold = (folder: string): Promise<Release> => {
  const made = Result.mapError(attempt(() => mkdirSync(folder, { recursive: true, mode: 0o700 })), failed);
  const taken = Result.flatMap(made, () => lock(lockFile(folder)));
  return Result.isSuccess(taken) ? Promise.resolve(taken.success) : Promise.reject(taken.failure);
};
