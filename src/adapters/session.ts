/** What a hook must remember between its runs: the prompt being answered, and what this session has already been shown. */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isObject, memoryHome, readJson, writePrivate, type Env } from './home.js';

export interface Turn {
  id: string;
  user: string;
  at: string;
  /** Kept after the turn ended, because a host may report the end of one turn twice. */
  done: boolean;
  /** Ended, but background work may bring the agent back to the same prompt. */
  unfinished?: boolean | undefined;
  /** The answer, on hosts that report it before the turn ends. */
  assistant?: string | undefined;
  /** Known from the start to carry words the user did not write. */
  external?: boolean | undefined;
}
export interface SessionState { shown: string[]; turn?: Turn }

const isTurn = (value: unknown): value is Turn => isObject(value) && [value['id'], value['user'], value['at']].every((each) => typeof each === 'string');
/** A damaged file must not stop the hooks of its session, so what is wrong in it is left out. */
function stateIn(file: string): SessionState {
  const state = readJson(file);
  if (!isObject(state)) return { shown: [] };
  const { shown, turn } = state;
  return { shown: Array.isArray(shown) ? shown.filter((id) => typeof id === 'string') : [], ...(isTurn(turn) && { turn }) };
}

const KEEP_MS = 14 * 24 * 3600 * 1000;

export class Session {
  readonly state: SessionState;
  private readonly dir: string;
  private readonly file: string;

  constructor(platform: string, session: string, env: Env) {
    this.dir = join(memoryHome(env), 'state');
    this.file = join(this.dir, `${platform}-${createHash('sha256').update(session).digest('hex').slice(0, 24)}`);
    this.state = stateIn(`${this.file}.json`);
  }

  save(): void { writePrivate(`${this.file}.json`, JSON.stringify(this.state)); }
  show(ids: string[]): void { this.state.shown = [...new Set([...this.state.shown, ...ids])].slice(-500); }

  // A file of its own, not part of the state: tools run in parallel and would overwrite each other.
  markExternal(): void { writePrivate(`${this.file}.external`, ''); }
  get external(): boolean { return existsSync(`${this.file}.external`); }
  clearExternal(): void { rmSync(`${this.file}.external`, { force: true }); }

  /** Sessions end without telling us, so old files are removed when a new one starts. */
  prune(): void {
    for (const name of readdirSync(this.dir)) {
      const file = join(this.dir, name);
      if (Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) > KEEP_MS) rmSync(file, { force: true });
    }
  }
}
