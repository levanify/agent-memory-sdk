/** Reading a chat data export, whether it is still a zip, already a folder, or a single file. */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, relative } from 'node:path';
import { Effect, Stream } from 'effect';
import { attempt, bytes, countBroken, isDir, isObject, newStats, type NotReadable, oneOf, parse, type Reader, skip, through, walk, type ImportStats, type Json } from './common.js';
import { readZip } from './zip.js';

export interface ExportFile { readonly name: string; readonly modified?: Date | undefined; readonly content: Stream.Stream<Buffer, NotReadable> }

/** Zips worth opening inside a folder: both vendors now split one export into several downloads. */
const PART = /^(?:conversations|memories)\b.*\.zip$|part[-_ ]?\d+\.zip$/i;

export const exportFiles = Effect.fnUntraced(function* (path: string, stats: ImportStats) {
  if (!(yield* isDir(path))) return yield* /\.zip$/i.test(path) ? zipFiles(path) : diskFile(path, basename(path));
  const files = yield* walk(path, stats).pipe(Stream.mapEffect((file) => {
    const name = relative(path, file).replaceAll('\\', '/');
    // One broken download should not cost the others.
    if (PART.test(basename(file))) return Effect.catchTag(zipFiles(file), 'NotReadable', ({ why }) => Effect.sync((): ExportFile[] => { skip(stats, `unreadable file (${why})`); return []; }));
    return /\.(?:json|md)$/i.test(name) ? diskFile(file, name) : Effect.succeed([]);
  }, { concurrency: 1 }), Stream.runCollect);
  return files.flat();
});

const diskFile = (path: string, name: string): Effect.Effect<ExportFile[], NotReadable> =>
  Effect.map(attempt(() => stat(path)), ({ mtime }) => [{ name, modified: mtime, content: bytes(() => createReadStream(path)) }]);
const zipFiles = (path: string): Effect.Effect<ExportFile[], NotReadable> =>
  Effect.map(readZip(path), (entries) => entries.filter((e) => !e.name.startsWith('__MACOSX/')));

/** `conversations.json`, or since 2026 `conversations-000.json` and on. Order does not matter to the result, but keep it stable. */
export function conversationFiles(files: ExportFile[]): ExportFile[] {
  return files.filter((f) => /(?:^|\/)conversations(?:-\d+)?\.json$/i.test(f.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}

/** Longest single conversation held in memory. V8 cannot make a string much longer than this anyway. */
const MAX_ITEM = 256 * 1024 * 1024;

/**
 * The elements of a top-level JSON array, parsed one at a time: these files are one array on one
 * line and reach hundreds of megabytes. Only brackets, commas and strings need to be understood to
 * cut it up. A file holding a single object is returned as one element.
 */
export const jsonItems = (stats: ImportStats) => through((): Reader<Buffer, unknown> => {
  let parts: Buffer[] = [];
  let size = 0;
  let depth = 0;
  let array: boolean | undefined;
  let inString = false;
  let escaped = false;
  const add = (part: Buffer): void => {
    size += part.length;
    if (size <= MAX_ITEM) parts.push(part); else parts = [];
  };
  const item = (): unknown[] => {
    const text = size <= MAX_ITEM ? Buffer.concat(parts).toString('utf8') : undefined;
    parts = []; size = 0;
    if (text === undefined) { skip(stats, 'record too large'); return []; }
    // Trimming also drops a byte order mark.
    if (!text.trim()) return [];
    const value = parse(text.trim());
    if (value === undefined) { skip(stats, 'malformed record'); return []; }
    return [value];
  };
  return {
    *next(chunk) {
      let from = 0;
      for (let i = 0; i < chunk.length; i++) {
        const c = chunk[i]!;
        if (escaped) escaped = false;
        else if (inString) { if (c === 0x5c) escaped = true; else if (c === 0x22) inString = false; }
        else if (c === 0x22) inString = true;
        else if (c === 0x5b || c === 0x7b) {
          if (array === undefined) { array = c === 0x5b; if (array) from = i + 1; }
          depth++;
        } else if (c === 0x5d || c === 0x7d || (c === 0x2c && depth === 1)) {
          if (c !== 0x2c) depth--;
          // The end of an element: a comma directly inside the array, or the array's own end.
          if (array && depth === (c === 0x2c ? 1 : 0)) {
            add(chunk.subarray(from, i));
            from = i + 1;
            yield* item();
          }
        }
      }
      if (from < chunk.length) add(chunk.subarray(from));
    },
    // The single object, or whatever a file that was cut short got to before it ended.
    end: item,
  };
});

/** Conversation objects of every file. A damaged file loses only what comes after the damage. */
export const conversations = (files: readonly ExportFile[], stats: ImportStats): Stream.Stream<Json> => Stream.fromIterable(files).pipe(Stream.flatMap((file) => {
  stats.files++;
  return file.content.pipe(jsonItems(stats), countBroken(stats));
}), through((): Reader<unknown, Json> => ({
  *next(value) {
    // Older exports also came as {"conversations": [...]}.
    for (const item of isObject(value) && Array.isArray(value.conversations) ? value.conversations : [value]) {
      if (isObject(item)) yield item; else skip(stats, 'malformed record');
    }
  },
  end: () => [],
})));

/** ChatGPT and Claude use the same file name, so the shape of the first conversations decides. */
export const looksLike = (path: string, matches: (c: Json) => boolean, orFiles?: (files: ExportFile[]) => boolean) => Effect.flatMap(exportFiles(path, newStats()), (files) => {
  const found = conversationFiles(files);
  return !found.length && orFiles ? Effect.sync(() => orFiles(files)) : conversations(found, newStats()).pipe(oneOf(20, matches));
  // Missing, or not a zip.
}).pipe(Effect.catchTag('NotReadable', () => Effect.succeed(false)));

/**
 * Message ids from the first message to `leaf`. Both vendors keep every edit and retry as a sibling,
 * and only this path is the conversation as the user last saw it.
 */
export function branch(parents: Map<string, string | undefined>, leaf: string | undefined): string[] {
  const path: string[] = [];
  const seen = new Set<string>();
  for (let id = leaf; id !== undefined && parents.has(id) && !seen.has(id); id = parents.get(id)) {
    seen.add(id);
    path.push(id);
  }
  return path.reverse();
}

/** The most recent message nobody replied to, for exports that do not say which branch is current. */
export function latestLeaf(parents: Map<string, string | undefined>, time: (id: string) => Date | undefined): string | undefined {
  const replied = new Set(parents.values());
  let best: string | undefined;
  for (const id of parents.keys()) {
    if (!replied.has(id) && (best === undefined || (time(id)?.getTime() ?? 0) >= (time(best)?.getTime() ?? 0))) best = id;
  }
  return best;
}
