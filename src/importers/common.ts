/** What every importer shares: batching, counting what was skipped, walking folders, reading lines. */
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Readable } from 'node:stream';
import * as zlib from 'node:zlib';
import { EventInput, FactInput } from '../types.js';

export interface ImportStats {
  files: number;
  events: number;
  facts: number;
  /** Reason to count. Nothing is dropped without appearing here. */
  skipped: Record<string, number>;
}
export const newStats = (): ImportStats => ({ files: 0, events: 0, facts: 0, skipped: {} });

export interface ImportOptions {
  /** Filled in while reading, so a caller can report progress and what was left out. */
  stats?: ImportStats;
  /** Project for facts whose source does not name one. Only the markdown importer uses it. */
  project?: string;
}

export interface ImportBatch {
  events?: EventInput[];
  facts?: FactInput[];
  /** Set only by our own export: records of different spaces never share a batch, or work and personal would mix. */
  space?: string;
}

export interface Importer {
  describe: string;
  /** Cheap: reads a few records at most. Never throws. */
  detect(path: string): Promise<boolean>;
  read(path: string, opts?: ImportOptions): AsyncIterable<ImportBatch>;
}

export type Item = ({ event: EventInput } | { fact: FactInput }) & { space?: string };
export type Json = Record<string, unknown>;

export const MAX_BATCH = 100;
/** A hundred pasted logs would make a huge request, so a batch also ends at this many characters. */
const MAX_BATCH_CHARS = 2_000_000;

export function skip(stats: ImportStats, reason: string, count = 1): void {
  stats.skipped[reason] = (stats.skipped[reason] ?? 0) + count;
}

/** Group items into requests. Checked here because the server rejects a whole batch for one bad record. */
export async function* batches(items: AsyncIterable<Item>, stats: ImportStats): AsyncGenerator<ImportBatch> {
  // One open batch per space, because an export mixes them line by line.
  const open = new Map<string | undefined, { events: EventInput[]; facts: FactInput[]; chars: number }>();
  const close = (space: string | undefined): ImportBatch => {
    const { events, facts } = open.get(space)!;
    open.delete(space);
    return { ...(events.length && { events }), ...(facts.length && { facts }), ...(space && { space }) };
  };
  for await (const item of items) {
    const isEvent = 'event' in item;
    if (!(isEvent ? EventInput.safeParse(item.event) : FactInput.safeParse(item.fact)).success) {
      skip(stats, isEvent ? 'invalid turn' : 'invalid fact');
      continue;
    }
    const size = isEvent ? (item.event.user?.length ?? 0) + (item.event.assistant?.length ?? 0) : item.fact.text.length;
    const now = open.get(item.space);
    if (now && (now.events.length + now.facts.length >= MAX_BATCH || now.chars + size > MAX_BATCH_CHARS)) yield close(item.space);
    const batch = open.get(item.space) ?? { events: [], facts: [], chars: 0 };
    open.set(item.space, batch);
    batch.chars += size;
    if (isEvent) { batch.events.push(item.event); stats.events++; } else { batch.facts.push(item.fact); stats.facts++; }
  }
  for (const space of [...open.keys()]) yield close(space);
}

/** One turn being put together: a typed prompt and the last thing the assistant said to it. */
export interface Turn { session: string; turn: string; user: string; assistant: string; at?: Date; project?: string }

export function turnItem({ session, turn, user, assistant, at, project }: Turn): Item {
  return { event: { session, turn, user, assistant, ...(at && { at }), ...(project && { project }) } };
}

export const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
export const obj = (v: unknown): Json => (isObject(v) ? v : {});
export const str = (v: unknown): string => (typeof v === 'string' ? v : '');
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** ISO text, or epoch seconds or milliseconds. Undefined for anything that is not a plausible date. */
export function toDate(v: unknown): Date | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  const date = typeof v === 'number' ? new Date(v > 1e11 ? v : v * 1000) : new Date(str(v));
  const year = date.getUTCFullYear();
  return year >= 1990 && year < 2200 ? date : undefined;
}

/** Folder name of a working directory. A home folder is not a project, and its name is the user's own. */
export function projectOf(cwd: unknown): string | undefined {
  const path = str(cwd).replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, '').replace(/[\\/]+$/, '');
  if (/^(?:[A-Za-z]:)?[\\/](?:Users|home)[\\/][^\\/]+$/.test(path) || path === '/root') return undefined;
  return path.split(/[\\/]/).pop()?.slice(0, 200) || undefined;
}

export const isDir = async (path: string): Promise<boolean> => (await stat(path)).isDirectory();

/** Every file below a path in name order, or the file itself. Links are not followed: they can loop or leave the folder. */
export async function* walk(path: string, stats: ImportStats): AsyncGenerator<string> {
  if (!(await isDir(path))) { yield path; return; }
  const entries = await readdir(path, { withFileTypes: true }).catch(() => { skip(stats, 'unreadable folder'); return []; });
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    if (entry.isDirectory()) yield* walk(join(path, entry.name), stats);
    else if (entry.isFile()) yield join(path, entry.name);
  }
}

/** A file as a stream, unpacked if it is zstd (Codex compresses rollouts that have gone cold). */
export function openFile(path: string): Readable {
  const file = createReadStream(path);
  if (!path.endsWith('.zst')) return file;
  // Added in Node 22.15, and this package runs from 22.12.
  if (!('createZstdDecompress' in zlib)) { file.destroy(); throw new Error('reading .zst files needs Node 22.15 or later'); }
  const unpacked = zlib.createZstdDecompress();
  file.on('error', (e) => unpacked.destroy(e));
  unpacked.on('close', () => file.destroy());
  return file.pipe(unpacked);
}

/** One line can hold base64 images. Past this it is dropped instead of filling memory. */
const MAX_LINE = 64 * 1024 * 1024;

export async function* lines(input: Readable, stats: ImportStats, max = MAX_LINE): AsyncGenerator<string> {
  let parts: Buffer[] = [];
  let size = 0;
  const end = (): string | undefined => {
    const line = size <= max ? Buffer.concat(parts).toString('utf8') : undefined;
    if (line === undefined) skip(stats, 'line too long');
    parts = []; size = 0;
    return line?.trim() || undefined;
  };
  const add = (part: Buffer): void => {
    size += part.length;
    if (size <= max) parts.push(part); else parts = [];
  };
  for await (const chunk of input as AsyncIterable<Buffer>) {
    let from = 0;
    for (let at = chunk.indexOf(10); at >= 0; at = chunk.indexOf(10, from)) {
      add(chunk.subarray(from, at));
      from = at + 1;
      const line = end();
      if (line) yield line;
    }
    add(chunk.subarray(from));
  }
  const line = end();
  if (line) yield line;
}

export function parse(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

/** The objects of a JSONL file. A bad line is counted, and a file that stops being readable ends early. */
export async function* records(path: string, stats: ImportStats): AsyncGenerator<Json> {
  let any = false;
  try {
    for await (const line of lines(openFile(path), stats)) {
      any = true;
      const value = parse(line);
      if (isObject(value)) yield value; else skip(stats, 'malformed line');
    }
    // Node ends a cut-short zstd file without an error, so an empty result is worth a mention.
    if (!any) skip(stats, 'empty file');
  } catch (e) {
    skip(stats, `unreadable file (${reason(e)})`);
  }
}

/** Error text for a count: the code alone where there is one, because messages carry file paths. */
export const reason = (e: unknown): string => (e as NodeJS.ErrnoException)?.code ?? (e instanceof Error ? e.message : 'unknown error');

/** Does any of the first few records of the first few files look right? */
export async function peek(path: string, wanted: (file: string) => boolean, matches: (record: Json) => boolean): Promise<boolean> {
  const stats = newStats();
  let files = 0;
  try {
    for await (const file of walk(path, stats)) {
      if (!wanted(basename(file))) continue;
      let seen = 0;
      for await (const record of records(file, stats)) {
        if (matches(record)) return true;
        if (++seen >= 20) break;
      }
      if (++files >= 5) break;
    }
  } catch { /* no such path: nothing detected */ }
  return false;
}
