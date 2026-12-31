/** What every importer shares: batching, counting what was skipped, walking folders, reading lines. */
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Readable } from 'node:stream';
import * as zlib from 'node:zlib';
import { DateTime, Effect, Option, Result, Schema, Stream } from 'effect';
import { read } from '../input.js';
import { EventInput, FactInput, SavedRecord } from '../types.js';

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
  project?: string | undefined;
}

export interface ImportBatch {
  events?: EventInput[];
  facts?: FactInput[];
  /** Lines of our own export, put back as they were. */
  records?: SavedRecord[];
}

export interface Importer {
  describe: string;
  /** Cheap: reads a few records at most. Where there is nothing to read, there is nothing found. */
  readonly detect: (path: string) => Effect.Effect<boolean>;
  readonly read: (path: string, opts?: ImportOptions) => Stream.Stream<ImportBatch, NotReadable>;
}

/** A file is missing, damaged or of another kind. `why` is for a count: messages of the system carry paths, and codes do not. */
export class NotReadable extends Schema.TaggedError<NotReadable, { readonly brand: unique symbol }>()('NotReadable', { message: Schema.String, why: Schema.String }) {}
export const broken = (message: string): NotReadable => new NotReadable({ message, why: message });
export const notReadable = (e: unknown): NotReadable => {
  if (e instanceof NotReadable) return e;
  if (!(e instanceof Error)) return broken('unknown error');
  return new NotReadable({ message: e.message, why: 'code' in e && typeof e.code === 'string' ? e.code : e.message });
};
export const attempt = <A>(work: () => Promise<A>) => Effect.tryPromise({ try: work, catch: notReadable });

/** Takes one thing after the other, and remembers what it needs in between. */
export interface Reader<In, Out> {
  readonly next: (item: In) => Iterable<Out>;
  /** When nothing more comes. Not after a failure: what is half here is not taken for the whole. */
  readonly end: () => Iterable<Out>;
}
/** Everything that a reader makes of a stream. Each run has a reader of its own. */
export const through = <In, Out>(reader: () => Reader<In, Out>) => <E, R>(stream: Stream.Stream<In, E, R>): Stream.Stream<Out, E, R> =>
  Stream.suspend(() => {
    const { next, end } = reader();
    // Many at a time: a history has a million lines, and a step of a stream costs more than reading one.
    return Stream.concat(Stream.mapAccum(stream, () => undefined, (_, item: In) => [undefined, [...next(item)]]), Stream.suspend(() => Stream.fromIterable(end())));
  });

export type Item = { event: EventInput } | { fact: FactInput };
export type Json = Record<string, unknown>;

export const MAX_BATCH = 100;
/** A hundred pasted logs would make a huge request, so a batch also ends at this many characters. */
export const MAX_BATCH_CHARS = 2_000_000;

export function skip(stats: ImportStats, reason: string, count = 1): void {
  stats.skipped[reason] = (stats.skipped[reason] ?? 0) + count;
}

const [readEvent, readFact] = [read(EventInput), read(FactInput)];

/** Group items into requests. Checked here because the server rejects a whole batch for one bad record. */
export const batches = (stats: ImportStats) => through((): Reader<Item, ImportBatch> => {
  let open = { events: [] as EventInput[], facts: [] as FactInput[] };
  let chars = 0;
  const close = (): ImportBatch => {
    const { events, facts } = open;
    open = { events: [], facts: [] };
    chars = 0;
    return { ...(events.length && { events }), ...(facts.length && { facts }) };
  };
  return {
    *next(item) {
      const isEvent = 'event' in item;
      if (isEvent ? Result.isFailure(readEvent(item.event)) : Result.isFailure(readFact(item.fact))) return skip(stats, isEvent ? 'invalid turn' : 'invalid fact');
      const size = isEvent ? (item.event.user?.length ?? 0) + (item.event.assistant?.length ?? 0) : item.fact.text.length;
      const count = open.events.length + open.facts.length;
      if (count && (count >= MAX_BATCH || chars + size > MAX_BATCH_CHARS)) yield close();
      chars += size;
      if (isEvent) { open.events.push(item.event); stats.events++; } else { open.facts.push(item.fact); stats.facts++; }
    },
    *end() { if (open.events.length + open.facts.length) yield close(); },
  };
});

/** One turn being put together: a typed prompt and the last thing the assistant said to it. */
export interface Turn { session: string; turn: string; user: string; assistant: string; at?: Date | undefined; project?: string | undefined }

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
  const date = Option.getOrUndefined(DateTime.make(typeof v === 'number' ? (v > 1e11 ? v : v * 1000) : Date.parse(str(v))));
  const year = date && DateTime.getPartUtc(date, 'year');
  return date && year && year >= 1990 && year < 2200 ? DateTime.toDateUtc(date) : undefined;
}

/** Folder name of a working directory. A home folder is not a project, and its name is the user's own. */
export function projectOf(cwd: unknown): string | undefined {
  const path = str(cwd).replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, '').replace(/[\\/]+$/, '');
  if (/^(?:[A-Za-z]:)?[\\/](?:Users|home)[\\/][^\\/]+$/.test(path) || path === '/root') return undefined;
  return path.split(/[\\/]/).pop()?.slice(0, 200) || undefined;
}

export const isDir = (path: string) => Effect.map(attempt(() => stat(path)), (at) => at.isDirectory());

/** Every file below a path in name order, or the file itself. Links are not followed: they can loop or leave the folder. */
export const walk = (path: string, stats: ImportStats): Stream.Stream<string, NotReadable> => Stream.unwrap(Effect.gen(function* () {
  if (!(yield* isDir(path))) return Stream.succeed(path);
  const entries = yield* attempt(() => readdir(path, { withFileTypes: true })).pipe(
    Effect.catchTag('NotReadable', () => Effect.sync(() => { skip(stats, 'unreadable folder'); return []; })));
  const inside = entries.filter(({ name }) => name !== '.git' && name !== 'node_modules').sort((a, b) => (a.name < b.name ? -1 : 1));
  return Stream.fromIterable(inside).pipe(Stream.flatMap((entry) => {
    const at = join(path, entry.name);
    return entry.isDirectory() ? walk(at, stats) : entry.isFile() ? Stream.succeed(at) : Stream.empty;
  }));
}));

/** What Node reads, closed when nobody reads on. */
export const bytes = (open: () => Readable): Stream.Stream<Buffer, NotReadable> => Stream.unwrap(
  Effect.map(Effect.acquireRelease(Effect.try({ try: open, catch: notReadable }), (from) => Effect.sync(() => { from.destroy(); })), (from) => Stream.fromAsyncIterable<Buffer, NotReadable>(from, notReadable)));

/** A file, unpacked if it is zstd (Codex compresses rollouts that have gone cold). */
function openFile(path: string): Readable {
  const file = createReadStream(path);
  if (!path.endsWith('.zst')) return file;
  const unpacked = zlib.createZstdDecompress();
  file.on('error', (e) => unpacked.destroy(e));
  unpacked.on('close', () => file.destroy());
  return file.pipe(unpacked);
}

/** One line can hold base64 images. Past this it is dropped instead of filling memory. */
const MAX_LINE = 64 * 1024 * 1024;

export const lines = (stats: ImportStats, max = MAX_LINE) => through((): Reader<Buffer, string> => {
  let parts: Buffer[] = [];
  let size = 0;
  const line = (): string[] => {
    const text = size <= max ? Buffer.concat(parts).toString('utf8').trim() : skip(stats, 'line too long');
    parts = []; size = 0;
    return text ? [text] : [];
  };
  const add = (part: Buffer): void => {
    size += part.length;
    if (size <= max) parts.push(part); else parts = [];
  };
  return {
    *next(chunk) {
      let from = 0;
      for (let at = chunk.indexOf(10); at >= 0; at = chunk.indexOf(10, from)) {
        add(chunk.subarray(from, at));
        from = at + 1;
        yield* line();
      }
      add(chunk.subarray(from));
    },
    end: line,
  };
});

const json = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));
/** Undefined when it is no JSON. */
export const parse = (text: string): unknown => Result.getOrUndefined(json(text));

/** A file that stops being readable ends early, and is counted. */
export const countBroken = (stats: ImportStats) => <A, R>(stream: Stream.Stream<A, NotReadable, R>) =>
  Stream.catchTag(stream, 'NotReadable', ({ why }) => { skip(stats, `unreadable file (${why})`); return Stream.empty; });

/** The objects of a JSONL file. A bad line is counted. */
export const records = (path: string, stats: ImportStats) => bytes(() => openFile(path)).pipe(lines(stats), through((): Reader<string, Json> => {
  let any = false;
  return {
    *next(line) {
      any = true;
      const value = parse(line);
      if (isObject(value)) yield value; else skip(stats, 'malformed line');
    },
    // Node ends a cut-short zstd file without an error, so an empty result is worth a mention.
    end() { if (!any) skip(stats, 'empty file'); return []; },
  };
}), countBroken(stats));

/** Whether one of the first `most` is what we look for. Where nothing can be read, nothing is found. */
export const oneOf = <A>(most: number, matches: (one: A) => boolean) => (stream: Stream.Stream<A, NotReadable>) =>
  stream.pipe(Stream.take(most), Stream.filter(matches), Stream.runHead, Effect.map(Option.isSome), Effect.catchTag('NotReadable', () => Effect.succeed(false)));

/** Does any of the first few records of the first few files look right? */
export const peek = (path: string, wanted: (file: string) => boolean, matches: (record: Json) => boolean) => {
  const stats = newStats();
  return walk(path, stats).pipe(
    Stream.filter((file) => wanted(basename(file))), Stream.take(5), Stream.flatMap((file) => Stream.take(records(file, stats), 20)), oneOf(100, matches));
};
