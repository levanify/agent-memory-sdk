/**
 * Small changes to config files that belong to the user and to other programs. Each edit can be
 * added and removed again. Everything else in a file stays as it was, in the same order.
 */
import { copyFileSync, existsSync, readFileSync, realpathSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readJson, writePrivate } from './home.js';

type Json = Record<string, unknown>;

export type Edit = { file: string; /** Puts a token into the file, which then becomes private to the user. */ secret?: boolean } & (
  /** A key that is ours, whole. */
  | { kind: 'key'; path: string[]; value: unknown }
  /** One item of ours in a list that others use too. */
  | { kind: 'item'; path: string[]; value: unknown }
  /** Something the host requires in its file, such as a version. Only written when missing. */
  | { kind: 'need'; path: string[]; value: unknown }
  /** A TOML table, appended between two marker lines. */
  | { kind: 'toml'; table: string; text: string }
  /** A file that is ours, whole. `mark` is a line in it that tells it from someone else's file at the same path. */
  | { kind: 'file'; text: string; mark: string }
);

export interface FileChange {
  path: string;
  action: 'create' | 'update' | 'delete';
  /** The entries of ours that the change adds or removes. */
  entries: string[];
}
export interface PlannedChange extends FileChange {
  text: string | null;
  secret: boolean;
  /** The file has nothing of ours yet, so this is the moment to keep a copy. */
  backup: boolean;
}

/** The git work tree a file really lives in, links followed. A token written there may end up published. */
export function repositoryOf(file: string): string | undefined {
  let folder = dirname(existsSync(file) ? realpathSync(file) : file);
  for (;;) {
    if (existsSync(join(folder, '.git'))) return folder;
    if (dirname(folder) === folder) return undefined;
    folder = dirname(folder);
  }
}

export const backupOf = (file: string): string => `${file}.agent-memory.bak`;
const START = '# >>> added by agent-memory, removed by `agent-memory disconnect` >>>';
const END = '# <<< agent-memory <<<';

/** Works out every change before any is made, so that a file we cannot read stops us before we touch the others. */
export function plan(edits: Edit[], direction: 'add' | 'remove', isOurs: (item: unknown) => boolean): PlannedChange[] {
  const changes: PlannedChange[] = [];
  for (const file of new Set(edits.map((e) => e.file))) {
    const mine = edits.filter((e) => e.file === file);
    const before = existsSync(file) ? readFileSync(file, 'utf8') : null;
    const { text, had } = mine[0]!.kind === 'file' ? wholeFile(mine[0] as Edit & { kind: 'file' }, direction, before)
      : mine[0]!.kind === 'toml' ? toml(mine[0] as Edit & { kind: 'toml' }, direction, before)
        : json(mine, direction, before, isOurs);
    if (text === before) continue;
    changes.push({
      path: file, text, action: before === null ? 'create' : text === null ? 'delete' : 'update',
      entries: mine.flatMap((e) => (e.kind === 'need' ? [] : e.kind === 'file' ? ['whole file'] : e.kind === 'toml' ? [e.table] : [e.path.join('.')])),
      secret: mine.some((e) => e.secret), backup: before !== null && !had && mine[0]!.kind !== 'file',
    });
  }
  return changes;
}

/** Returns the backups it made. */
export function apply(changes: PlannedChange[]): string[] {
  const backups: string[] = [];
  for (const { path, text, secret, backup } of changes) {
    if (text === null) {
      rmSync(path, { force: true });
      try { rmdirSync(dirname(path)); } catch { /* Not empty, so not only ours. */ }
      continue;
    }
    // People keep these files in a dotfiles repository behind a link. Write to the target, not over the link.
    const target = existsSync(path) ? realpathSync(path) : path;
    if (backup) { copyFileSync(target, backupOf(path)); backups.push(backupOf(path)); }
    const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600;
    writePrivate(target, text, secret ? mode & 0o700 : mode);
  }
  return backups;
}

interface Result { text: string | null; /** Something of ours was already there. */ had: boolean }

function wholeFile(edit: Edit & { kind: 'file' }, direction: 'add' | 'remove', before: string | null): Result {
  if (before !== null && !before.includes(edit.mark)) return { text: before, had: false }; // Not ours to replace or delete.
  return { text: direction === 'add' ? edit.text : null, had: before !== null };
}

function toml(edit: Edit & { kind: 'toml' }, direction: 'add' | 'remove', before: string | null): Result {
  const from = before?.indexOf(START) ?? -1;
  const to = before?.indexOf(END) ?? -1;
  const had = from >= 0 && to > from;
  const block = `${START}\n${edit.text}\n${END}`;
  if (before === null) return { text: direction === 'add' ? `${block}\n` : null, had };
  if (had) {
    const after = before.slice(to + END.length);
    if (direction === 'add') return { text: before.slice(0, from) + block + after, had };
    // Take back the line breaks that came with the block.
    const text = before.slice(0, from).replace(/\n$/, '') + after.replace(/^\n/, '');
    return { text: text === '' && !existsSync(backupOf(edit.file)) ? null : text, had };
  }
  if (direction === 'remove') return { text: before, had };
  // TOML forbids defining a table twice, and an entry the user wrote is theirs to change.
  const [parent = '', name = ''] = edit.table.split('.');
  if (new RegExp(`^\\s*(\\[\\s*${parent}\\s*\\.\\s*"?${name}"?\\s*[.\\]]|${parent}\\s*[.=])`, 'm').test(before)) {
    throw new Error(`${edit.file} already defines ${parent}${before.includes(name) ? `, with an entry named ${name}` : ''}. Replace or add this by hand:\n\n${edit.text}`);
  }
  return { text: `${before}${before === '' ? '' : '\n'}${block}\n`, had };
}

function json(edits: Edit[], direction: 'add' | 'remove', before: string | null, isOurs: (item: unknown) => boolean): Result {
  if (direction === 'remove' && before === null) return { text: null, had: false };
  const file = edits[0]!.file;
  const root = parse(file, before);
  let had = false;
  let changed = false;
  for (const edit of edits) {
    if (edit.kind === 'file' || edit.kind === 'toml') throw new Error(`Cannot mix kinds of edits in ${file}`);
    const parents = walk(file, root, edit.path.slice(0, -1), direction === 'add');
    const last = edit.path.at(-1)!;
    const holder = parents?.at(-1);
    if (!parents || !holder) continue;
    const old = holder[last];
    if (edit.kind === 'need') {
      if (direction === 'add' && old === undefined) { holder[last] = edit.value; changed = true; }
      continue;
    }
    if (edit.kind === 'item' && old !== undefined && !Array.isArray(old)) throw new Error(`${file}: ${edit.path.join('.')} is not a list, so nothing was changed.`);
    const list = edit.kind === 'item' ? (old as unknown[] | undefined) ?? [] : undefined;
    const index = list ? list.findIndex(isOurs) : -1;
    const present = list ? index >= 0 : old !== undefined;
    had ||= present;
    if (direction === 'add') {
      if (same(list ? list[index] : old, edit.value)) continue;
      changed = true;
      if (!list) holder[last] = edit.value;
      else holder[last] = present ? list.map((item, i) => (i === index ? edit.value : item)) : [...list, edit.value];
    } else if (present) {
      changed = true;
      const rest = list?.filter((item) => !isOurs(item));
      if (rest?.length) holder[last] = rest;
      else if (rest && hadBefore(file, edit.path)) holder[last] = rest;
      else {
        delete holder[last];
        // Then the containers that this left empty, from the inside out, unless they were there before us.
        for (let i = parents.length - 1; i > 0 && Object.keys(parents[i]!).length === 0 && !hadBefore(file, edit.path.slice(0, i)); i--) {
          delete parents[i - 1]![edit.path[i - 1]!];
        }
      }
    }
  }
  if (!changed) return { text: before, had };
  const needed = edits.filter((e) => e.kind === 'need').map((e) => e.path[0]);
  // Nothing left but what connect wrote, in a file that did not exist before connect.
  if (direction === 'remove' && Object.keys(root).every((k) => needed.includes(k)) && !existsSync(backupOf(file))) return { text: null, had };
  const indent = /^\{\r?\n([ \t]+)"/.exec(before ?? '')?.[1] ?? 2;
  return { text: JSON.stringify(root, null, indent) + (before === null || before.trim() === '' || before.endsWith('\n') ? '\n' : ''), had };
}

function parse(file: string, text: string | null): Json {
  if (text === null || text.trim() === '') return {};
  try {
    const value: unknown = JSON.parse(text);
    if (isObject(value)) return value;
  } catch { /* Comments, for example. Writing the file back would lose them. */ }
  throw new Error(`${file} is not a plain JSON object, so nothing was changed. If it has comments, remove them or add the entries by hand.`);
}

/** Whether the user's file had this path when connect first changed it, even if it held nothing. */
function hadBefore(file: string, path: string[]): boolean {
  let at: unknown = readJson(backupOf(file));
  for (const key of path) at = isObject(at) ? at[key] : undefined;
  return at !== undefined;
}

/** The objects along a path, the root first. */
function walk(file: string, root: Json, path: string[], create: boolean): Json[] | undefined {
  const found = [root];
  for (const key of path) {
    const at = found.at(-1)!;
    if (at[key] === undefined && create) at[key] = {};
    const next = at[key];
    if (next === undefined) return undefined;
    if (!isObject(next)) throw new Error(`${file}: ${key} is not an object, so nothing was changed.`);
    found.push(next);
  }
  return found;
}

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
